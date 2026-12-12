import fs from 'node:fs';
import path from 'node:path';
import { createGameEngine, formatEventsForAgentLogs, type PluginContext } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createNodeWorkerSandbox } from './node-sandbox.js';
import {
  buildScenarioWorldState,
  createLlmAgentRunner,
  createSkillLibrary,
  getBenchmarkScenario,
  isBenchmarkScenarioId,
  parseTrajectoryJsonl,
  type AgentSkillRecord,
  type BenchmarkScenarioId,
  type FetchLike,
  type ObservationMode,
  type ObservationPerturbation,
  type SafetyGuardrails,
  type ToolProfile,
  type TrajectoryEntry,
  type TrajectorySummary,
} from '@kubition/plugin-agent-autopilot';

export interface HeadlessBenchmarkOptions {
  readonly seed?: string | number;
  readonly worldMode?: 'classic' | 'remix';
  readonly scenarioId?: BenchmarkScenarioId;
  readonly savePath?: string;
  readonly forkFromPath?: string;
  readonly forkFromJsonl?: string;
  readonly forkStep?: number;
  readonly baseUrl: string;
  readonly apiKey?: string;
  readonly model: string;
  readonly maxSteps?: number;
  readonly goal?: string;
  readonly systemPrompt?: string;
  readonly temperature?: number;
  readonly maxWindowTurns?: number;
  readonly toolProfile?: ToolProfile;
  readonly observationMode?: ObservationMode;
  readonly perturbation?: ObservationPerturbation;
  readonly enableScripts?: boolean;
  readonly enableSkills?: boolean;
  readonly scriptTimeoutMs?: number;
  readonly scriptMaxActions?: number;
  readonly outPath?: string;
  readonly guardrails?: Partial<SafetyGuardrails>;
  readonly fetchFn?: FetchLike;
  readonly onStep?: (entry: TrajectoryEntry) => void;
}

export interface HeadlessBenchmarkResult {
  readonly seed: number;
  readonly worldMode: 'classic' | 'remix';
  readonly scenarioId: BenchmarkScenarioId | null;
  readonly forkedFromStep?: number;
  readonly stopReason: string;
  readonly summary: TrajectorySummary;
  readonly trajectory: readonly TrajectoryEntry[];
  readonly skills: readonly AgentSkillRecord[];
  readonly jsonl: string;
}

/** Deterministic string-or-number seed parser (FNV-1a 32-bit for strings). */
export function parseDeterministicSeed(raw?: string | number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return (Math.abs(Math.trunc(raw)) & 0x7fffffff) || 1;
  }
  const text = String(raw ?? '').trim();
  if (!text) return 20261206;
  if (/^\d+$/.test(text)) {
    return (Number(text) & 0x7fffffff) || 1;
  }
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h & 0x7fffffff) || 1;
}

