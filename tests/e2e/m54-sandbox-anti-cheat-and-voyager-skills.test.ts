import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGameEngine, type PluginContext } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  buildHotObservation,
  createSkillLibrary,
  invokeAgentTool,
  listOpenAiTools,
  type FetchLike,
  type ScriptExecutionRpcBridge,
} from '@kubition/plugin-agent-autopilot';
import { createNodeWorkerSandbox } from '../../apps/agent-bridge/src/node-sandbox.js';
import { runHeadlessBenchmark } from '../../apps/agent-bridge/src/bench.js';

function createBridge(seed = 5401, options?: { guardrail?: () => string | null }) {
  const catalog = createClassicCatalog();
  const engine = createGameEngine({ catalog, seed });
  const ctx: PluginContext = {
    getViewModel: () => engine.getViewModel(),
    dispatch: (cmd) => engine.dispatch(cmd),
    subscribe: (listener) => engine.subscribe(listener),
  };
  const skills = createSkillLibrary();
  const rpc: ScriptExecutionRpcBridge = {
    async getState() {
      return buildHotObservation(ctx.getViewModel());
    },
    async query(toolName, args) {
      return invokeAgentTool(ctx, toolName, args);
    },
    async call(toolName, args) {
      return invokeAgentTool(ctx, toolName, args);
    },
    checkGuardrail() {
      return options?.guardrail ? options.guardrail() : null;
    },
    getSkillCode(name) {
      return skills.getSkill(name)?.code ?? null;
    },
    recordSkillOutcome(name, ok) {
      skills.recordOutcome(name, ok);
    },
  };
  return { engine, ctx, skills, rpc };
}

