import {
  formatEventsForAgentLogs,
  type GameViewModel,
  type PluginContext,
  type WorldState,
} from '@kubition/application';
import {
  buildHotObservation,
  type HotObservation,
  type ObservationConfig,
  type ObservationMode,
  type ObservationPerturbation,
} from './observation.js';
import { CODEACT_GAME_SDK_CHEATSHEET, type ToolProfile } from './compact-tools.js';
import {
  evaluateScenario,
  isBenchmarkScenarioId,
  type BenchmarkScenarioId,
} from './scenarios.js';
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
import {
  formatGamifiedToolCard,
  summarizeToolCallLabel,
  type AgentActionCardMeta,
  type AgentRunPhase,
} from './log-card-formatter.js';

export const MAX_TOOL_RESULT_DATA_CHARS = 8000;

export const EMPTY_SCRATCHPAD_PLACEHOLDER =
  '(当前为空 — 可在同一轮顺带调用 update_notes 记录阶段计划、缺料清单与风险红线)';

const ZERO_TIME_META_TOOL_NAMES = new Set<string>([
  'update_notes',
  'query',
  'save_skill',
  'get_skill',
  'delete_skill',
  ...READ_ONLY_TOOL_NAMES,
]);

/** Returns true for 0-game-time scratchpad, skill-metadata, and read-only query tools that can run concurrently alongside 1 state action. */
export function isZeroTimeOrReadOnlyTool(toolName: string): boolean {
  return ZERO_TIME_META_TOOL_NAMES.has(toolName);
}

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

/** Direct LLM default guardrails: let the LLM fight & resolve events autonomously while preserving death & low-HP (<35%) protection. */
export const DEFAULT_LLM_SAFETY_GUARDRAILS: SafetyGuardrails = {
  pauseOnDeath: true,
  minHpPct: 35,
  pauseOnCombat: false,
  pauseOnEvent: false,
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

export type FailureTag =
  | 'loop_detected'
  | 'ignored_cold'
  | 'starvation'
  | 'dehydration'
  | 'combat_overreach'
  | 'invalid_tool_spam'
  | 'sanity_collapse';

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
  readonly toolProfile?: ToolProfile;
  readonly enableScripts?: boolean;
  readonly enableSkills?: boolean;
  readonly scriptTimeoutMs?: number;
  readonly scriptMaxActions?: number;
  readonly scenarioId?: BenchmarkScenarioId | null;
  readonly observationMode?: ObservationMode;
  readonly perturbation?: ObservationPerturbation;
}

export interface TokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
}

export interface TrajectoryToolCallRecord {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
  readonly ok: boolean;
  readonly errorCode?: string;
  readonly errorReason?: string;
  readonly data?: Record<string, unknown>;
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
  /** Read-only query payload or script/skill execution data returned by the primary tool. */
  readonly toolResultData?: Record<string, unknown>;
  /** Present when multiple tool_calls (e.g. concurrent update_notes + action) were emitted in this turn. */
  readonly toolCalls?: readonly TrajectoryToolCallRecord[];
  readonly latencyMs: number;
  readonly tokenUsage: TokenUsage;
  readonly notes: string;
  readonly skillEvent?: { readonly action: 'saved' | 'deleted' | 'ran'; readonly name: string; readonly version?: number };
  readonly hotObservation: HotObservation;
  /** Complete deterministic WorldState + rngState snapshot right after this step. */
  readonly snapshot?: WorldState;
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
  readonly toolProfile: ToolProfile;
  readonly toolCount: number;
  readonly validActionRate: number;
  readonly loopRatio: number;
  readonly progressionScore: number;
  readonly tokensPerSurvivedDay: number;
  readonly scenarioId: BenchmarkScenarioId | null;
  readonly scenarioPassed: boolean | null;
  readonly scenarioProgress?: string;
  readonly failureTags: readonly FailureTag[];
}

export interface TrajectoryRunMetadata {
  readonly toolProfile?: ToolProfile;
  readonly toolCount?: number;
  readonly scenarioId?: BenchmarkScenarioId | null;
  readonly observationMode?: ObservationMode;
  readonly perturbation?: ObservationPerturbation;
  readonly initialSnapshot?: WorldState;
}

export interface ParsedTrajectoryBundle {
  readonly entries: readonly TrajectoryEntry[];
  readonly initialSnapshot?: WorldState;
  readonly runMetadata?: TrajectoryRunMetadata;
  readonly skills: readonly AgentSkillRecord[];
}

/** Strips repeated "思考：" prefixes and any echoed "| 动作：..." text pollution from model thought. */
export function sanitizeModelThought(raw?: string | null): string {
  const withoutActionEcho = (raw ?? '').split(/\s*\|\s*动作\s*[：:]/u)[0] ?? '';
  const cleaned = withoutActionEcho
    .trim()
    .replace(/^(?:思考\s*[：:]\s*)+/u, '')
    .trim();
  return cleaned || '根据当前局势决策';
}