export async function runHeadlessBenchmark(options: HeadlessBenchmarkOptions): Promise<HeadlessBenchmarkResult> {
  const catalog = createClassicCatalog();
  const scenarioSpec = getBenchmarkScenario(options.scenarioId);
  let activeScenarioId: BenchmarkScenarioId | null = scenarioSpec?.id ?? null;
  const effectiveWorldMode: 'classic' | 'remix' =
    options.worldMode ?? scenarioSpec?.worldMode ?? 'classic';

  let seed = scenarioSpec && options.seed === undefined
    ? scenarioSpec.seed
    : parseDeterministicSeed(options.seed);
  const engine = createGameEngine({ catalog, seed, worldMode: effectiveWorldMode });

  let initialNotes = '';
  const skillLib = createSkillLibrary();
  let forkedFromStep: number | undefined;

  if (scenarioSpec) {
    const scenarioState = buildScenarioWorldState(scenarioSpec.id, catalog);
    engine.loadState(scenarioState);
    seed = engine.getState().seed;
  }

  if (options.savePath) {
    const rawSave = fs.readFileSync(options.savePath, 'utf-8');
    const parsedSave = JSON.parse(rawSave);
    engine.loadState(parsedSave);
    seed = engine.getState().seed;
  }

  const rawForkJsonl = options.forkFromJsonl ?? (options.forkFromPath ? fs.readFileSync(options.forkFromPath, 'utf-8') : undefined);
  if (rawForkJsonl !== undefined) {
    const bundle = parseTrajectoryJsonl(rawForkJsonl);
    const targetStep = options.forkStep ?? bundle.entries.length;
    if (bundle.runMetadata?.scenarioId && !activeScenarioId && isBenchmarkScenarioId(bundle.runMetadata.scenarioId)) {
      activeScenarioId = bundle.runMetadata.scenarioId;
    }
    if (targetStep <= 0) {
      if (!bundle.initialSnapshot) {
        throw new Error('FORK_SNAPSHOT_MISSING: trajectory JSONL has no initialSnapshot for step 0');
      }
      engine.loadState(bundle.initialSnapshot);
      forkedFromStep = 0;
    } else {
      const targetEntry = bundle.entries.find((e) => e.step === targetStep);
      if (!targetEntry || !targetEntry.snapshot) {
        throw new Error(`FORK_SNAPSHOT_MISSING: step ${targetStep} not found or missing snapshot in trajectory`);
      }
      engine.loadState(targetEntry.snapshot);
      initialNotes = targetEntry.notes ?? '';
      forkedFromStep = targetStep;
    }
    skillLib.hydrateSkills(bundle.skills);
    seed = engine.getState().seed;
  }

  const maxSteps = Math.max(1, options.maxSteps ?? scenarioSpec?.defaultMaxSteps ?? 30);

  const recentLogs: string[] = [];
  const unsub = engine.subscribe((vm, events, command) => {
    const formatted = formatEventsForAgentLogs(events, vm.nameLookup, vm, command);
    if (formatted.length > 0) {
      recentLogs.push(...formatted);
      if (recentLogs.length > 120) recentLogs.splice(0, recentLogs.length - 120);
    }
  });

  const ctx: PluginContext = {
    getViewModel: () => engine.getViewModel(),
    getState: () => engine.getState(),
    loadState: (s) => engine.loadState(s),
    getCatalog: () => engine.getCatalog(),
    dispatch: (cmd) => engine.dispatch(cmd),
    subscribe: (listener) => engine.subscribe(listener),
  };

  const guardrails: Partial<SafetyGuardrails> = {
    pauseOnDeath: true,
    minHpPct: 0,
    pauseOnCombat: false,
    pauseOnEvent: false,
    ...(options.guardrails ?? {}),
  };

  const runner = createLlmAgentRunner({
    ctx,
    config: {
      baseUrl: options.baseUrl,
      model: options.model,
      apiKey: options.apiKey,
      goal: options.goal ?? scenarioSpec?.goal ?? '尽可能长久生存、发展营地科技与设施并推进冒险进度',
      systemPrompt: options.systemPrompt,
      temperature: options.temperature ?? 0.2,
      maxWindowTurns: options.maxWindowTurns ?? 6,
      maxSteps,
      toolProfile: options.toolProfile ?? 'compact',
      scenarioId: activeScenarioId,
      observationMode: options.observationMode ?? 'numeric',
      perturbation: options.perturbation,
      enableScripts: Boolean(options.enableScripts),
      enableSkills: Boolean(options.enableSkills),
      scriptTimeoutMs: options.scriptTimeoutMs,
      scriptMaxActions: options.scriptMaxActions,
      stepIntervalMs: 0,
    },
    initialNotes,
    skillLibrary: skillLib,
    sandbox: createNodeWorkerSandbox(),
    guardrails,
    getRecentLogs: () => recentLogs,
    fetchFn: options.fetchFn,
  });

  let stopReason = 'MAX_STEPS_REACHED';
  try {
    for (let i = 0; i < maxSteps + 1; i++) {
      const stepRes = await runner.stepOnce();
      if (stepRes.entry) {
        options.onStep?.(stepRes.entry);
      }
      if (stepRes.status === 'paused_for_human') {
        stopReason = stepRes.reason;
        break;
      }
      if (stepRes.status === 'error') {
        stopReason = stepRes.reason;
        break;
      }
    }
  } finally {
    unsub();
  }

  const trajectory = runner.getTrajectory();
  const skills = runner.getSkills();
  const summary = runner.summarizeTrajectory();
  const jsonl = runner.exportTrajectoryJsonl();

  if (options.outPath) {
    const outAbs = path.resolve(options.outPath);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, jsonl, 'utf-8');
  }

  return {
    seed,
    worldMode: engine.getViewModel().worldMode,
    scenarioId: activeScenarioId,
    ...(forkedFromStep !== undefined ? { forkedFromStep } : {}),
    stopReason,
    summary,
    trajectory,
    skills,
    jsonl,
  };
}
