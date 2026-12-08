import type { GameViewModel, PluginContext } from '@kubition/application';
import { buildHotObservation, type HotObservation } from './observation.js';
import { invokeAgentTool, listOpenAiTools, type AgentToolResult } from './tools.js';

export interface SafetyGuardrails {
  readonly pauseOnDeath: boolean;
  readonly minHpPct: number;
  readonly pauseOnCombat: boolean;
  readonly pauseOnEvent: boolean;
}

export const DEFAULT_SAFETY_GUARDRAILS: SafetyGuardrails = {
  pauseOnDeath: true,
  minHpPct: 35,
  pauseOnCombat: true,
  pauseOnEvent: true,
};

export function checkSafetyGuardrails(vm: GameViewModel, guardrails: SafetyGuardrails): string | null {
  if (vm.dead && guardrails.pauseOnDeath) return 'DEATH_INTERRUPT';
  const hpMax = Math.max(1, vm.player.maxVitals.hp);
  const hpPct = (vm.player.vitals.hp / hpMax) * 100;
  if (hpPct < guardrails.minHpPct) return 'LOW_HP_INTERRUPT';
  if (vm.battle && guardrails.pauseOnCombat) return 'COMBAT_INTERRUPT';
  if (guardrails.pauseOnEvent && vm.events.some((e) => e.canResolve && !e.experienced)) {
    return 'EVENT_INTERRUPT';
  }
  return null;
}

export interface LlmClientConfig {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey?: string;
  readonly goal: string;
  readonly stepIntervalMs: number;
  readonly maxWindowTurns?: number;
}

export interface AgentLogEntry {
  readonly ts: number;
  readonly level: 'thought' | 'action' | 'guardrail' | 'error' | 'info';
  readonly message: string;
}

export interface LlmStepResult {
  readonly status: 'acted' | 'paused_for_human' | 'idle' | 'error';
  readonly thought?: string;
  readonly toolName?: string;
  readonly toolResult?: AgentToolResult;
  readonly reason: string;
}

