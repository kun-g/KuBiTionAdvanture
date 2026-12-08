import { describe, expect, it } from 'vitest';
import { createGameEngine, type PluginContext } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  CODEACT_GAME_SDK_CHEATSHEET,
  COMPACT_TOOL_SPECS,
  createLlmAgentRunner,
  DEFAULT_SAFETY_GUARDRAILS,
  estimateToolProfileStats,
  invokeAgentTool,
  listAgentTools,
  listToolsForProfile,
  type FetchLike,
} from '@kubition/plugin-agent-autopilot';
import { createAgentBridgeServer } from '../../apps/agent-bridge/src/server.js';
import { runHeadlessBenchmark } from '../../apps/agent-bridge/src/bench.js';
import { createNodeWorkerSandbox } from '../../apps/agent-bridge/src/node-sandbox.js';

function createCtx(seed = 5501): PluginContext {
  const engine = createGameEngine({ catalog: createClassicCatalog(), seed });
  return {
    getViewModel: () => engine.getViewModel(),
    dispatch: (cmd) => engine.dispatch(cmd),
    subscribe: (listener) => engine.subscribe(listener),
  };
}

describe('M55: Compact 9-Tool Semantic Aggregation + 3-Tier toolProfile (compact / granular / codeact)', () => {
  it('routes all 9 compact tools cleanly to underlying commands and returns clear errors on invalid action/scope/station', () => {
    const ctx = createCtx(5501);

    // 1. query
    const qState = invokeAgentTool(ctx, 'query', { scope: 'state' });
    expect(qState.ok).toBe(true);
    const qPlaces = invokeAgentTool(ctx, 'query', { scope: 'places' });
    expect(qPlaces.ok).toBe(true);
    expect(Array.isArray(qPlaces.data?.places)).toBe(true);
    const qRecipes = invokeAgentTool(ctx, 'query', { scope: 'recipes', station: 'make', craftableOnly: false });
    expect(qRecipes.ok).toBe(true);
    const qBad = invokeAgentTool(ctx, 'query', { scope: 'unknown_scope' });
    expect(qBad.ok).toBe(false);
    expect(qBad.errorCode).toBe('INVALID_TOOL_ACTION');
    expect(qBad.errorReason).toContain('scope');

    // 2. camp_facility
    const hourBefore = ctx.getViewModel().clock.hour;
    const sleepRes = invokeAgentTool(ctx, 'camp_facility', { action: 'sleep', hours: 2 });
    expect(sleepRes.ok).toBe(true);
    expect(ctx.getViewModel().clock.hour).not.toBe(hourBefore);
    const badCamp = invokeAgentTool(ctx, 'camp_facility', { action: 'fly_to_moon' });
    expect(badCamp.ok).toBe(false);
    expect(badCamp.errorCode).toBe('INVALID_TOOL_ACTION');

    // 3. explore (travel + return_home + invalid)
    const places = (qPlaces.data?.places as Array<{ placeId: string }>) ?? [];
    const firstUnlocked = places[0];
    expect(firstUnlocked).toBeDefined();
    const travelRes = invokeAgentTool(ctx, 'explore', { action: 'travel', placeId: firstUnlocked!.placeId });
    expect(travelRes.ok).toBe(true);
    const retRes = invokeAgentTool(ctx, 'explore', { action: 'return_home' });
    expect(retRes.ok).toBe(true);
    const badExplore = invokeAgentTool(ctx, 'explore', { action: 'teleport' });
    expect(badExplore.ok).toBe(false);
    expect(badExplore.errorCode).toBe('INVALID_TOOL_ACTION');

    // 4. craft_or_cook (routed cleanly; invalid station rejected)
    const badCraft = invokeAgentTool(ctx, 'craft_or_cook', { station: 'forge', recipeId: 'wood' });
    expect(badCraft.ok).toBe(false);
    expect(badCraft.errorCode).toBe('INVALID_TOOL_ACTION');
    const makeRes = invokeAgentTool(ctx, 'craft_or_cook', { station: 'make', recipeId: 'nonexistent_item' });
    expect(makeRes.ok).toBe(false);
    expect(makeRes.errorCode).not.toBe('INVALID_TOOL_ACTION');

    // 5. inventory (sort + invalid)
    const sortRes = invokeAgentTool(ctx, 'inventory', { action: 'sort', target: 'bag' });
    expect(sortRes.ok).toBe(true);
    const badInv = invokeAgentTool(ctx, 'inventory', { action: 'duplicate' });
    expect(badInv.ok).toBe(false);
    expect(badInv.errorCode).toBe('INVALID_TOOL_ACTION');

    // 6. social_event (invalid action rejected; valid action routed)
    const badSocial = invokeAgentTool(ctx, 'social_event', { action: 'bribe' });
    expect(badSocial.ok).toBe(false);
    expect(badSocial.errorCode).toBe('INVALID_TOOL_ACTION');
    const eventRes = invokeAgentTool(ctx, 'social_event', { action: 'resolve_event', eventId: 'none', choiceIndex: 0 });
    expect(eventRes.ok).toBe(false);
    expect(eventRes.errorCode).not.toBe('INVALID_TOOL_ACTION');

    // 7. progression (invalid action rejected; valid action routed)
    const badProg = invokeAgentTool(ctx, 'progression', { action: 'cheat_xp' });
    expect(badProg.ok).toBe(false);
    expect(badProg.errorCode).toBe('INVALID_TOOL_ACTION');
    const sciRes = invokeAgentTool(ctx, 'progression', { action: 'research_science', scienceId: 'unknown_sci' });
    expect(sciRes.ok).toBe(false);
    expect(sciRes.errorCode).not.toBe('INVALID_TOOL_ACTION');

    // 8. combat (invalid action rejected; valid action routed)
    const badCombat = invokeAgentTool(ctx, 'combat', { action: 'nuke' });
    expect(badCombat.ok).toBe(false);
    expect(badCombat.errorCode).toBe('INVALID_TOOL_ACTION');
    const atkRes = invokeAgentTool(ctx, 'combat', { action: 'attack' });
    expect(atkRes.ok).toBe(false);
    expect(atkRes.errorCode).toBe('NOT_IN_COMBAT');

    // 9. dungeon (invalid action rejected; valid action routed)
    const badDungeon = invokeAgentTool(ctx, 'dungeon', { action: 'skip_floor' });
    expect(badDungeon.ok).toBe(false);
    expect(badDungeon.errorCode).toBe('INVALID_TOOL_ACTION');
    const dungRes = invokeAgentTool(ctx, 'dungeon', { action: 'leave' });
    expect(dungRes.errorCode).not.toBe('INVALID_TOOL_ACTION');
  });

  it('compresses compact schema by >65% compared to granular and exposes exact tool counts per profile', () => {
    expect(COMPACT_TOOL_SPECS.length).toBe(9);

    const compactStats = estimateToolProfileStats({ toolProfile: 'compact' });
    const granularStats = estimateToolProfileStats({ toolProfile: 'granular' });
    const codeactStats = estimateToolProfileStats({ toolProfile: 'codeact' });
    const codeactWithSkills = estimateToolProfileStats({ toolProfile: 'codeact', enableSkills: true });

    expect(compactStats.toolCount).toBe(10); // 9 compact + update_notes
    expect(granularStats.toolCount).toBe(listAgentTools().length);
    expect(codeactStats.toolCount).toBe(2); // run_script + update_notes
    expect(codeactWithSkills.toolCount).toBe(6); // run_script + update_notes + 4 skill tools

    const reductionRatio = 1 - compactStats.schemaChars / granularStats.schemaChars;
    expect(reductionRatio).toBeGreaterThan(0.65);
    expect(codeactStats.schemaChars).toBeLessThan(compactStats.schemaChars);
  });

  it('auto-enables run_script and injects game SDK cheatsheet in codeact profile without exposing 48 game tools', async () => {
    const ctx = createCtx(5502);
    let capturedToolNames: string[] = [];
    let capturedSystemPrompt = '';

    const mockFetch: FetchLike = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        tools: Array<{ function: { name: string } }>;
        messages: Array<{ role: string; content: string }>;
      };
      capturedToolNames = body.tools.map((t) => t.function.name);
      capturedSystemPrompt = body.messages.find((m) => m.role === 'system')?.content ?? '';
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            usage: { prompt_tokens: 90, completion_tokens: 30, total_tokens: 120 },
            choices: [
              {
                message: {
                  content: '用 CodeAct 脚本睡 1 小时并返回最新时段',
                  tool_calls: [
                    {
                      function: {
                        name: 'run_script',
                        arguments: JSON.stringify({
                          code: 'const r = await game.call("camp_facility", { action: "sleep", hours: 1 }); return { ok: r.ok, hour: r.hotObservation.time.hour };',
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          };
        },
        async text() {
          return '';
        },
      };
    };

    const runner = createLlmAgentRunner({
      ctx,
      config: {
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'mock-codeact',
        goal: 'CodeAct 模式验证',
        toolProfile: 'codeact',
        enableScripts: false, // should be auto-enabled by codeact!
        enableSkills: false,
        stepIntervalMs: 0,
      },
      sandbox: createNodeWorkerSandbox(),
      guardrails: { ...DEFAULT_SAFETY_GUARDRAILS, pauseOnEvent: false },
      fetchFn: mockFetch,
    });

    const step = await runner.stepOnce();
    expect(step.status).toBe('acted');
    expect(step.toolName).toBe('run_script');
    expect(step.toolResult?.ok).toBe(true);

    // Only meta-tools exposed in codeact
    expect(capturedToolNames).toEqual(['run_script', 'update_notes']);
    expect(capturedSystemPrompt).toContain(CODEACT_GAME_SDK_CHEATSHEET);

    const summary = runner.summarizeTrajectory();
    expect(summary.toolProfile).toBe('codeact');
    expect(summary.toolCount).toBe(2);
  });

  it('runs headless CLI benchmark across all 3 toolProfiles and records toolProfile/toolCount in JSONL metadata', async () => {
    const runWithProfile = async (toolProfile: 'compact' | 'granular' | 'codeact') => {
      let seenToolCount = 0;
      const mockFetch: FetchLike = async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { tools: unknown[] };
        seenToolCount = body.tools.length;
        const call =
          toolProfile === 'compact'
            ? { name: 'camp_facility', arguments: '{"action":"sleep","hours":1}' }
            : toolProfile === 'granular'
              ? { name: 'sleep', arguments: '{"hours":1}' }
              : { name: 'run_script', arguments: JSON.stringify({ code: 'await game.call("sleep", { hours: 1 }); return "done";' }) };
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              usage: { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 },
              choices: [{ message: { content: `profile=${toolProfile}`, tool_calls: [{ function: call }] } }],
            };
          },
          async text() {
            return '';
          },
        };
      };

      const res = await runHeadlessBenchmark({
        seed: 'm55-profile-bench',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'mock-bench',
        maxSteps: 1,
        toolProfile,
        fetchFn: mockFetch,
      });
      return { res, seenToolCount };
    };

    const compact = await runWithProfile('compact');
    const granular = await runWithProfile('granular');
    const codeact = await runWithProfile('codeact');

    expect(compact.seenToolCount).toBe(10);
    expect(compact.res.summary.toolProfile).toBe('compact');
    expect(compact.res.summary.toolCount).toBe(10);

    expect(granular.seenToolCount).toBe(listAgentTools().length);
    expect(granular.res.summary.toolProfile).toBe('granular');
    expect(granular.res.summary.toolCount).toBe(listAgentTools().length);

    expect(codeact.seenToolCount).toBe(2);
    expect(codeact.res.summary.toolProfile).toBe('codeact');
    expect(codeact.res.summary.toolCount).toBe(2);

    // Check JSONL run_metadata line
    const compactMeta = JSON.parse(compact.res.jsonl.trim().split('\n')[1]!) as {
      type: string;
      toolProfile: string;
      toolCount: number;
    };
    expect(compactMeta.type).toBe('run_metadata');
    expect(compactMeta.toolProfile).toBe('compact');
    expect(compactMeta.toolCount).toBe(10);
  });

  it('exposes compact (default) vs granular tool list in MCP Bridge server', async () => {
    const compactBridge = createAgentBridgeServer({ host: '127.0.0.1', port: 0 });
    const granularBridge = createAgentBridgeServer({ host: '127.0.0.1', port: 0, toolProfile: 'granular' });

    const compactRes = await compactBridge.handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const granularRes = await granularBridge.handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' });

    const compactTools = ((compactRes?.result as { tools?: Array<{ name: string }> })?.tools ?? []).map((t) => t.name);
    const granularTools = ((granularRes?.result as { tools?: Array<{ name: string }> })?.tools ?? []).map((t) => t.name);

    expect(compactTools.length).toBe(listToolsForProfile({ toolProfile: 'compact' }).length);
    expect(compactTools).toContain('camp_facility');
    expect(compactTools).toContain('explore');
    expect(compactTools).not.toContain('sleep');

    expect(granularTools.length).toBe(listAgentTools().length);
    expect(granularTools).toContain('sleep');
  });
});
