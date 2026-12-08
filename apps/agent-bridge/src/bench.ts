import fs from 'node:fs';
import path from 'node:path';
import { createGameEngine, type PluginContext } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createNodeWorkerSandbox } from './node-sandbox.js';
import {
  createLlmAgentRunner,
  type AgentSkillRecord,
  type FetchLike,
  type SafetyGuardrails,
  type TrajectoryEntry,
  type TrajectorySummary,
} from '@kubition/plugin-agent-autopilot';

export interface HeadlessBenchmarkOptions {
  readonly seed?: string | number;
  readonly savePath?: string;
  readonly baseUrl: string;
  readonly apiKey?: string;
  readonly model: string;
  readonly maxSteps: number;
  readonly goal?: string;
  readonly systemPrompt?: string;
  readonly temperature?: number;
  readonly maxWindowTurns?: number;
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
  let seed = parseDeterministicSeed(options.seed);
  const engine = createGameEngine({ catalog, seed });

  if (options.savePath) {
    const rawSave = fs.readFileSync(options.savePath, 'utf-8');
    const parsedSave = JSON.parse(rawSave);
    engine.loadState(parsedSave);
    seed = engine.getState().seed;
  }

  const recentLogs: string[] = [];
  const unsub = engine.subscribe((_vm, events) => {
    for (const ev of events) {
      if (ev.type === 'TIME_ADVANCED') continue;
      recentLogs.push(ev.type);
      if (recentLogs.length > 80) recentLogs.splice(0, recentLogs.length - 80);
    }
  });

  const ctx: PluginContext = {
    getViewModel: () => engine.getViewModel(),
    dispatch: (cmd) => engine.dispatch(cmd),
    subscribe: (listener) => engine.subscribe(listener),
  };

  // In Agent Lab headless benchmark mode, let the model handle combat/events autonomously unless overridden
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
      goal: options.goal ?? '尽可能长久生存、发展营地科技与设施并推进冒险进度',
      systemPrompt: options.systemPrompt,
      temperature: options.temperature ?? 0.2,
      maxWindowTurns: options.maxWindowTurns ?? 6,
      maxSteps: Math.max(1, options.maxSteps),
      enableScripts: Boolean(options.enableScripts),
      enableSkills: Boolean(options.enableSkills),
      scriptTimeoutMs: options.scriptTimeoutMs,
      scriptMaxActions: options.scriptMaxActions,
      stepIntervalMs: 0,
    },
    sandbox: createNodeWorkerSandbox(),
    guardrails,
    getRecentLogs: () => recentLogs,
    fetchFn: options.fetchFn,
  });

  let stopReason = 'MAX_STEPS_REACHED';
  try {
    for (let i = 0; i < options.maxSteps + 1; i++) {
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
    stopReason,
    summary,
    trajectory,
    skills,
    jsonl,
  };
}
