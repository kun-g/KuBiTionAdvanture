import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGameEngine, type PluginContext } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  createLlmAgentRunner,
  DEFAULT_SAFETY_GUARDRAILS,
  exportTrajectoryJsonl,
  listAgentTools,
  type FetchLike,
} from '@kubition/plugin-agent-autopilot';
import { parseDeterministicSeed, runHeadlessBenchmark } from '../../apps/agent-bridge/src/bench.js';

function createCtx(seed = 5301): { engine: ReturnType<typeof createGameEngine>; ctx: PluginContext } {
  const catalog = createClassicCatalog();
  const engine = createGameEngine({ catalog, seed });
  const ctx: PluginContext = {
    getViewModel: () => engine.getViewModel(),
    dispatch: (cmd) => engine.dispatch(cmd),
    subscribe: (listener) => engine.subscribe(listener),
  };
  return { engine, ctx };
}

describe('M53: Agent Lab (Self-Managed Notes, Experiment Params, Trajectory JSONL & Headless CLI Bench)', () => {
  it('exposes update_notes tool (0 game time), injects latest notes into subsequent turns, honors custom systemPrompt & maxSteps', async () => {
    expect(listAgentTools().some((t) => t.name === 'update_notes')).toBe(true);

    const { ctx } = createCtx(5301);
    const seenSystemPrompts: string[] = [];
    const seenTemps: number[] = [];
    let turn = 0;

    const mockFetch: FetchLike = async (_url, init) => {
      turn += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        temperature: number;
        messages: Array<{ role: string; content: string }>;
      };
      seenTemps.push(body.temperature);
      seenSystemPrompts.push(body.messages[0]?.content ?? '');

      if (turn === 1) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
              choices: [
                {
                  message: {
                    content: '先记录长期生存计划到笔记',
                    tool_calls: [
                      {
                        function: {
                          name: 'update_notes',
                          arguments: JSON.stringify({ notes: '计划：1. 攒木头建制造台 2. 血量低于40%立即回营' }),
                        },
                      },
                    ],
                  },
                },
              ],
            };
          },
          async text() { return ''; },
        };
      }

      return {
        ok: true,
        status: 200,
        async json() {
          return {
            usage: { prompt_tokens: 140, completion_tokens: 25, total_tokens: 165 },
            choices: [
              {
                message: {
                  content: '睡 1 小时测试轨迹记录',
                  tool_calls: [{ function: { name: 'sleep', arguments: '{"hours":1}' } }],
                },
              },
            ],
          };
        },
        async text() { return ''; },
      };
    };

    const runner = createLlmAgentRunner({
      ctx,
      config: {
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'lab-mock',
        goal: '自定义目标',
        systemPrompt: 'CUSTOM_LAB_PROMPT_HEADER',
        temperature: 0.7,
        maxWindowTurns: 4,
        maxSteps: 2,
        stepIntervalMs: 100,
      },
      guardrails: { ...DEFAULT_SAFETY_GUARDRAILS, pauseOnEvent: false },
      fetchFn: mockFetch,
    });

    const hourBefore = ctx.getViewModel().clock.hour;
    const s1 = await runner.stepOnce();
    expect(s1.status).toBe('acted');
    expect(s1.toolName).toBe('update_notes');
    // Zero game time consumed by update_notes
    expect(ctx.getViewModel().clock.hour).toBe(hourBefore);
    expect(runner.getNotes()).toContain('攒木头建制造台');

    const s2 = await runner.stepOnce();
    expect(s2.status).toBe('acted');
    expect(s2.toolName).toBe('sleep');
    // Turn 2 system prompt must contain BOTH custom systemPrompt and persisted notes!
    expect(seenSystemPrompts[1]).toContain('CUSTOM_LAB_PROMPT_HEADER');
    expect(seenSystemPrompts[1]).toContain('攒木头建制造台');
    expect(seenTemps).toEqual([0.7, 0.7]);

    // Step 3 hits maxSteps = 2 -> auto-pause with MAX_STEPS_REACHED
    const s3 = await runner.stepOnce();
    expect(s3.status).toBe('paused_for_human');
    expect(s3.reason).toBe('MAX_STEPS_REACHED');

    // Verify Trajectory summary & JSONL export
    const summary = runner.summarizeTrajectory();
    expect(summary.totalSteps).toBe(2);
    expect(summary.promptTokens).toBe(260);
    expect(summary.completionTokens).toBe(55);
    expect(summary.totalTokens).toBe(315);
    expect(summary.finalNotes).toContain('攒木头建制造台');

    const jsonl = runner.exportTrajectoryJsonl();
    const lines = jsonl.trim().split('\n');
    expect(lines.length).toBe(3); // 2 trajectory steps + 1 run_metadata
    const parsed0 = JSON.parse(lines[0]!) as { step: number; toolName: string; tokenUsage: { totalTokens: number } };
    expect(parsed0.step).toBe(1);
    expect(parsed0.toolName).toBe('update_notes');
    expect(parsed0.tokenUsage.totalTokens).toBe(150);
    expect(exportTrajectoryJsonl(runner.getTrajectory(), undefined, { toolProfile: summary.toolProfile, toolCount: summary.toolCount })).toBe(jsonl);
  });

  it('runs CLI headless benchmark deterministically with fixed string/number seed and writes valid JSONL file', async () => {
    expect(parseDeterministicSeed('lab-seed-alpha')).toBe(parseDeterministicSeed('lab-seed-alpha'));
    expect(parseDeterministicSeed('20261208')).toBe(20261208);

    const makeMockFetch = (): FetchLike => {
      let step = 0;
      return async () => {
        step += 1;
        const tool =
          step === 1
            ? { name: 'update_notes', arguments: '{"notes":"先去森林采集"}' }
            : step === 2
              ? { name: 'travel', arguments: '{"placeId":"forest"}' }
              : { name: 'return_home', arguments: '{}' };
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
              choices: [{ message: { content: `步骤 ${step}`, tool_calls: [{ function: tool }] } }],
            };
          },
          async text() { return ''; },
        };
      };
    };

    const tmpFile = path.join(os.tmpdir(), `kubition-m53-bench-${Date.now()}.jsonl`);
    try {
      const runA = await runHeadlessBenchmark({
        seed: 'lab-seed-alpha',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'mock-bench',
        maxSteps: 3,
        outPath: tmpFile,
        fetchFn: makeMockFetch(),
      });
      const runB = await runHeadlessBenchmark({
        seed: 'lab-seed-alpha',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'mock-bench',
        maxSteps: 3,
        fetchFn: makeMockFetch(),
      });

      expect(runA.seed).toBe(runB.seed);
      expect(runA.stopReason).toBe('MAX_STEPS_REACHED');
      expect(runA.summary.totalSteps).toBe(3);
      expect(runA.summary.totalTokens).toBe(360);
      expect(runA.summary.daysSurvived).toBe(runB.summary.daysSurvived);
      expect(runA.trajectory.map((t) => [t.toolName, t.ok, t.placeId])).toEqual(
        runB.trajectory.map((t) => [t.toolName, t.ok, t.placeId])
      );

      expect(fs.existsSync(tmpFile)).toBe(true);
      const writtenLines = fs.readFileSync(tmpFile, 'utf-8').trim().split('\n');
      expect(writtenLines.length).toBe(4); // 3 trajectory steps + 1 run_metadata
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });
});
