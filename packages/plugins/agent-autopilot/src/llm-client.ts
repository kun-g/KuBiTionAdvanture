import type { GameViewModel, PluginContext } from '@kubition/application';
import { buildHotObservation, type HotObservation } from './observation.js';
import { invokeAgentTool, listOpenAiTools, READ_ONLY_TOOL_NAMES, type AgentToolResult } from './tools.js';
import {
  createBrowserWorkerSandbox,
  DEFAULT_MAX_SKILL_DEPTH,
  DEFAULT_SCRIPT_MAX_ACTIONS,
  DEFAULT_SCRIPT_TIMEOUT_MS,
  HARD_SCRIPT_MAX_ACTIONS,
  type ScriptExecutionRpcBridge,
  type ScriptSandboxPort,
} from './sandbox.js';
import {
  createSkillLibrary,
  type AgentSkillRecord,
  type SkillLibrary,
} from './skill-library.js';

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
  readonly systemPrompt?: string;
  readonly temperature?: number;
  readonly maxWindowTurns?: number;
  readonly maxSteps?: number;
  readonly enableScripts?: boolean;
  readonly enableSkills?: boolean;
  readonly scriptTimeoutMs?: number;
  readonly scriptMaxActions?: number;
}

export interface TokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
}

export interface TrajectoryEntry {
  readonly step: number;
  readonly ts: number;
  readonly gameDay: number;
  readonly hour: number;
  readonly season: string;
  readonly placeId: string | null;
  readonly thought: string;
  readonly toolName: string | null;
  readonly toolArgs: Record<string, unknown>;
  readonly ok: boolean;
  readonly errorReason?: string;
  readonly latencyMs: number;
  readonly tokenUsage: TokenUsage;
  readonly notes: string;
  readonly skillEvent?: { readonly action: 'saved' | 'deleted' | 'ran'; readonly name: string; readonly version?: number };
  readonly hotObservation: HotObservation;
}

export interface TrajectorySummary {
  readonly totalSteps: number;
  readonly daysSurvived: number;
  readonly dead: boolean;
  readonly deathCause: string | null;
  readonly researchedTechs: number;
  readonly ownedBuildings: number;
  readonly deepestDungeon: number;
  readonly totalLatencyMs: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly finalNotes: string;
  readonly skillsCount: number;
}

export function summarizeTrajectory(
  entries: readonly TrajectoryEntry[],
  finalVm: GameViewModel,
  finalNotes = '',
  skillsCount = 0
): TrajectorySummary {
  let totalLatencyMs = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  for (const e of entries) {
    totalLatencyMs += e.latencyMs;
    promptTokens += e.tokenUsage.promptTokens;
    completionTokens += e.tokenUsage.completionTokens;
    totalTokens += e.tokenUsage.totalTokens;
  }
  return {
    totalSteps: entries.length,
    daysSurvived: finalVm.clock.day,
    dead: finalVm.dead,
    deathCause: finalVm.deathCause,
    researchedTechs: finalVm.studio.science.filter((s) => Boolean(s.completed)).length,
    ownedBuildings: finalVm.camp.filter((b) => b.owned).length,
    deepestDungeon: finalVm.dungeon.deepest,
    totalLatencyMs,
    promptTokens,
    completionTokens,
    totalTokens,
    finalNotes,
    skillsCount,
  };
}