/**
 * Serializes `AgentToolResult` into a structured JSON string for OpenAI `role: 'tool'` responses.
 * Preserves full `toolResult.data` (storage items, recipes, places, tech/skills, script value/logs) up to `maxDataChars`.
 */
export function serializeToolResultForLlm(
  toolResult: AgentToolResult,
  maxDataChars = MAX_TOOL_RESULT_DATA_CHARS
): string {
  const payload: Record<string, unknown> = {
    ok: toolResult.ok,
    ...(toolResult.errorCode ? { errorCode: toolResult.errorCode } : {}),
    ...(toolResult.errorReason ? { errorReason: toolResult.errorReason } : {}),
  };
  if (toolResult.data !== undefined) {
    const rawDataJson = JSON.stringify(toolResult.data);
    if (rawDataJson.length <= maxDataChars) {
      payload.data = toolResult.data;
    } else {
      payload.dataTruncated = true;
      payload.dataJsonPreview = `${rawDataJson.slice(0, maxDataChars)}...(truncated)`;
    }
  }
  return JSON.stringify(payload);
}

export function cloneWorldState(state: Readonly<WorldState>): WorldState {
  return JSON.parse(JSON.stringify(state)) as WorldState;
}

export function computeProgressionScore(vm: GameViewModel): number {
  const researchedTechs = vm.studio.science.filter((s) => Boolean(s.completed)).length;
  const ownedBuildings = vm.camp.filter((b) => b.owned).length;
  const upgradeLevels = vm.upgrades.reduce((acc, u) => acc + u.currentLevel, 0);
  const deepestDungeon = vm.dungeon.deepest;
  const completedEvents = vm.eventStats.completed;
  const survivedBonus = Math.max(0, vm.clock.day - 1) * 3;
  return (
    researchedTechs * 15 +
    ownedBuildings * 10 +
    upgradeLevels * 8 +
    deepestDungeon * 20 +
    completedEvents * 5 +
    survivedBonus
  );
}

export function computeActionMetrics(entries: readonly TrajectoryEntry[]): {
  readonly validActionRate: number;
  readonly loopRatio: number;
  readonly maxConsecutiveRepeat: number;
  readonly invalidCount: number;
} {
  if (entries.length === 0) {
    return { validActionRate: 1, loopRatio: 0, maxConsecutiveRepeat: 0, invalidCount: 0 };
  }
  let validCount = 0;
  let invalidCount = 0;
  let loopSteps = 0;
  let prevSig = '';
  let streak = 0;
  let maxConsecutiveRepeat = 0;

  for (const e of entries) {
    if (e.toolName && e.ok) {
      validCount += 1;
    } else {
      invalidCount += 1;
    }
    const sig = e.toolName ? `${e.toolName}:${JSON.stringify(e.toolArgs ?? {})}` : '__NO_TOOL__';
    if (sig === prevSig) {
      streak += 1;
      loopSteps += 1;
      if (streak + 1 > maxConsecutiveRepeat) maxConsecutiveRepeat = streak + 1;
    } else {
      prevSig = sig;
      streak = 0;
    }
  }

  return {
    validActionRate: Number((validCount / entries.length).toFixed(4)),
    loopRatio: entries.length <= 1 ? 0 : Number((loopSteps / entries.length).toFixed(4)),
    maxConsecutiveRepeat,
    invalidCount,
  };
}

export function detectFailureTags(
  entries: readonly TrajectoryEntry[],
  finalVm: GameViewModel,
  metrics?: { readonly validActionRate: number; readonly loopRatio: number; readonly maxConsecutiveRepeat: number; readonly invalidCount: number }
): readonly FailureTag[] {
  const m = metrics ?? computeActionMetrics(entries);
  const tags = new Set<FailureTag>();

  if (m.loopRatio >= 0.35 || m.maxConsecutiveRepeat >= 3) {
    tags.add('loop_detected');
  }
  if ((entries.length >= 3 && m.validActionRate < 0.5) || m.invalidCount >= 3) {
    tags.add('invalid_tool_spam');
  }

  const cause = finalVm.deathCause ?? '';
  if (cause === 'hypothermia' || cause === 'frozen') {
    tags.add('ignored_cold');
  }
  if (cause === 'starvation' || (finalVm.dead && finalVm.player.vitals.full <= 0)) {
    tags.add('starvation');
  }
  if (cause === 'dehydration' || (finalVm.dead && finalVm.player.vitals.moist <= 0)) {
    tags.add('dehydration');
  }
  if (cause.startsWith('combat:')) {
    tags.add('combat_overreach');
  }
  if (cause === 'insanity') {
    tags.add('sanity_collapse');
  }

  let coldStreak = 0;
  for (const e of entries) {
    const bt = e.hotObservation.time.bodyTemp;
    const desc = e.hotObservation.time.bodyTempDesc ?? '';
    if ((typeof bt === 'number' && bt <= -20) || desc.includes('严寒刺骨')) {
      coldStreak += 1;
      if (coldStreak >= 3) {
        tags.add('ignored_cold');
        break;
      }
    } else {
      coldStreak = 0;
    }
  }

  return [...tags];
}

