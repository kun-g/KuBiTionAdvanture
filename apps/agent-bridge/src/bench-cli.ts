import fs from 'node:fs';
import { runHeadlessBenchmark } from './bench.js';

function parseCliArgs(argv: readonly string[]): {
  seed?: string;
  savePath?: string;
  baseUrl: string;
  apiKey?: string;
  model: string;
  maxSteps: number;
  goal?: string;
  promptFile?: string;
  temperature: number;
  window: number;
  enableScripts: boolean;
  enableSkills: boolean;
  scriptTimeoutMs?: number;
  scriptMaxActions?: number;
  outPath?: string;
} {
  let seed: string | undefined;
  let savePath: string | undefined;
  let baseUrl = process.env.OPENAI_BASE_URL ?? 'http://127.0.0.1:11434/v1';
  let apiKey = process.env.OPENAI_API_KEY;
  let model = process.env.OPENAI_MODEL ?? 'qwen2.5:7b';
  let maxSteps = 30;
  let goal: string | undefined;
  let promptFile: string | undefined;
  let temperature = 0.2;
  let window = 6;
  let enableScripts = false;
  let enableSkills = false;
  let scriptTimeoutMs: number | undefined;
  let scriptMaxActions: number | undefined;
  let outPath: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    if (a === '--seed' && next) { seed = next; i++; }
    else if (a === '--save' && next) { savePath = next; i++; }
    else if (a === '--base-url' && next) { baseUrl = next; i++; }
    else if (a === '--api-key' && next) { apiKey = next; i++; }
    else if (a === '--model' && next) { model = next; i++; }
    else if (a === '--max-steps' && next) { maxSteps = Math.max(1, Number(next) || 30); i++; }
    else if (a === '--goal' && next) { goal = next; i++; }
    else if (a === '--prompt-file' && next) { promptFile = next; i++; }
    else if (a === '--temperature' && next) { temperature = Number(next); i++; }
    else if (a === '--window' && next) { window = Math.max(1, Number(next) || 6); i++; }
    else if (a === '--enable-scripts') { enableScripts = true; }
    else if (a === '--enable-skills') { enableSkills = true; }
    else if (a === '--script-timeout-ms' && next) { scriptTimeoutMs = Number(next); i++; }
    else if (a === '--script-max-actions' && next) { scriptMaxActions = Number(next); i++; }
    else if (a === '--out' && next) { outPath = next; i++; }
  }

  return { seed, savePath, baseUrl, apiKey, model, maxSteps, goal, promptFile, temperature, window, enableScripts, enableSkills, scriptTimeoutMs, scriptMaxActions, outPath };
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const systemPrompt = args.promptFile ? fs.readFileSync(args.promptFile, 'utf-8') : undefined;

  console.log(
    `[agent-bench] Starting headless run | model=${args.model} | baseUrl=${args.baseUrl} | maxSteps=${args.maxSteps} | seed=${args.seed ?? 'default'}`
  );

  const result = await runHeadlessBenchmark({
    seed: args.seed,
    savePath: args.savePath,
    baseUrl: args.baseUrl,
    apiKey: args.apiKey,
    model: args.model,
    maxSteps: args.maxSteps,
    goal: args.goal,
    systemPrompt,
    temperature: args.temperature,
    maxWindowTurns: args.window,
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
        stopReason: result.stopReason,
        ...result.summary,
        ...(args.outPath ? { trajectoryFile: args.outPath } : {}),
      },
      null,
      2
    )
  );
}

void main();