export function exportTrajectoryJsonl(
  entries: readonly TrajectoryEntry[],
  skillsSnapshot?: readonly AgentSkillRecord[]
): string {
  const lines = entries.map((e) => JSON.stringify(e));
  if (skillsSnapshot && skillsSnapshot.length > 0) {
    lines.push(JSON.stringify({ type: 'skill_library_snapshot', skills: skillsSnapshot }));
  }
  return lines.join('\n') + (lines.length > 0 ? '\n' : '');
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
  readonly entry?: TrajectoryEntry;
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
  getNotes(): string;
  setNotes(next: string): void;
  clearNotes(): void;
  getSkills(): readonly AgentSkillRecord[];
  clearSkills(): void;
  getTrajectory(): readonly TrajectoryEntry[];
  clearTrajectory(): void;
  summarizeTrajectory(): TrajectorySummary;
  exportTrajectoryJsonl(): string;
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
  readonly sandbox?: ScriptSandboxPort;
  readonly skillLibrary?: SkillLibrary;
  readonly getRecentLogs?: () => readonly string[];
  readonly fetchFn?: FetchLike;
  readonly onLog?: (entry: AgentLogEntry) => void;
  readonly onPause?: (reason: string, vm: GameViewModel) => void;
  readonly onStatusChange?: (running: boolean) => void;
  readonly onNotesChange?: (notes: string) => void;
  readonly onSkillsChange?: (skills: readonly AgentSkillRecord[]) => void;
  readonly onTrajectoryUpdate?: (summary: TrajectorySummary) => void;
}): LlmAgentRunner {
  let config: LlmClientConfig = { ...options.config };
  let guardrails: SafetyGuardrails = { ...DEFAULT_SAFETY_GUARDRAILS, ...(options.guardrails ?? {}) };
  const sandbox: ScriptSandboxPort = options.sandbox ?? createBrowserWorkerSandbox();
  const skills: SkillLibrary = options.skillLibrary ?? createSkillLibrary();
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stepping = false;
  let lastLogIndex = 0;
  let notes = '';
  const history: CompressedTurn[] = [];
  const trajectory: TrajectoryEntry[] = [];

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

  const buildRpcBridge = (): ScriptExecutionRpcBridge => ({
    async getState() {
      const logs = options.getRecentLogs ? options.getRecentLogs() : [];
      const hot = buildHotObservation(options.ctx.getViewModel(), logs, lastLogIndex);
      lastLogIndex = hot.nextLogIndex;
      return hot;
    },
    async query(toolName, args) {
      if (!READ_ONLY_TOOL_NAMES.has(toolName)) {
        const logs = options.getRecentLogs ? options.getRecentLogs() : [];
        return {
          ok: false,
          errorCode: 'NOT_READ_ONLY_TOOL',
          errorReason: `game.query 仅允许调用只读工具（拒绝 ${toolName}）`,
          hotObservation: buildHotObservation(options.ctx.getViewModel(), logs, lastLogIndex),
        };
      }
      const res = invokeAgentTool(options.ctx, toolName, args, {
        getRecentLogs: options.getRecentLogs,
        lastLogIndex,
      });
      lastLogIndex = res.hotObservation.nextLogIndex;
      return res;
    },
    async call(toolName, args) {
      const res = invokeAgentTool(options.ctx, toolName, args, {
        getRecentLogs: options.getRecentLogs,
        lastLogIndex,
        onUpdateNotes: (nextNotes) => {
          notes = nextNotes;
          options.onNotesChange?.(notes);
        },
      });
      lastLogIndex = res.hotObservation.nextLogIndex;
      return res;
    },
    checkGuardrail() {
      return checkSafetyGuardrails(options.ctx.getViewModel(), guardrails);
    },
    getSkillCode(name) {
      return skills.getSkill(name)?.code ?? null;
    },
    recordSkillOutcome(name, ok) {
      skills.recordOutcome(name, ok);
      options.onSkillsChange?.(skills.snapshot());
    },
  });

  const buildDefaultSystemPrompt = () =>
    [
      'You are an autonomous survival-game agent playing KuBiTionAdvanture (超苦逼冒险者).',
      `Current player goal: ${config.goal || 'Survive, gather resources, keep vitals healthy, and progress steadily.'}`,
      'Rules: Always call exactly one tool per turn. Use cold query tools (list_recipes, list_places, inspect_storage, list_tech_and_skills) only when needed; every action tool already returns the updated hotObservation.',
      'You may call update_notes({ notes }) at any time (0 game time cost) to maintain your long-term plan, missing materials list, and risk rules across turns.',
      ...(config.enableScripts
        ? ['You have run_script({ code, maxActions? }) to orchestrate multi-step tool calls cleanly inside an isolated sandbox using await game.getState()/query()/call()/runSkill().']
        : []),
      ...(config.enableSkills
        ? ['You have a Voyager Skill Library (save_skill, run_skill, get_skill, delete_skill). Save reusable multi-step routines as skills and iterate on them by version.']
        : []),
      'Be concise in your thought (1 short Chinese sentence) before calling the tool.',
    ].join('\n');

  const buildMessages = (hot: HotObservation) => {
    const maxTurns = Math.max(1, config.maxWindowTurns ?? 6);
    const windowHistory = history.slice(-maxTurns);
    const basePrompt = config.systemPrompt && config.systemPrompt.trim()
      ? config.systemPrompt.trim()
      : buildDefaultSystemPrompt();

    const systemContent = notes.trim()
      ? `${basePrompt}\n\n[模型自管笔记 / Scratchpad]\n${notes.trim()}`
      : basePrompt;

    const hotPayload: Record<string, unknown> = { ...hot };
    if (config.enableSkills) {
      hotPayload.skillLibrary = skills.listSummaries();
    }

    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: systemContent },
    ];
    for (const h of windowHistory) {
      messages.push({ role: 'assistant', content: `思考：${h.thought} | 动作：${h.action}` });
      messages.push({ role: 'user', content: `上步结果：${h.outcome}` });
    }
    messages.push({
      role: 'user',
      content: `当前热状态摘要：\n${JSON.stringify(hotPayload)}`,
    });
    return messages;
  };

  async function executeToolCall(
    toolName: string,
    parsedArgs: Record<string, unknown>
  ): Promise<{
    readonly toolResult: AgentToolResult;
    readonly skillEvent?: TrajectoryEntry['skillEvent'];
  }> {
    const snapHot = () => {
      const logs = options.getRecentLogs ? options.getRecentLogs() : [];
      const h = buildHotObservation(options.ctx.getViewModel(), logs, lastLogIndex);
      lastLogIndex = h.nextLogIndex;
      return h;
    };

    if (toolName === 'run_script') {
      if (!config.enableScripts) {
        return {
          toolResult: {
            ok: false,
            errorCode: 'SCRIPTS_DISABLED',
            errorReason: '当前实验未开启脚本编排（enableScripts=false）',
            hotObservation: snapHot(),
          },
        };
      }
      const code = String(parsedArgs.code ?? '');
      const reqMaxActions = Math.max(
        1,
        Math.min(
          HARD_SCRIPT_MAX_ACTIONS,
          Number(parsedArgs.maxActions ?? config.scriptMaxActions ?? DEFAULT_SCRIPT_MAX_ACTIONS)
        )
      );
      const execRes = await sandbox.execute(
        {
          code,
          timeoutMs: config.scriptTimeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS,
          maxActions: reqMaxActions,
          maxSkillDepth: DEFAULT_MAX_SKILL_DEPTH,
        },
        buildRpcBridge()
      );
      return {
        toolResult: {
          ok: execRes.ok,
          ...(execRes.errorReason ? { errorCode: execRes.terminatedBy ?? 'SCRIPT_ERROR', errorReason: execRes.errorReason } : {}),
          data: {
            value: execRes.value,
            logs: execRes.logs,
            actionsExecuted: execRes.actionsExecuted,
            terminatedBy: execRes.terminatedBy,
          },
          hotObservation: execRes.hotObservation ?? snapHot(),
        },
      };
    }

    if (toolName === 'save_skill') {
      if (!config.enableSkills) {
        return {
          toolResult: {
            ok: false,
            errorCode: 'SKILLS_DISABLED',
            errorReason: '当前实验未开启 Voyager 技能库（enableSkills=false）',
            hotObservation: snapHot(),
          },
        };
      }
      const name = String(parsedArgs.name ?? '').trim();
      const description = String(parsedArgs.description ?? '');
      const code = String(parsedArgs.code ?? '');
      if (!name || !code.trim()) {
        return {
          toolResult: {
            ok: false,
            errorCode: 'INVALID_SKILL_INPUT',
            errorReason: 'save_skill 需要非空的 name 与 code',
            hotObservation: snapHot(),
          },
        };
      }
      const rec = skills.saveSkill({ name, description, code });
      options.onSkillsChange?.(skills.snapshot());
      return {
        toolResult: {
          ok: true,
          data: { name: rec.name, version: rec.version, description: rec.description },
          hotObservation: snapHot(),
        },
        skillEvent: { action: 'saved', name: rec.name, version: rec.version },
      };
    }

    if (toolName === 'get_skill') {
      const name = String(parsedArgs.name ?? '').trim();
      const rec = skills.getSkill(name);
      if (!rec) {
        return {
          toolResult: {
            ok: false,
            errorCode: 'SKILL_NOT_FOUND',
            errorReason: `未找到技能：${name}`,
            hotObservation: snapHot(),
          },
        };
      }
      return {
        toolResult: {
          ok: true,
          data: { ...rec },
          hotObservation: snapHot(),
        },
      };
    }

    if (toolName === 'delete_skill') {
      const name = String(parsedArgs.name ?? '').trim();
      const deleted = skills.deleteSkill(name);
      if (deleted) options.onSkillsChange?.(skills.snapshot());
      return {
        toolResult: {
          ok: deleted,
          ...(deleted ? {} : { errorCode: 'SKILL_NOT_FOUND', errorReason: `未找到技能：${name}` }),
          data: { name, deleted },
          hotObservation: snapHot(),
        },
        ...(deleted ? { skillEvent: { action: 'deleted' as const, name } } : {}),
      };
    }

    if (toolName === 'run_skill') {
      if (!config.enableSkills) {
        return {
          toolResult: {
            ok: false,
            errorCode: 'SKILLS_DISABLED',
            errorReason: '当前实验未开启 Voyager 技能库（enableSkills=false）',
            hotObservation: snapHot(),
          },
        };
      }
      const name = String(parsedArgs.name ?? '').trim();
      const rec = skills.getSkill(name);
      if (!rec) {
        return {
          toolResult: {
            ok: false,
            errorCode: 'SKILL_NOT_FOUND',
            errorReason: `未找到技能：${name}`,
            hotObservation: snapHot(),
          },
        };
      }
      const skillArgs = (parsedArgs.args && typeof parsedArgs.args === 'object' ? parsedArgs.args : {}) as Record<string, unknown>;
      const reqMaxActions = Math.max(
        1,
        Math.min(
          HARD_SCRIPT_MAX_ACTIONS,
          Number(parsedArgs.maxActions ?? config.scriptMaxActions ?? DEFAULT_SCRIPT_MAX_ACTIONS)
        )
      );
      const execRes = await sandbox.execute(
        {
          code: rec.code,
          args: skillArgs,
          timeoutMs: config.scriptTimeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS,
          maxActions: reqMaxActions,
          maxSkillDepth: DEFAULT_MAX_SKILL_DEPTH,
        },
        buildRpcBridge()
      );
      skills.recordOutcome(rec.name, execRes.ok);
      options.onSkillsChange?.(skills.snapshot());
      return {
        toolResult: {
          ok: execRes.ok,
          ...(execRes.errorReason ? { errorCode: execRes.terminatedBy ?? 'SKILL_ERROR', errorReason: execRes.errorReason } : {}),
          data: {
            skill: rec.name,
            version: rec.version,
            value: execRes.value,
            logs: execRes.logs,
            actionsExecuted: execRes.actionsExecuted,
            terminatedBy: execRes.terminatedBy,
          },
          hotObservation: execRes.hotObservation ?? snapHot(),
        },
        skillEvent: { action: 'ran', name: rec.name, version: rec.version },
      };
    }

    const res = invokeAgentTool(options.ctx, toolName, parsedArgs, {
      getRecentLogs: options.getRecentLogs,
      lastLogIndex,
      onUpdateNotes: (nextNotes) => {
        notes = nextNotes;
        options.onNotesChange?.(notes);
      },
    });
    lastLogIndex = res.hotObservation.nextLogIndex;
    return { toolResult: res };
  }

  async function stepOnce(): Promise<LlmStepResult> {
    if (stepping) return { status: 'idle', reason: 'STEP_IN_PROGRESS' };
    stepping = true;
    try {
      const vm = options.ctx.getViewModel();

      if (config.maxSteps && config.maxSteps > 0 && trajectory.length >= config.maxSteps) {
        pause();
        emitLog('guardrail', `已达实验最大步数上限（${config.maxSteps} 步），自动暂停：MAX_STEPS_REACHED`);
        options.onPause?.('MAX_STEPS_REACHED', vm);
        return { status: 'paused_for_human', reason: 'MAX_STEPS_REACHED' };
      }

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

      const t0 = Date.now();
      const fetcher: FetchLike = options.fetchFn ?? ((url, init) => fetch(url, init));
      const resp = await fetcher(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: config.model,
          messages: buildMessages(hot),
          tools: listOpenAiTools({
            enableScripts: config.enableScripts,
            enableSkills: config.enableSkills,
          }),
          tool_choice: 'auto',
          temperature: config.temperature ?? 0.2,
        }),
      });
      const latencyMs = Math.max(0, Date.now() - t0);

      if (!resp.ok) {
        const errText = await resp.text();
        const reason = `LLM_HTTP_${resp.status}: ${errText.slice(0, 140)}`;
        emitLog('error', reason);
        return { status: 'error', reason };
      }

      const payload = (await resp.json()) as {
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
      };

      const tokenUsage: TokenUsage = {
        promptTokens: Number(payload.usage?.prompt_tokens ?? 0),
        completionTokens: Number(payload.usage?.completion_tokens ?? 0),
        totalTokens: Number(
          payload.usage?.total_tokens ??
            Number(payload.usage?.prompt_tokens ?? 0) + Number(payload.usage?.completion_tokens ?? 0)
        ),
      };

      const msg = payload.choices?.[0]?.message;
      const thought = (msg?.content ?? '').trim() || '根据当前局势决策';
      emitLog('thought', thought);

      const toolCall = msg?.tool_calls?.[0]?.function;
      if (!toolCall?.name) {
        const entry: TrajectoryEntry = {
          step: trajectory.length + 1,
          ts: Date.now(),
          gameDay: hot.time.day,
          hour: hot.time.hour,
          season: hot.time.season,
          placeId: hot.time.placeId,
          thought,
          toolName: null,
          toolArgs: {},
          ok: false,
          errorReason: 'NO_TOOL_CALL',
          latencyMs,
          tokenUsage,
          notes,
          hotObservation: hot,
        };
        trajectory.push(entry);
        options.onTrajectoryUpdate?.(summarizeTrajectory(trajectory, options.ctx.getViewModel(), notes, skills.snapshot().length));
        history.push({ thought, action: 'none', outcome: '未调用工具' });
        return { status: 'idle', thought, entry, reason: 'NO_TOOL_CALL' };
      }

      let parsedArgs: Record<string, unknown> = {};
      if (toolCall.arguments) {
        try {
          parsedArgs = JSON.parse(toolCall.arguments) as Record<string, unknown>;
        } catch {
          parsedArgs = {};
        }
      }

      const { toolResult, skillEvent } = await executeToolCall(toolCall.name, parsedArgs);

      const outcomeText = toolResult.ok
        ? `成功 (${toolCall.name})`
        : `失败：${toolResult.errorReason ?? toolResult.errorCode ?? '未知错误'}`;
      emitLog('action', `${toolCall.name}(${JSON.stringify(parsedArgs).slice(0, 120)}) -> ${outcomeText}`);

      const afterHot = toolResult.hotObservation;
      const entry: TrajectoryEntry = {
        step: trajectory.length + 1,
        ts: Date.now(),
        gameDay: afterHot.time.day,
        hour: afterHot.time.hour,
        season: afterHot.time.season,
        placeId: afterHot.time.placeId,
        thought,
        toolName: toolCall.name,
        toolArgs: parsedArgs,
        ok: toolResult.ok,
        ...(toolResult.errorReason ? { errorReason: toolResult.errorReason } : {}),
        latencyMs,
        tokenUsage,
        notes,
        ...(skillEvent ? { skillEvent } : {}),
        hotObservation: afterHot,
      };
      trajectory.push(entry);
      options.onTrajectoryUpdate?.(summarizeTrajectory(trajectory, options.ctx.getViewModel(), notes, skills.snapshot().length));

      history.push({
        thought,
        action: `${toolCall.name}(${JSON.stringify(parsedArgs).slice(0, 120)})`,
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
        entry,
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
      emitLog('info', `启动直连 LLM 实验托管（模型：${config.model}）`);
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
    getNotes: () => notes,
    setNotes(next: string) {
      notes = next;
      options.onNotesChange?.(notes);
    },
    clearNotes() {
      notes = '';
      options.onNotesChange?.('');
    },
    getSkills: () => skills.snapshot(),
    clearSkills() {
      skills.clear();
      options.onSkillsChange?.([]);
    },
    getTrajectory: () => [...trajectory],
    clearTrajectory() {
      trajectory.length = 0;
      options.onTrajectoryUpdate?.(summarizeTrajectory(trajectory, options.ctx.getViewModel(), notes, skills.snapshot().length));
    },
    summarizeTrajectory: () => summarizeTrajectory(trajectory, options.ctx.getViewModel(), notes, skills.snapshot().length),
    exportTrajectoryJsonl: () => exportTrajectoryJsonl(trajectory, skills.snapshot()),
  };
}