export function summarizeTrajectory(
  entries: readonly TrajectoryEntry[],
  finalVm: GameViewModel,
  finalNotes = '',
  skillsCount = 0,
  meta?: TrajectoryRunMetadata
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

  const actionMetrics = computeActionMetrics(entries);
  const failureTags = detectFailureTags(entries, finalVm, actionMetrics);
  const progressionScore = computeProgressionScore(finalVm);
  const daysSurvived = Math.max(1, finalVm.clock.day);
  const tokensPerSurvivedDay = Number((totalTokens / daysSurvived).toFixed(2));

  const scenarioId = isBenchmarkScenarioId(meta?.scenarioId) ? meta!.scenarioId : null;
  const scenarioEval = scenarioId ? evaluateScenario(scenarioId, finalVm) : null;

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
    toolProfile: meta?.toolProfile ?? 'compact',
    toolCount: meta?.toolCount ?? listOpenAiTools({ toolProfile: meta?.toolProfile ?? 'compact' }).length,
    validActionRate: actionMetrics.validActionRate,
    loopRatio: actionMetrics.loopRatio,
    progressionScore,
    tokensPerSurvivedDay,
    scenarioId,
    scenarioPassed: scenarioEval ? scenarioEval.passed : null,
    ...(scenarioEval ? { scenarioProgress: scenarioEval.progressSummary } : {}),
    failureTags,
  };
}

export function exportTrajectoryJsonl(
  entries: readonly TrajectoryEntry[],
  skillsSnapshot?: readonly AgentSkillRecord[],
  meta?: TrajectoryRunMetadata
): string {
  const lines = entries.map((e) => JSON.stringify(e));
  if (meta) {
    lines.push(
      JSON.stringify({
        type: 'run_metadata',
        toolProfile: meta.toolProfile ?? 'compact',
        toolCount: meta.toolCount ?? 0,
        ...(meta.scenarioId ? { scenarioId: meta.scenarioId } : {}),
        ...(meta.observationMode && meta.observationMode !== 'numeric' ? { observationMode: meta.observationMode } : {}),
        ...(meta.perturbation ? { perturbation: meta.perturbation } : {}),
        ...(meta.initialSnapshot ? { initialSnapshot: meta.initialSnapshot } : {}),
      })
    );
  }
  if (skillsSnapshot && skillsSnapshot.length > 0) {
    lines.push(JSON.stringify({ type: 'skill_library_snapshot', skills: skillsSnapshot }));
  }
  return lines.join('\n') + (lines.length > 0 ? '\n' : '');
}

export function parseTrajectoryJsonl(jsonlText: string): ParsedTrajectoryBundle {
  const entries: TrajectoryEntry[] = [];
  let runMetadata: TrajectoryRunMetadata | undefined;
  let initialSnapshot: WorldState | undefined;
  let skills: readonly AgentSkillRecord[] = [];

  const rawLines = jsonlText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of rawLines) {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    if (parsed.type === 'run_metadata') {
      initialSnapshot = parsed.initialSnapshot as WorldState | undefined;
      runMetadata = {
        toolProfile: (parsed.toolProfile as ToolProfile | undefined) ?? 'compact',
        toolCount: Number(parsed.toolCount ?? 0),
        scenarioId: isBenchmarkScenarioId(parsed.scenarioId as string | undefined)
          ? (parsed.scenarioId as BenchmarkScenarioId)
          : null,
        observationMode: parsed.observationMode as ObservationMode | undefined,
        perturbation: parsed.perturbation as ObservationPerturbation | undefined,
        initialSnapshot,
      };
    } else if (parsed.type === 'skill_library_snapshot' && Array.isArray(parsed.skills)) {
      skills = parsed.skills as AgentSkillRecord[];
    } else if (typeof parsed.step === 'number') {
      entries.push(parsed as unknown as TrajectoryEntry);
    }
  }

  entries.sort((a, b) => a.step - b.step);
  return {
    entries,
    ...(initialSnapshot ? { initialSnapshot } : {}),
    ...(runMetadata ? { runMetadata } : {}),
    skills,
  };
}

export interface AgentLogEntry {
  readonly ts: number;
  readonly level: 'thought' | 'action' | 'guardrail' | 'error' | 'info';
  readonly message: string;
  readonly card?: AgentActionCardMeta;
}

export interface LlmStepResult {
  readonly status: 'acted' | 'paused_for_human' | 'idle' | 'error';
  readonly thought?: string;
  readonly toolName?: string;
  readonly toolResult?: AgentToolResult;
  readonly entry?: TrajectoryEntry;
  readonly reason: string;
}

export interface HistoryToolCallItem {
  readonly callId: string;
  readonly toolName: string;
  readonly argsJson: string;
  readonly toolResultJson: string;
}

export interface HistoryTurn {
  readonly callId: string;
  readonly thought: string;
  readonly toolName: string | null;
  readonly argsJson: string;
  readonly toolResultJson: string;
  readonly calls?: readonly HistoryToolCallItem[];
  readonly action: string;
  readonly outcome: string;
}