interface CompressedTurn {
  readonly thought: string;
  readonly action: string;
  readonly outcome: string;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface LlmAgentRunner {
  stepOnce(): Promise<LlmStepResult>;
  start(): void;
  pause(): void;
  emergencyStop(): void;
  isRunning(): boolean;
  updateConfig(patch: Partial<LlmClientConfig>): void;
  updateGuardrails(patch: Partial<SafetyGuardrails>): void;
  getHistory(): readonly CompressedTurn[];
}

function normalizeChatCompletionsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

export function createLlmAgentRunner(options: {
  readonly ctx: PluginContext;
  readonly config: LlmClientConfig;
  readonly guardrails?: Partial<SafetyGuardrails>;
  readonly getRecentLogs?: () => readonly string[];
  readonly fetchFn?: FetchLike;
  readonly onLog?: (entry: AgentLogEntry) => void;
  readonly onPause?: (reason: string, vm: GameViewModel) => void;
  readonly onStatusChange?: (running: boolean) => void;
}): LlmAgentRunner {
  let config: LlmClientConfig = { ...options.config };
  let guardrails: SafetyGuardrails = { ...DEFAULT_SAFETY_GUARDRAILS, ...(options.guardrails ?? {}) };
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stepping = false;
  let lastLogIndex = 0;
  const history: CompressedTurn[] = [];

  const emitLog = (level: AgentLogEntry['level'], message: string) => {
    options.onLog?.({ ts: Date.now(), level, message });
  };

  const stopTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const pause = () => {
    running = false;
    stopTimer();
    options.onStatusChange?.(false);
  };

  const buildMessages = (hot: HotObservation) => {
    const maxTurns = Math.max(1, config.maxWindowTurns ?? 6);
    const windowHistory = history.slice(-maxTurns);
    const systemPrompt = [
      'You are an autonomous survival-game agent playing KuBiTionAdvanture (超苦逼冒险者).',
      `Current player goal: ${config.goal || 'Survive, gather resources, keep vitals healthy, and progress steadily.'}`,
      'Rules: Always call exactly one tool per turn. Use cold query tools (list_recipes, list_places, inspect_storage, list_tech_and_skills) only when needed; every action tool already returns the updated hotObservation.',
      'Be concise in your thought (1 short Chinese sentence) before calling the tool.',
    ].join('\n');

    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: systemPrompt },
    ];
    for (const h of windowHistory) {
      messages.push({ role: 'assistant', content: `思考：${h.thought} | 动作：${h.action}` });
      messages.push({ role: 'user', content: `上步结果：${h.outcome}` });
    }
    messages.push({
      role: 'user',
      content: `当前热状态摘要：\n${JSON.stringify(hot)}`,
    });
    return messages;
  };

  async function stepOnce(): Promise<LlmStepResult> {
    if (stepping) return { status: 'idle', reason: 'STEP_IN_PROGRESS' };
    stepping = true;
    try {
      const vm = options.ctx.getViewModel();
      const interrupt = checkSafetyGuardrails(vm, guardrails);
      if (interrupt) {
        pause();
        emitLog('guardrail', `触发安全暂停：${interrupt}`);
        options.onPause?.(interrupt, vm);
        return { status: 'paused_for_human', reason: interrupt };
      }

      const logs = options.getRecentLogs ? options.getRecentLogs() : [];
      const hot = buildHotObservation(vm, logs, lastLogIndex);
      lastLogIndex = hot.nextLogIndex;

      const endpoint = normalizeChatCompletionsUrl(config.baseUrl);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (config.apiKey && config.apiKey.trim()) {
        headers.Authorization = `Bearer ${config.apiKey.trim()}`;
      }

      const fetcher: FetchLike = options.fetchFn ?? ((url, init) => fetch(url, init));
      const resp = await fetcher(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: config.model,
          messages: buildMessages(hot),
          tools: listOpenAiTools(),
          tool_choice: 'auto',
          temperature: 0.2,
        }),
      });

      if (!resp.ok) {
        const errText = await resp.text();
        const reason = `LLM_HTTP_${resp.status}: ${errText.slice(0, 140)}`;
        emitLog('error', reason);
        return { status: 'error', reason };
      }

      const payload = (await resp.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
      };

      const msg = payload.choices?.[0]?.message;
      const thought = (msg?.content ?? '').trim() || '根据当前局势决策';
      emitLog('thought', thought);

      const toolCall = msg?.tool_calls?.[0]?.function;
      if (!toolCall?.name) {
        history.push({ thought, action: 'none', outcome: '未调用工具' });
        return { status: 'idle', thought, reason: 'NO_TOOL_CALL' };
      }

      let parsedArgs: Record<string, unknown> = {};
      if (toolCall.arguments) {
        try {
          parsedArgs = JSON.parse(toolCall.arguments) as Record<string, unknown>;
        } catch {
          parsedArgs = {};
        }
      }

      const toolResult = invokeAgentTool(options.ctx, toolCall.name, parsedArgs, {
        getRecentLogs: options.getRecentLogs,
        lastLogIndex,
      });
      lastLogIndex = toolResult.hotObservation.nextLogIndex;

      const outcomeText = toolResult.ok
        ? `成功 (${toolCall.name})`
        : `失败：${toolResult.errorReason ?? toolResult.errorCode ?? '未知错误'}`;
      emitLog('action', `${toolCall.name}(${JSON.stringify(parsedArgs)}) -> ${outcomeText}`);

      history.push({
        thought,
        action: `${toolCall.name}(${JSON.stringify(parsedArgs)})`,
        outcome: outcomeText,
      });
      const maxTurns = Math.max(1, config.maxWindowTurns ?? 6);
      if (history.length > maxTurns * 2) {
        history.splice(0, history.length - maxTurns);
      }

      return {
        status: 'acted',
        thought,
        toolName: toolCall.name,
        toolResult,
        reason: toolResult.ok ? 'OK' : (toolResult.errorCode ?? 'ACTION_FAILED'),
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      emitLog('error', `请求异常：${reason}`);
      return { status: 'error', reason };
    } finally {
      stepping = false;
    }
  }

  const scheduleNext = () => {
    stopTimer();
    if (!running) return;
    timer = setTimeout(async () => {
      if (!running) return;
      const res = await stepOnce();
      if (res.status === 'paused_for_human' || res.status === 'error') {
        pause();
        return;
      }
      scheduleNext();
    }, Math.max(300, config.stepIntervalMs));
  };

  return {
    stepOnce,
    start() {
      if (running) return;
      running = true;
      options.onStatusChange?.(true);
      emitLog('info', `启动直连 LLM 自动托管（模型：${config.model}）`);
      scheduleNext();
    },
    pause,
    emergencyStop() {
      pause();
      emitLog('guardrail', '已触发急停，交还人工控制');
    },
    isRunning: () => running,
    updateConfig(patch) {
      config = { ...config, ...patch };
    },
    updateGuardrails(patch) {
      guardrails = { ...guardrails, ...patch };
    },
    getHistory: () => history.slice(-(config.maxWindowTurns ?? 6)),
  };
}