describe('M54: Anti-Cheat Isolated Script Sandbox & Voyager Skill Library', () => {
  it('blocks access to process, require, fs, window, localStorage, fetch, and Function constructor escape', async () => {
    const sandbox = createNodeWorkerSandbox();
    const { rpc } = createBridge(5401);

    const probe = await sandbox.execute(
      {
        code: `
          const seen = {
            proc: typeof process,
            req: typeof require,
            fs: typeof fs,
            win: typeof window,
            ls: typeof localStorage,
            ft: typeof fetch,
            glob: typeof globalThis,
          };
          let escapeBlocked = false;
          try {
            const fn = (() => {}).constructor('return process');
            fn();
          } catch (e) {
            escapeBlocked = true;
          }
          return { seen, escapeBlocked };
        `,
        timeoutMs: 2500,
      },
      rpc
    );

    expect(probe.ok).toBe(true);
    const val = probe.value as { seen: Record<string, string>; escapeBlocked: boolean };
    expect(val.seen).toEqual({
      proc: 'undefined',
      req: 'undefined',
      fs: 'undefined',
      win: 'undefined',
      ls: 'undefined',
      ft: 'undefined',
      glob: 'undefined',
    });
    expect(val.escapeBlocked).toBe(true);
  });

  it('physically terminates infinite loop while(true){} on timeout without blocking main thread', async () => {
    const sandbox = createNodeWorkerSandbox();
    const { rpc } = createBridge(5402);

    const t0 = Date.now();
    const res = await sandbox.execute(
      {
        code: 'while (true) {}',
        timeoutMs: 300,
      },
      rpc
    );
    const elapsed = Date.now() - t0;

    expect(res.ok).toBe(false);
    expect(res.terminatedBy).toBe('timeout');
    expect(elapsed).toBeLessThan(2500);
    expect(res.hotObservation).toBeDefined();
  });

  it('enforces maxActions cap and safety guardrail interruption mid-script', async () => {
    const sandbox = createNodeWorkerSandbox();

    // 1. maxActions = 2 aborts on 3rd call
    const b1 = createBridge(5403);
    const maxActRes = await sandbox.execute(
      {
        code: `
          await game.call('sleep', { hours: 1 });
          await game.call('sleep', { hours: 1 });
          await game.call('sleep', { hours: 1 });
        `,
        maxActions: 2,
        timeoutMs: 3000,
      },
      b1.rpc
    );
    expect(maxActRes.ok).toBe(false);
    expect(maxActRes.terminatedBy).toBe('max_actions');
    expect(maxActRes.actionsExecuted).toBe(2);
    expect(maxActRes.hotObservation).toBeDefined();

    // 2. Guardrail triggered after 1st action immediately aborts
    let calls = 0;
    const b2 = createBridge(5404, {
      guardrail: () => (calls >= 1 ? 'LOW_HP_INTERRUPT' : null),
    });
    const wrappedRpc: ScriptExecutionRpcBridge = {
      ...b2.rpc,
      async call(toolName, args) {
        calls += 1;
        return b2.rpc.call(toolName, args);
      },
    };
    const guardRes = await sandbox.execute(
      {
        code: `
          await game.call('sleep', { hours: 1 });
          await game.call('sleep', { hours: 1 });
        `,
        maxActions: 10,
        timeoutMs: 3000,
      },
      wrappedRpc
    );
    expect(guardRes.ok).toBe(false);
    expect(guardRes.terminatedBy).toBe('guardrail');
    expect(guardRes.actionsExecuted).toBe(1);
    expect(guardRes.errorReason).toContain('LOW_HP_INTERRUPT');
  });

  it('supports Voyager SkillLibrary upsert (v1 -> v2), args passing, skill composition, and max recursion depth guard', async () => {
    const sandbox = createNodeWorkerSandbox();
    const { skills, rpc } = createBridge(5405);

    const v1 = skills.saveSkill({ name: 'nap', description: 'Sleep N hours', code: 'await game.call("sleep", { hours: args.hours || 1 }); return "slept";' });
    expect(v1.version).toBe(1);
    const v2 = skills.saveSkill({ name: 'nap', description: 'Sleep N hours v2', code: 'const r = await game.call("sleep", { hours: args.hours || 1 }); return { ok: r.ok, h: args.hours };' });
    expect(v2.version).toBe(2);

    // Composition skill calling `nap`
    skills.saveSkill({ name: 'double_nap', description: 'Call nap twice', code: 'const a = await game.runSkill("nap", { hours: 1 }); return { composed: true, a };' });

    const compRes = await sandbox.execute(
      {
        code: 'return await game.runSkill("double_nap", {});',
        timeoutMs: 3000,
      },
      rpc
    );
    expect(compRes.ok).toBe(true);
    expect(compRes.actionsExecuted).toBe(1);
    expect(skills.getSkill('nap')?.successCount).toBe(1);
    expect(skills.getSkill('double_nap')?.successCount).toBe(1);

    // Infinite recursion intercepted by maxSkillDepth = 4
    skills.saveSkill({ name: 'recurse_self', description: 'Infinite recursion', code: 'return await game.runSkill("recurse_self", {});' });
    const recRes = await sandbox.execute(
      {
        code: 'return await game.runSkill("recurse_self", {});',
        maxSkillDepth: 4,
        timeoutMs: 3000,
      },
      rpc
    );
    expect(recRes.ok).toBe(false);
    expect(recRes.terminatedBy).toBe('max_depth');
    expect(recRes.errorReason).toContain('MAX_SKILL_DEPTH_EXCEEDED');

    // delete_skill works cleanly
    expect(skills.deleteSkill('recurse_self')).toBe(true);
    expect(skills.getSkill('recurse_self')).toBeNull();
  });

  it('injects script/skill tools strictly per A/B flags and runs CLI agent-bench with --enable-scripts --enable-skills end-to-end', async () => {
    const baseTools = listOpenAiTools({ enableScripts: false, enableSkills: false }).map((t) => t.function.name);
    expect(baseTools).not.toContain('run_script');
    expect(baseTools).not.toContain('save_skill');

    const fullTools = listOpenAiTools({ enableScripts: true, enableSkills: true }).map((t) => t.function.name);
    expect(fullTools).toContain('run_script');
    expect(fullTools).toContain('save_skill');
    expect(fullTools).toContain('run_skill');
    expect(fullTools).toContain('get_skill');
    expect(fullTools).toContain('delete_skill');

    let step = 0;
    const mockFetch: FetchLike = async () => {
      step += 1;
      const tool =
        step === 1
          ? {
              name: 'save_skill',
              arguments: JSON.stringify({
                name: 'quick_rest',
                description: 'Sleep specified hours',
                code: 'await game.call("sleep", { hours: args.hours || 2 }); return "done";',
              }),
            }
          : step === 2
            ? {
                name: 'run_skill',
                arguments: JSON.stringify({ name: 'quick_rest', args: { hours: 2 } }),
              }
            : {
                name: 'run_script',
                arguments: JSON.stringify({ code: 'const s = await game.getState(); log("day", s.time.day); return s.time.day;' }),
              };
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            usage: { prompt_tokens: 110, completion_tokens: 30, total_tokens: 140 },
            choices: [{ message: { content: `实验步骤 ${step}`, tool_calls: [{ function: tool }] } }],
          };
        },
        async text() { return ''; },
      };
    };

    const tmpOut = path.join(os.tmpdir(), `kubition-m54-bench-${Date.now()}.jsonl`);
    try {
      const res = await runHeadlessBenchmark({
        seed: 5409,
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'mock-voyager',
        maxSteps: 3,
        enableScripts: true,
        enableSkills: true,
        outPath: tmpOut,
        fetchFn: mockFetch,
      });

      expect(res.summary.totalSteps).toBe(3);
      expect(res.summary.skillsCount).toBe(1);
      expect(res.skills[0]?.name).toBe('quick_rest');
      expect(res.skills[0]?.successCount).toBe(1);

      const lines = fs.readFileSync(tmpOut, 'utf-8').trim().split('\n');
      expect(lines.length).toBe(5); // 3 trajectory steps + 1 run_metadata + 1 skill_library_snapshot
      const lastLine = JSON.parse(lines[lines.length - 1]!) as { type: string; skills: Array<{ name: string }> };
      expect(lastLine.type).toBe('skill_library_snapshot');
      expect(lastLine.skills[0]?.name).toBe('quick_rest');
    } finally {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    }
  });
});