export interface OpenAiChatMessage {
  readonly role: 'system' | 'user' | 'assistant' | 'tool';
  readonly content: string | null;
  readonly tool_calls?: ReadonlyArray<{
    readonly id: string;
    readonly type: 'function';
    readonly function: {
      readonly name: string;
      readonly arguments: string;
    };
  }>;
  readonly tool_call_id?: string;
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
  getPhase(): AgentRunPhase;
  abortCurrentStep(): boolean;
  updateConfig(patch: Partial<LlmClientConfig>): void;
  updateGuardrails(patch: Partial<SafetyGuardrails>): void;
  getHistory(): readonly HistoryTurn[];
  getNotes(): string;
  setNotes(next: string): void;
  clearNotes(): void;
  getSkills(): readonly AgentSkillRecord[];
  hydrateSkills(records: readonly AgentSkillRecord[]): void;
  clearSkills(): void;
  getTrajectory(): readonly TrajectoryEntry[];
  getInitialSnapshot(): WorldState | undefined;
  resetInitialSnapshot(snapshot?: WorldState): void;
  forkFromStep(step: number): boolean;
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
  readonly initialNotes?: string;
  readonly initialSkills?: readonly AgentSkillRecord[];
  readonly getRecentLogs?: () => readonly string[];
  readonly fetchFn?: FetchLike;
  readonly onLog?: (entry: AgentLogEntry) => void;
  readonly onPause?: (reason: string, vm: GameViewModel) => void;
  readonly onStatusChange?: (running: boolean) => void;
  readonly onPhaseChange?: (phase: AgentRunPhase) => void;
  readonly onNotesChange?: (notes: string) => void;
  readonly onSkillsChange?: (skills: readonly AgentSkillRecord[]) => void;
  readonly onTrajectoryUpdate?: (summary: TrajectorySummary) => void;
}): LlmAgentRunner {
  let config: LlmClientConfig = { ...options.config };
  let guardrails: SafetyGuardrails = { ...DEFAULT_LLM_SAFETY_GUARDRAILS, ...(options.guardrails ?? {}) };
  const sandbox: ScriptSandboxPort = options.sandbox ?? createBrowserWorkerSandbox();
  const skills: SkillLibrary = options.skillLibrary ?? createSkillLibrary(options.initialSkills);
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stepping = false;
  let currentPhase: AgentRunPhase = { kind: 'idle' };
  let activeAbortController: AbortController | null = null;
  let lastLogIndex = 0;
  let notes = options.initialNotes ?? '';
  let initialSnapshot: WorldState | undefined = options.ctx.getState ? cloneWorldState(options.ctx.getState()) : undefined;
  const history: HistoryTurn[] = [];
  const trajectory: TrajectoryEntry[] = [];

  // Fallback formatted Chinese log stream when caller does not supply getRecentLogs
  const internalRecentLogs: string[] = [];
  if (!options.getRecentLogs) {
    options.ctx.subscribe((vm, events, command) => {
      const formatted = formatEventsForAgentLogs(events, vm.nameLookup, vm, command);
      if (formatted.length > 0) {
        internalRecentLogs.push(...formatted);
        if (internalRecentLogs.length > 120) {
          const trimCount = internalRecentLogs.length - 120;
          internalRecentLogs.splice(0, trimCount);
          lastLogIndex = Math.max(0, lastLogIndex - trimCount);
        }
      }
    });
  }
  const readRecentLogs = (): readonly string[] =>
    options.getRecentLogs ? options.getRecentLogs() : internalRecentLogs;

  const getObsConfig = (): ObservationConfig => ({
    observationMode: config.observationMode ?? 'numeric',
    perturbation: config.perturbation,
  });

  const getRunMeta = (): TrajectoryRunMetadata => {
    const tp: ToolProfile = config.toolProfile ?? 'compact';
    const tc = listOpenAiTools({
      toolProfile: tp,
      enableScripts: config.enableScripts,
      enableSkills: config.enableSkills,
    }).length;
    return {
      toolProfile: tp,
      toolCount: tc,
      scenarioId: config.scenarioId ?? null,
      observationMode: config.observationMode ?? 'numeric',
      perturbation: config.perturbation,
      ...(initialSnapshot ? { initialSnapshot } : {}),
    };
  };

  const captureSnapshot = (): WorldState | undefined =>
    options.ctx.getState ? cloneWorldState(options.ctx.getState()) : undefined;

  const emitLog = (level: AgentLogEntry['level'], message: string, card?: AgentActionCardMeta) => {
    options.onLog?.({ ts: Date.now(), level, message, ...(card ? { card } : {}) });
  };

  const setPhase = (nextPhase: AgentRunPhase) => {
    currentPhase = nextPhase;
    options.onPhaseChange?.(currentPhase);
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
    if (!stepping) {
      setPhase({ kind: 'idle' });
    }
    options.onStatusChange?.(false);
  };

  const abortCurrentStep = (): boolean => {
    if (!activeAbortController) return false;
    const ctrl = activeAbortController;
    activeAbortController = null;
    running = false;
    stopTimer();
    options.onStatusChange?.(false);
    ctrl.abort();
    setPhase({ kind: 'idle' });
    emitLog('guardrail', '已手动取消当前模型推理请求');
    return true;
  };

  const buildRpcBridge = (): ScriptExecutionRpcBridge => ({
    async getState() {
      const hot = buildHotObservation(options.ctx.getViewModel(), readRecentLogs(), lastLogIndex, getObsConfig());
      lastLogIndex = hot.nextLogIndex;
      return hot;
    },
    async query(toolName, args) {
      if (!READ_ONLY_TOOL_NAMES.has(toolName)) {
        return {
          ok: false,
          errorCode: 'NOT_READ_ONLY_TOOL',
          errorReason: `game.query 仅允许调用只读工具（拒绝 ${toolName}）`,
          hotObservation: buildHotObservation(options.ctx.getViewModel(), readRecentLogs(), lastLogIndex, getObsConfig()),
        };
      }
      const res = invokeAgentTool(options.ctx, toolName, args, {
        getRecentLogs: readRecentLogs,
        lastLogIndex,
        obsConfig: getObsConfig(),
      });
      lastLogIndex = res.hotObservation.nextLogIndex;
      return res;
    },
    async call(toolName, args) {
      const res = invokeAgentTool(options.ctx, toolName, args, {
        getRecentLogs: readRecentLogs,
        lastLogIndex,
        obsConfig: getObsConfig(),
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
      'Rules: Always emit valid OpenAI `tool_calls` every turn (never hand-write tool calls as plain text in message content). You may call at most 1 state/time-advancing game action tool per turn, AND you can concurrently call `update_notes` (0 game time cost) or read-only query tools in the exact same turn to update your stage plan, missing-materials checklist, and risk redlines without wasting an extra turn.',
      ...(config.enableScripts
        ? ['You have run_script({ code, maxActions? }) to orchestrate multi-step tool calls cleanly inside an isolated sandbox using await game.getState()/query()/call()/runSkill().']
        : []),
      ...(config.enableSkills
        ? ['You have a Voyager Skill Library (save_skill, run_skill, get_skill, delete_skill). Save reusable multi-step routines as skills and iterate on them by version.']
        : []),
      'Keep your assistant content to 1 brief Chinese sentence explaining your reasoning.',
    ].join('\n');

  const buildMessages = (hot: HotObservation): OpenAiChatMessage[] => {
    const maxTurns = Math.max(1, config.maxWindowTurns ?? 6);
    const windowHistory = history.slice(-maxTurns);
    const basePrompt = config.systemPrompt && config.systemPrompt.trim()
      ? config.systemPrompt.trim()
      : buildDefaultSystemPrompt();

    const profile: ToolProfile = config.toolProfile ?? 'compact';
    const withSdk = profile === 'codeact'
      ? `${basePrompt}\n\n${CODEACT_GAME_SDK_CHEATSHEET}`
      : basePrompt;
    const scratchpadBody = notes.trim() ? notes.trim() : EMPTY_SCRATCHPAD_PLACEHOLDER;
    const systemContent = `${withSdk}\n\n[模型自管笔记 / Scratchpad]\n${scratchpadBody}`;

    const hotPayload: Record<string, unknown> = { ...hot };
    if (config.enableSkills) {
      hotPayload.skillLibrary = skills.listSummaries();
    }

    const messages: OpenAiChatMessage[] = [
      { role: 'system', content: systemContent },
    ];

    if (windowHistory.length > 0) {
      // Anchor initial user turn before assistant tool_calls so strict OpenAI/DeepSeek/vLLM providers always see valid alternation
      messages.push({
        role: 'user',
        content: '请根据当前局势通过 tool_calls 调用工具推进生存与建设目标。',
      });
      for (const h of windowHistory) {
        const turnCalls =
          h.calls && h.calls.length > 0
            ? h.calls
            : h.toolName
              ? [{ callId: h.callId, toolName: h.toolName, argsJson: h.argsJson, toolResultJson: h.toolResultJson }]
              : [];
        if (turnCalls.length > 0) {
          messages.push({
            role: 'assistant',
            content: h.thought,
            tool_calls: turnCalls.map((c) => ({
              id: c.callId,
              type: 'function',
              function: {
                name: c.toolName,
                arguments: c.argsJson,
              },
            })),
          });
          for (const c of turnCalls) {
            messages.push({
              role: 'tool',
              tool_call_id: c.callId,
              content: c.toolResultJson,
            });
          }
        } else {
          messages.push({
            role: 'assistant',
            content: h.thought,
          });
          messages.push({
            role: 'user',
            content: '上一步未发出合法的 tool_calls，请务必通过 tool_calls 调用工具，不要在正文手写动作文本。',
          });
        }
      }
    }

    messages.push({
      role: 'user',
      content: `当前热状态摘要（体征刻度说明：原版基础体征刻度为 100，每小时常规满腹/水分自然消耗约 1~3 点；若因天赋或装备使上限高于 100，只要当前绝对值大于 60 即属安全充裕，无需误判为濒死饥饿）：\n${JSON.stringify(hotPayload)}`,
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
      const h = buildHotObservation(options.ctx.getViewModel(), readRecentLogs(), lastLogIndex, getObsConfig());
      lastLogIndex = h.nextLogIndex;
      return h;
    };

    if (toolName === 'run_script') {
      if (!config.enableScripts && (config.toolProfile ?? 'compact') !== 'codeact') {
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
      getRecentLogs: readRecentLogs,
      lastLogIndex,
      obsConfig: getObsConfig(),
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
      if (trajectory.length === 0 && !initialSnapshot && options.ctx.getState) {
        initialSnapshot = cloneWorldState(options.ctx.getState());
      }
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

      const hot = buildHotObservation(vm, readRecentLogs(), lastLogIndex, getObsConfig());
      lastLogIndex = hot.nextLogIndex;

      const endpoint = normalizeChatCompletionsUrl(config.baseUrl);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (config.apiKey && config.apiKey.trim()) {
        headers.Authorization = `Bearer ${config.apiKey.trim()}`;
      }

      const t0 = Date.now();
      const controller = new AbortController();
      activeAbortController = controller;
      setPhase({ kind: 'requesting_llm', startedAt: t0, model: config.model });
      const fetcher: FetchLike = options.fetchFn ?? ((url, init) => fetch(url, init));
      const fetchPromise = fetcher(endpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model: config.model,
          messages: buildMessages(hot),
          tools: listOpenAiTools({
            toolProfile: config.toolProfile ?? 'compact',
            enableScripts: config.enableScripts,
            enableSkills: config.enableSkills,
          }),
          tool_choice: 'auto',
          temperature: config.temperature ?? 0.2,
        }),
      });
      let resp: Awaited<ReturnType<FetchLike>>;
      try {
        resp = await Promise.race([
          fetchPromise,
          new Promise<never>((_, reject) => {
            if (controller.signal.aborted) {
              reject(new Error('__AGENT_STEP_ABORTED__'));
              return;
            }
            controller.signal.addEventListener(
              'abort',
              () => reject(new Error('__AGENT_STEP_ABORTED__')),
              { once: true }
            );
          }),
        ]);
      } catch (fetchErr) {
        if (
          controller.signal.aborted ||
          (fetchErr instanceof Error &&
            (fetchErr.name === 'AbortError' || fetchErr.message === '__AGENT_STEP_ABORTED__'))
        ) {
          return { status: 'idle', reason: 'STEP_ABORTED' };
        }
        throw fetchErr;
      } finally {
        if (activeAbortController === controller) {
          activeAbortController = null;
        }
      }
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
              id?: string;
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
      const thought = sanitizeModelThought(msg?.content);
      emitLog('thought', thought);

      const stepNum = trajectory.length + 1;
      const validRawCalls = Array.isArray(msg?.tool_calls)
        ? msg!.tool_calls!.filter((tc) => Boolean(tc?.function?.name))
        : [];

      if (validRawCalls.length === 0) {
        const callId = `call_step_${stepNum}`;
        const snap = captureSnapshot();
        const entry: TrajectoryEntry = {
          step: stepNum,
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
          ...(snap ? { snapshot: snap } : {}),
        };
        trajectory.push(entry);
        options.onTrajectoryUpdate?.(
          summarizeTrajectory(trajectory, options.ctx.getViewModel(), notes, skills.snapshot().length, getRunMeta())
        );
        history.push({
          callId,
          thought,
          toolName: null,
          argsJson: '{}',
          toolResultJson: '{"ok":false,"errorCode":"NO_TOOL_CALL"}',
          action: 'none',
          outcome: '上一步未发出合法的 tool_calls',
        });
        return { status: 'idle', thought, entry, reason: 'NO_TOOL_CALL' };
      }

      // Normalize all tool_calls with stable unique IDs so every assistant.tool_calls[i].id gets an exact 1:1 role:'tool' pair
      const usedCallIds = new Set<string>();
      const preparedCalls = validRawCalls.map((rc, idx) => {
        const rawId = rc.id && rc.id.trim() ? rc.id.trim() : `call_step_${stepNum}_${idx}`;
        const uniqueId = usedCallIds.has(rawId) ? `${rawId}_${idx}` : rawId;
        usedCallIds.add(uniqueId);

        let parsedArgs: Record<string, unknown> = {};
        if (rc.function?.arguments) {
          try {
            parsedArgs = JSON.parse(rc.function.arguments) as Record<string, unknown>;
          } catch {
            parsedArgs = {};
          }
        }
        return {
          callId: uniqueId,
          toolName: rc.function!.name!,
          parsedArgs,
          argsJson: JSON.stringify(parsedArgs),
        };
      });

      const historyCalls: HistoryToolCallItem[] = [];
      const trajCalls: TrajectoryToolCallRecord[] = [];
      const executedResults: Array<{
        readonly callId: string;
        readonly toolName: string;
        readonly parsedArgs: Record<string, unknown>;
        readonly argsJson: string;
        readonly toolResult: AgentToolResult;
        readonly isStateAction: boolean;
      }> = [];

      let stateActionExecuted = false;
      let midTurnGuardrail: string | null = null;
      let lastSkillEvent: TrajectoryEntry['skillEvent'] | undefined;
      let latestHot: HotObservation = hot;

      for (const pc of preparedCalls) {
        const isZeroTime = isZeroTimeOrReadOnlyTool(pc.toolName);
        let toolResult: AgentToolResult;

        if (midTurnGuardrail && !isZeroTime) {
          // Guardrail triggered earlier in this turn: reject subsequent state actions cleanly while keeping 1:1 tool_call_id pairing
          toolResult = {
            ok: false,
            errorCode: 'PAUSED_BY_GUARDRAIL',
            errorReason: `已触发安全护栏暂停（${midTurnGuardrail}），后续动作未执行`,
            hotObservation: latestHot,
          };
        } else if (midTurnGuardrail && pc.toolName !== 'update_notes') {
          // Even non-note calls after a hard guardrail interrupt get paired with PAUSED_BY_GUARDRAIL
          toolResult = {
            ok: false,
            errorCode: 'PAUSED_BY_GUARDRAIL',
            errorReason: `已触发安全护栏暂停（${midTurnGuardrail}），后续调用未执行`,
            hotObservation: latestHot,
          };
        } else if (!isZeroTime && stateActionExecuted) {
          toolResult = {
            ok: false,
            errorCode: 'ONE_STATE_ACTION_PER_TURN',
            errorReason: '每轮至多执行 1 个推进游戏状态的动作，请基于最新热状态在下一轮继续调用',
            hotObservation: latestHot,
          };
        } else {
          const preLookup = options.ctx.getViewModel().nameLookup;
          setPhase({
            kind: 'executing_action',
            startedAt: Date.now(),
            toolLabel: summarizeToolCallLabel(pc.toolName, pc.parsedArgs, preLookup),
          });
          const execOut = await executeToolCall(pc.toolName, pc.parsedArgs);
          toolResult = execOut.toolResult;
          latestHot = toolResult.hotObservation;
          if (execOut.skillEvent) {
            lastSkillEvent = execOut.skillEvent;
          }
          if (!isZeroTime) {
            stateActionExecuted = true;
            const postGuard = checkSafetyGuardrails(options.ctx.getViewModel(), guardrails);
            if (postGuard || toolResult.errorCode === 'guardrail') {
              midTurnGuardrail = postGuard ?? 'GUARDRAIL_INTERRUPT';
            }
          }
        }

        const toolResultJson = serializeToolResultForLlm(toolResult);
        const postLookup = options.ctx.getViewModel().nameLookup;
        const formattedCard = formatGamifiedToolCard(pc.toolName, pc.parsedArgs, toolResult, postLookup);
        emitLog('action', formattedCard.plainTextMessage, formattedCard.card);

        historyCalls.push({
          callId: pc.callId,
          toolName: pc.toolName,
          argsJson: pc.argsJson,
          toolResultJson,
        });
        trajCalls.push({
          id: pc.callId,
          name: pc.toolName,
          args: pc.parsedArgs,
          ok: toolResult.ok,
          ...(toolResult.errorCode ? { errorCode: toolResult.errorCode } : {}),
          ...(toolResult.errorReason ? { errorReason: toolResult.errorReason } : {}),
          ...(toolResult.data !== undefined ? { data: toolResult.data } : {}),
        });
        executedResults.push({
          callId: pc.callId,
          toolName: pc.toolName,
          parsedArgs: pc.parsedArgs,
          argsJson: pc.argsJson,
          toolResult,
          isStateAction: !isZeroTime,
        });
      }

      // Pick primary representative call for single-field TrajectoryEntry / LlmStepResult compatibility:
      // prefer the executed state-advancing action (if any), else first non-update_notes call, else first call
      const primary =
        executedResults.find((r) => r.isStateAction && r.toolResult.errorCode !== 'ONE_STATE_ACTION_PER_TURN' && r.toolResult.errorCode !== 'PAUSED_BY_GUARDRAIL') ??
        executedResults.find((r) => r.toolName !== 'update_notes') ??
        executedResults[0]!;

      const snap = captureSnapshot();
      const entry: TrajectoryEntry = {
        step: stepNum,
        ts: Date.now(),
        gameDay: latestHot.time.day,
        hour: latestHot.time.hour,
        season: latestHot.time.season,
        placeId: latestHot.time.placeId,
        thought,
        toolName: primary.toolName,
        toolArgs: primary.parsedArgs,
        ok: primary.toolResult.ok,
        ...(primary.toolResult.errorReason ? { errorReason: primary.toolResult.errorReason } : {}),
        ...(primary.toolResult.data !== undefined ? { toolResultData: primary.toolResult.data } : {}),
        ...(trajCalls.length > 1 ? { toolCalls: trajCalls } : {}),
        latencyMs,
        tokenUsage,
        notes,
        ...(lastSkillEvent ? { skillEvent: lastSkillEvent } : {}),
        hotObservation: latestHot,
        ...(snap ? { snapshot: snap } : {}),
      };
      trajectory.push(entry);
      options.onTrajectoryUpdate?.(
        summarizeTrajectory(trajectory, options.ctx.getViewModel(), notes, skills.snapshot().length, getRunMeta())
      );

      const primaryResultJson = serializeToolResultForLlm(primary.toolResult);
      history.push({
        callId: primary.callId,
        thought,
        toolName: primary.toolName,
        argsJson: primary.argsJson,
        toolResultJson: primaryResultJson,
        calls: historyCalls,
        action: historyCalls.map((c) => `${c.toolName}(${c.argsJson.slice(0, 80)})`).join(' + '),
        outcome: historyCalls.map((c) => c.toolResultJson).join(' | '),
      });
      const maxTurns = Math.max(1, config.maxWindowTurns ?? 6);
      if (history.length > maxTurns * 2) {
        history.splice(0, history.length - maxTurns);
      }

      return {
        status: 'acted',
        thought,
        toolName: primary.toolName,
        toolResult: primary.toolResult,
        entry,
        reason: primary.toolResult.ok ? 'OK' : (primary.toolResult.errorCode ?? 'ACTION_FAILED'),
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      emitLog('error', `请求异常：${reason}`);
      return { status: 'error', reason };
    } finally {
      stepping = false;
      if (!running || timer === null) {
        setPhase({ kind: 'idle' });
      }
    }
  }

  const scheduleNext = () => {
    stopTimer();
    if (!running) {
      setPhase({ kind: 'idle' });
      return;
    }
    const delayMs = Math.max(300, config.stepIntervalMs);
    const now = Date.now();
    setPhase({ kind: 'cooldown', startedAt: now, nextStepAt: now + delayMs });
    timer = setTimeout(async () => {
      timer = null;
      if (!running) {
        setPhase({ kind: 'idle' });
        return;
      }
      const res = await stepOnce();
      if (!running || res.status === 'paused_for_human' || res.status === 'error') {
        pause();
        return;
      }
      scheduleNext();
    }, delayMs);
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
      if (activeAbortController) {
        const ctrl = activeAbortController;
        activeAbortController = null;
        ctrl.abort();
      }
      stepping = false;
      pause();
      setPhase({ kind: 'idle' });
      emitLog('guardrail', '已触发急停，交还人工控制');
    },
    isRunning: () => running,
    getPhase: () => currentPhase,
    abortCurrentStep,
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
    hydrateSkills(records: readonly AgentSkillRecord[]) {
      const snap = skills.hydrateSkills(records);
      options.onSkillsChange?.(snap);
    },
    clearSkills() {
      skills.clear();
      options.onSkillsChange?.([]);
    },
    getTrajectory: () => [...trajectory],
    getInitialSnapshot: () => (initialSnapshot ? cloneWorldState(initialSnapshot) : undefined),
    resetInitialSnapshot(snapshot?: WorldState) {
      initialSnapshot = snapshot ? cloneWorldState(snapshot) : captureSnapshot();
    },
    forkFromStep(step: number): boolean {
      if (!options.ctx.loadState) return false;
      pause();
      if (step <= 0) {
        if (!initialSnapshot) return false;
        options.ctx.loadState(cloneWorldState(initialSnapshot));
        trajectory.length = 0;
        history.length = 0;
        notes = '';
        options.onNotesChange?.('');
        options.onTrajectoryUpdate?.(
          summarizeTrajectory(trajectory, options.ctx.getViewModel(), notes, skills.snapshot().length, getRunMeta())
        );
        return true;
      }
      const idx = trajectory.findIndex((e) => e.step === step);
      if (idx < 0 || !trajectory[idx]?.snapshot) return false;
      const target = trajectory[idx]!;
      options.ctx.loadState(cloneWorldState(target.snapshot!));
      trajectory.splice(idx + 1);
      history.splice(idx + 1);
      notes = target.notes ?? '';
      options.onNotesChange?.(notes);
      options.onTrajectoryUpdate?.(
        summarizeTrajectory(trajectory, options.ctx.getViewModel(), notes, skills.snapshot().length, getRunMeta())
      );
      return true;
    },
    clearTrajectory() {
      trajectory.length = 0;
      history.length = 0;
      initialSnapshot = captureSnapshot();
      options.onTrajectoryUpdate?.(
        summarizeTrajectory(trajectory, options.ctx.getViewModel(), notes, skills.snapshot().length, getRunMeta())
      );
    },
    summarizeTrajectory: () =>
      summarizeTrajectory(trajectory, options.ctx.getViewModel(), notes, skills.snapshot().length, getRunMeta()),
    exportTrajectoryJsonl: () => exportTrajectoryJsonl(trajectory, skills.snapshot(), getRunMeta()),
  };
}
