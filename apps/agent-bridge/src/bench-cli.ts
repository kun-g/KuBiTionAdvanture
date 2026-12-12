import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isBenchmarkScenarioId,
  type BenchmarkScenarioId,
  type ObservationMode,
  type ToolProfile,
} from '@kubition/plugin-agent-autopilot';
import { runHeadlessBenchmark } from './bench.js';

function parseToolProfile(raw?: string): ToolProfile {
  if (raw === 'granular' || raw === 'codeact' || raw === 'compact') return raw;
  return 'compact';
}

function parseObsMode(raw?: string): ObservationMode {
  return raw === 'narrative' ? 'narrative' : 'numeric';
}

function parseWorldMode(raw?: string): 'classic' | 'remix' {
  return raw === 'remix' ? 'remix' : 'classic';
}

export function parseBenchArgs(argv: readonly string[]): {
  seed?: string;
  worldMode?: 'classic' | 'remix';
  scenarioId?: BenchmarkScenarioId;
  savePath?: string;
  forkFromPath?: string;
  forkStep?: number;
  baseUrl: string;
  apiKey?: string;
  model: string;
  maxSteps?: number;
  goal?: string;
  promptFile?: string;
  temperature: number;
  window: number;
  toolProfile: ToolProfile;
  obsMode: ObservationMode;
  hideEnemyHp: boolean;
  hideResourceRemaining: boolean;
  enableScripts: boolean;
  enableSkills: boolean;
  scriptTimeoutMs?: number;
  scriptMaxActions?: number;
  outPath?: string;
} {
  let seed: string | undefined;
  let worldMode: 'classic' | 'remix' | undefined;
  let scenarioId: BenchmarkScenarioId | undefined;
  let savePath: string | undefined;
  let forkFromPath: string | undefined;
  let forkStep: number | undefined;
  let baseUrl = process.env.OPENAI_BASE_URL ?? 'http://127.0.0.1:11434/v1';
  let apiKey = process.env.OPENAI_API_KEY;
  let model = process.env.OPENAI_MODEL ?? 'qwen2.5:7b';
  let maxSteps: number | undefined;
  let goal: string | undefined;
  let promptFile: string | undefined;
  let temperature = 0.2;
  let window = 6;
  let toolProfile: ToolProfile = 'compact';
  let obsMode: ObservationMode = 'numeric';
  let hideEnemyHp = false;
  let hideResourceRemaining = false;
  let enableScripts = false;
  let enableSkills = false;
  let scriptTimeoutMs: number | undefined;
  let scriptMaxActions: number | undefined;
  let outPath: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    if (a === '--seed' && next) { seed = next; i++; }
    else if (a === '--world-mode' && next) { worldMode = parseWorldMode(next); i++; }
    else if (a === '--scenario' && next) {
      if (!isBenchmarkScenarioId(next)) {
        throw new Error(`Unknown --scenario "${next}". Expected one of: s1_first_week, s2_winter_crisis, s3_dungeon_push, s4_camp_economy, s5_remix_adaptation`);
      }
      scenarioId = next;
      i++;
    }
    else if (a === '--save' && next) { savePath = next; i++; }
    else if (a === '--fork-from' && next) { forkFromPath = next; i++; }
    else if (a === '--fork-step' && next) { forkStep = Math.max(0, Number(next) || 0); i++; }
    else if (a === '--base-url' && next) { baseUrl = next; i++; }
    else if (a === '--api-key' && next) { apiKey = next; i++; }
    else if (a === '--model' && next) { model = next; i++; }
    else if (a === '--max-steps' && next) { maxSteps = Math.max(1, Number(next) || 30); i++; }
    else if (a === '--goal' && next) { goal = next; i++; }
    else if (a === '--prompt-file' && next) { promptFile = next; i++; }
    else if (a === '--temperature' && next) { temperature = Number(next); i++; }
    else if (a === '--window' && next) { window = Math.max(1, Number(next) || 6); i++; }
    else if (a === '--tool-profile' && next) { toolProfile = parseToolProfile(next); i++; }
    else if (a === '--obs-mode' && next) { obsMode = parseObsMode(next); i++; }
    else if (a === '--hide-enemy-hp') { hideEnemyHp = true; }
    else if (a === '--hide-resource-remaining') { hideResourceRemaining = true; }
    else if (a === '--enable-scripts') { enableScripts = true; }
    else if (a === '--enable-skills') { enableSkills = true; }
    else if (a === '--script-timeout-ms' && next) { scriptTimeoutMs = Number(next); i++; }
    else if (a === '--script-max-actions' && next) { scriptMaxActions = Number(next); i++; }
    else if (a === '--out' && next) { outPath = next; i++; }
  }

  return {
    seed,
    worldMode,
    scenarioId,
    savePath,
    forkFromPath,
    forkStep,
    baseUrl,
    apiKey,
    model,
    maxSteps,
    goal,
    promptFile,
    temperature,
    window,
    toolProfile,
    obsMode,
    hideEnemyHp,
    hideResourceRemaining,
    enableScripts,
    enableSkills,
    scriptTimeoutMs,
    scriptMaxActions,
    outPath,
  };
}

async function main(): Promise<void> {
  const args = parseBenchArgs(process.argv.slice(2));
  const systemPrompt = args.promptFile ? fs.readFileSync(args.promptFile, 'utf-8') : undefined;

  console.log(
    `[agent-bench] Starting headless run | model=${args.model} | worldMode=${args.worldMode ?? 'auto'} | scenario=${args.scenarioId ?? 'free'} | toolProfile=${args.toolProfile} | obsMode=${args.obsMode} | seed=${args.seed ?? 'default'}${args.forkFromPath ? ` | fork=${args.forkFromPath}@${args.forkStep ?? 'end'}` : ''}`
  );

  const result = await runHeadlessBenchmark({
    seed: args.seed,
    worldMode: args.worldMode,
    scenarioId: args.scenarioId,
    savePath: args.savePath,
    forkFromPath: args.forkFromPath,
    forkStep: args.forkStep,
    baseUrl: args.baseUrl,
    apiKey: args.apiKey,
    model: args.model,
    maxSteps: args.maxSteps,
    goal: args.goal,
    systemPrompt,
    temperature: args.temperature,
    maxWindowTurns: args.window,
    toolProfile: args.toolProfile,
    observationMode: args.obsMode,
    perturbation: {
      hideExactEnemyHp: args.hideEnemyHp,
      hideResourceRemaining: args.hideResourceRemaining,
    },
    enableScripts: args.enableScripts,
    enableSkills: args.enableSkills,
    scriptTimeoutMs: args.scriptTimeoutMs,
    scriptMaxActions: args.scriptMaxActions,
    outPath: args.outPath,
    onStep: (entry) => {
      console.log(
        `  [Step ${entry.step}] Day ${entry.gameDay} ${entry.hour}:00 | ${entry.toolName ?? 'none'} -> ${entry.ok ? 'OK' : (entry.errorReason ?? 'ERR')} (${entry.latencyMs}ms, tok=${entry.tokenUsage.totalTokens})`
      );
    },
  });

  console.log('\n=== Benchmark Summary ===');
  console.log(
    JSON.stringify(
      {
        seed: result.seed,
        worldMode: result.worldMode,
        ...(result.forkedFromStep !== undefined ? { forkedFromStep: result.forkedFromStep } : {}),
        stopReason: result.stopReason,
        ...result.summary,
        ...(args.outPath ? { trajectoryFile: args.outPath } : {}),
      },
      null,
      2
    )
  );
}

const isDirectEntry = Boolean(process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url)));
if (isDirectEntry) {
  void main();
}
