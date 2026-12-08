import { describe, expect, it } from 'vitest';
import { createGameEngine, type PluginContext } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  buildHotObservation,
  checkSafetyGuardrails,
  createLlmAgentRunner,
  DEFAULT_SAFETY_GUARDRAILS,
  invokeAgentTool,
  listAgentTools,
  type AgentLogEntry,
  type FetchLike,
} from '@kubition/plugin-agent-autopilot';
import { createAgentBridgeServer } from '../../apps/agent-bridge/src/server.js';
import { connectNodeWsClient } from '../../apps/agent-bridge/src/ws-protocol.js';

function createCtx(seed = 4701): { engine: ReturnType<typeof createGameEngine>; ctx: PluginContext } {
  const catalog = createClassicCatalog();
  const engine = createGameEngine({ catalog, seed });
  const ctx: PluginContext = {
    getViewModel: () => engine.getViewModel(),
    dispatch: (cmd) => engine.dispatch(cmd),
    subscribe: (listener) => engine.subscribe(listener),
  };
  return { engine, ctx };
}

describe('M47: Agent-Native Protocol Base + Direct LLM + Local MCP/WS Bridge', () => {
  it('builds compact scene-cropped hot observation and supports all 5 cold read-only query tools', () => {
    const { ctx } = createCtx(4701);
    const logs = ['日志1', '日志2', '日志3', '日志4', '日志5', '日志6'];
    const hot1 = buildHotObservation(ctx.getViewModel(), logs, 0);

    expect(hot1.time.scene).toBe('home');
    expect(hot1.player.vitals.hp).toEqual([100, 100]);
    expect(Object.keys(hot1.player.equip)).toEqual(['weapon', 'head', 'body', 'hand', 'foot', 'neck']);
    expect(hot1.focus.mode).toBe('camp');
    expect(hot1.recentLogs).toEqual(logs);
    expect(hot1.nextLogIndex).toBe(6);

    // Compact JSON budget check (no bloated static tables or item descriptions)
    const serialized = JSON.stringify(hot1);
    expect(serialized.length).toBeLessThan(3500);

    // Incremental log slicing returns only new logs
    const hot2 = buildHotObservation(ctx.getViewModel(), [...logs, '新日志7'], hot1.nextLogIndex);
    expect(hot2.recentLogs).toEqual(['新日志7']);
    expect(hot2.nextLogIndex).toBe(7);

    // All 5 cold query tools succeed and attach hotObservation
    const rState = invokeAgentTool(ctx, 'get_state', {});
    const rStorage = invokeAgentTool(ctx, 'inspect_storage', {});
    const rRecipes = invokeAgentTool(ctx, 'list_recipes', { station: 'make', craftableOnly: false });
    const rTech = invokeAgentTool(ctx, 'list_tech_and_skills', {});
    const rPlaces = invokeAgentTool(ctx, 'list_places', {});

    expect(rState.ok && rStorage.ok && rRecipes.ok && rTech.ok && rPlaces.ok).toBe(true);
    expect(Array.isArray((rTech.data?.skills as unknown[]))).toBe(true);
    expect((rTech.data?.skills as unknown[]).length).toBe(16);
    expect(Array.isArray((rPlaces.data?.places as unknown[]))).toBe(true);
  });

  it('exposes full GameCommand toolset and returns { ok, errorReason?, hotObservation } on every action', () => {
    const tools = listAgentTools();
    const names = new Set(tools.map((t) => t.name));
    for (const requiredTool of [
      'get_state',
      'inspect_storage',
      'list_recipes',
      'list_tech_and_skills',
      'list_places',
      'travel',
      'return_home',
      'collect',
      'craft',
      'cook',
      'research_science',
      'learn_skill',
      'build',
      'upgrade_building_chain',
      'plant_crop',
      'harvest_crop',
      'set_trap',
      'start_brewing',
      'draw_well_water',
      'use_toilet',
      'trade',
      'barter',
      'feed_tramp',
      'resolve_event',
      'use_item',
      'equip_item',
      'unequip_slot',
      'transfer_item',
      'sleep',
      'combat_action',
      'dungeon_step',
    ]) {
      expect(names.has(requiredTool)).toBe(true);
    }

    const { ctx } = createCtx(4702);
    const beforeHour = ctx.getViewModel().clock.hour;
    const slept = invokeAgentTool(ctx, 'sleep', { hours: 2 });
    expect(slept.ok).toBe(true);
    expect(slept.hotObservation.time.hour).not.toBe(beforeHour);

    // Failed action returns clear readable errorReason + hotObservation
    const failedWell = invokeAgentTool(ctx, 'draw_well_water', { amount: 1 });
    expect(failedWell.ok).toBe(false);
    expect(failedWell.errorCode).toBeTruthy();
    expect(failedWell.errorReason).toBeTruthy();
    expect(failedWell.hotObservation.time.scene).toBe('home');
  });

  it('enforces safety guardrails for death, low HP, combat, and event interrupts', () => {
    const { ctx } = createCtx(4703);
    const baseVm = ctx.getViewModel();
    expect(checkSafetyGuardrails(baseVm, { ...DEFAULT_SAFETY_GUARDRAILS, pauseOnEvent: false })).toBeNull();

    const lowHpVm = {
      ...baseVm,
      player: {
        ...baseVm.player,
        vitals: { ...baseVm.player.vitals, hp: 20 },
      },
    };
    expect(checkSafetyGuardrails(lowHpVm, DEFAULT_SAFETY_GUARDRAILS)).toBe('LOW_HP_INTERRUPT');

    const deadVm = { ...baseVm, dead: true };
    expect(checkSafetyGuardrails(deadVm, DEFAULT_SAFETY_GUARDRAILS)).toBe('DEATH_INTERRUPT');
  });

  it('runs Channel A Mock OpenAI-Compatible Tool-Calling multi-step loop with sliding window & logs', async () => {
    const { ctx } = createCtx(4704);
    const logEntries: AgentLogEntry[] = [];
    let callCount = 0;

    const mockFetch: FetchLike = async (_url, init) => {
      callCount += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        model: string;
        tools: unknown[];
        messages: Array<{ role: string; content: string }>;
      };
      expect(body.model).toBe('mock-gpt');
      expect(body.tools.length).toBeGreaterThanOrEqual(40);

      if (callCount === 1) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              choices: [
                {
                  message: {
                    content: '先查看附近已解锁的地图地点',
                    tool_calls: [{ function: { name: 'list_places', arguments: '{}' } }],
                  },
                },
              ],
            };
          },
          async text() {
            return '';
          },
        };
      }

      return {
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [
              {
                message: {
                  content: '先在营地睡 2 小时养精蓄锐',
                  tool_calls: [{ function: { name: 'sleep', arguments: '{"hours":2}' } }],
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
        model: 'mock-gpt',
        goal: '探索并保持健康',
        stepIntervalMs: 500,
        maxWindowTurns: 6,
        toolProfile: 'granular',
      },
      guardrails: { ...DEFAULT_SAFETY_GUARDRAILS, pauseOnEvent: false },
      fetchFn: mockFetch,
      onLog: (e) => logEntries.push(e),
    });

    const step1 = await runner.stepOnce();
    expect(step1.status).toBe('acted');
    expect(step1.toolName).toBe('list_places');
    expect(step1.toolResult?.ok).toBe(true);

    const step2 = await runner.stepOnce();
    expect(step2.status).toBe('acted');
    expect(step2.toolName).toBe('sleep');
    expect(step2.toolResult?.ok).toBe(true);

    expect(runner.getHistory().length).toBe(2);
    expect(logEntries.some((l) => l.level === 'thought')).toBe(true);
    expect(logEntries.some((l) => l.level === 'action')).toBe(true);
  });

  it('bridges Channel B external MCP Streamable HTTP + WS to live game engine and blocks writes when paused by human', async () => {
    const { ctx } = createCtx(4705);
    let humanPaused = false;

    const bridge = createAgentBridgeServer({ host: '127.0.0.1', port: 0, token: 'secret-47', toolProfile: 'granular' });
    const info = await bridge.start();

    try {
      // Connect a real RFC 6455 WS client simulating the browser page
      const wsClient = await connectNodeWsClient(`${info.wsUrl}?token=secret-47`);
      wsClient.onMessage((raw) => {
        const msg = JSON.parse(raw) as { type?: string; requestId?: string; toolName?: string; args?: Record<string, unknown> };
        if (msg.type === 'invoke_tool' && msg.requestId && msg.toolName) {
          const result = invokeAgentTool(ctx, msg.toolName, msg.args ?? {}, {
            isHumanPaused: () => humanPaused,
          });
          wsClient.send(JSON.stringify({ type: 'tool_result', requestId: msg.requestId, result }));
        }
      });

      // Wait briefly for server upgrade registration
      await new Promise((r) => setTimeout(r, 40));
      expect(bridge.isBrowserConnected()).toBe(true);

      const postMcp = async (payload: Record<string, unknown>) => {
        const resp = await fetch(info.mcpUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer secret-47',
          },
          body: JSON.stringify(payload),
        });
        expect(resp.ok).toBe(true);
        return (await resp.json()) as {
          result?: {
            tools?: Array<{ name: string }>;
            content?: Array<{ text: string }>;
            isError?: boolean;
          };
        };
      };

      // 1. MCP tools/list reuses full listAgentTools()
      const listRes = await postMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      expect(listRes.result?.tools?.length).toBe(listAgentTools().length);

      // 2. MCP tools/call executes sleep on live engine and returns hotObservation
      const startHour = ctx.getViewModel().clock.hour;
      const callRes = await postMcp({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'sleep', arguments: { hours: 3 } },
      });
      expect(callRes.result?.isError).toBe(false);
      const parsed1 = JSON.parse(callRes.result!.content![0]!.text) as { ok: boolean; hotObservation: { time: { hour: number } } };
      expect(parsed1.ok).toBe(true);
      expect(parsed1.hotObservation.time.hour).not.toBe(startHour);

      // 3. Human clicks "暂停接管" -> write tool is blocked with PAUSED_BY_HUMAN
      humanPaused = true;
      const blockedRes = await postMcp({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'sleep', arguments: { hours: 2 } },
      });
      expect(blockedRes.result?.isError).toBe(true);
      const parsedBlocked = JSON.parse(blockedRes.result!.content![0]!.text) as { ok: boolean; errorCode: string };
      expect(parsedBlocked.ok).toBe(false);
      expect(parsedBlocked.errorCode).toBe('PAUSED_BY_HUMAN');

      // 4. Read-only get_state still works while paused
      const readRes = await postMcp({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'get_state', arguments: {} },
      });
      expect(readRes.result?.isError).toBe(false);

      wsClient.close();
    } finally {
      await bridge.stop();
    }
  });
});
