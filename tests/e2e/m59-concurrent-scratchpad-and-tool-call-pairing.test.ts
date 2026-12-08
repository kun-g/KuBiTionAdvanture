import { describe, expect, it } from 'vitest';
import { createGameEngine, type PluginContext } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  createLlmAgentRunner,
  DEFAULT_SAFETY_GUARDRAILS,
  EMPTY_SCRATCHPAD_PLACEHOLDER,
  type FetchLike,
  type OpenAiChatMessage,
} from '@kubition/plugin-agent-autopilot';

function makeEngineCtx(seed: number) {
  const catalog = createClassicCatalog();
  const engine = createGameEngine({ catalog, seed });
  const ctx: PluginContext = {
    getViewModel: () => engine.getViewModel(),
    getState: () => engine.getState(),
    loadState: (s) => engine.loadState(s),
    getCatalog: () => engine.getCatalog(),
    dispatch: (cmd) => engine.dispatch(cmd),
    subscribe: (l) => engine.subscribe(l),
  };
  return { engine, ctx };
}

/** Verifies strict OpenAI invariant: every assistant.tool_calls[i].id has an immediately following 1:1 role:'tool' message. */
function assertStrictOpenAiToolCallPairing(messages: readonly OpenAiChatMessage[]): void {
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0) {
      for (let k = 0; k < m.tool_calls.length; k++) {
        const expectedId = m.tool_calls[k]!.id;
        const pairedMsg = messages[i + 1 + k];
        expect(pairedMsg, `Missing role:'tool' message for tool_call_id=${expectedId}`).toBeDefined();
        expect(pairedMsg!.role).toBe('tool');
        expect(pairedMsg!.tool_call_id).toBe(expectedId);
      }
    }
  }
}

describe('M59: Concurrent Scratchpad Calls, Strict 1:1 tool_calls Pairing & Explicit Empty Notes Placeholder', () => {
  it('1 & 3: renders explicit empty-notes placeholder on Turn 1, executes [update_notes, explore] AND [explore, update_notes] concurrently in one turn, and pairs every tool_call_id 1:1', async () => {
    const { engine, ctx } = makeEngineCtx(59001);
    const capturedTurns: OpenAiChatMessage[][] = [];
    let turn = 0;

    const mockFetch: FetchLike = async (_url, init) => {
      turn += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as { messages: OpenAiChatMessage[] };
      capturedTurns.push(body.messages);

      if (turn === 1) {
        // Order A: [update_notes, explore(travel -> forest)]
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              usage: { prompt_tokens: 100, completion_tokens: 25, total_tokens: 125 },
              choices: [
                {
                  message: {
                    content: '记录首日采集计划并立刻出发去森林',
                    tool_calls: [
                      {
                        id: 'call_t1_notes',
                        function: {
                          name: 'update_notes',
                          arguments: JSON.stringify({ notes: '阶段1：森林砍树攒木头' }),
                        },
                      },
                      {
                        id: 'call_t1_travel',
                        function: {
                          name: 'explore',
                          arguments: JSON.stringify({ action: 'travel', placeId: 'forest' }),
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
      }

      if (turn === 2) {
        // Order B: [explore(return_home), update_notes]
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              usage: { prompt_tokens: 120, completion_tokens: 25, total_tokens: 145 },
              choices: [
                {
                  message: {
                    content: '返回营地并顺带更新笔记进入建造阶段',
                    tool_calls: [
                      {
                        id: 'call_t2_home',
                        function: {
                          name: 'explore',
                          arguments: JSON.stringify({ action: 'return_home' }),
                        },
                      },
                      {
                        id: 'call_t2_notes',
                        function: {
                          name: 'update_notes',
                          arguments: JSON.stringify({ notes: '阶段2：已回营准备建造设施' }),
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
      }

      return {
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [
              {
                message: {
                  content: '查询营地状态',
                  tool_calls: [{ id: 'call_t3_q', function: { name: 'query', arguments: '{"scope":"state"}' } }],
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
        model: 'mock-m59',
        goal: '并发笔记与移动验证',
        stepIntervalMs: 0,
      },
      guardrails: { ...DEFAULT_SAFETY_GUARDRAILS, pauseOnEvent: false },
      fetchFn: mockFetch,
    });

    // Step 1: [update_notes, explore(travel)]
    const r1 = await runner.stepOnce();
    expect(r1.status).toBe('acted');
    expect(runner.getNotes()).toBe('阶段1：森林砍树攒木头');
    expect(engine.getState().scene.current).toBe('place');
    expect(engine.getState().scene.placeId).toBe('forest');
    expect(r1.entry?.toolCalls?.length).toBe(2);

    // Verify Turn 1 had explicit empty scratchpad placeholder!
    const turn1Sys = capturedTurns[0]?.find((m) => m.role === 'system')?.content ?? '';
    expect(turn1Sys).toContain('[模型自管笔记 / Scratchpad]');
    expect(turn1Sys).toContain(EMPTY_SCRATCHPAD_PLACEHOLDER);
    expect(turn1Sys).not.toContain('Always call exactly one tool per turn');
    expect(turn1Sys).toContain('concurrently call `update_notes`');

    // Step 2: [explore(return_home), update_notes]
    const r2 = await runner.stepOnce();
    expect(r2.status).toBe('acted');
    expect(engine.getState().scene.current).toBe('home');
    expect(runner.getNotes()).toBe('阶段2：已回营准备建造设施');

    // Step 3: inspect Turn 3 request messages -> BOTH Turn 1 (2 calls) and Turn 2 (2 calls) must be strictly paired 1:1!
    await runner.stepOnce();
    const turn3Msgs = capturedTurns[2]!;
    assertStrictOpenAiToolCallPairing(turn3Msgs);

    const toolMsgs = turn3Msgs.filter((m) => m.role === 'tool');
    expect(toolMsgs.map((m) => m.tool_call_id)).toEqual([
      'call_t1_notes',
      'call_t1_travel',
      'call_t2_home',
      'call_t2_notes',
    ]);
    for (const tm of toolMsgs) {
      const parsed = JSON.parse(tm.content ?? '{}') as { ok: boolean };
      expect(parsed.ok).toBe(true);
    }

    const turn3Sys = turn3Msgs.find((m) => m.role === 'system')?.content ?? '';
    expect(turn3Sys).toContain('阶段2：已回营准备建造设施');
    expect(turn3Sys).not.toContain(EMPTY_SCRATCHPAD_PLACEHOLDER);
  });

  it('2: enforces at-most-1 state action per turn (ONE_STATE_ACTION_PER_TURN) and PAUSED_BY_GUARDRAIL on mid-turn interrupts while keeping strict 1:1 tool_call_id pairing', async () => {
    const { engine, ctx } = makeEngineCtx(59002);
    const capturedTurns: OpenAiChatMessage[][] = [];
    let turn = 0;

    const mockFetch: FetchLike = async (_url, init) => {
      turn += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as { messages: OpenAiChatMessage[] };
      capturedTurns.push(body.messages);

      if (turn === 1) {
        // Emit 2 state-mutating actions + 1 update_notes in a single turn:
        // sleep(2h) executes, sleep(4h) rejected with ONE_STATE_ACTION_PER_TURN, update_notes still succeeds!
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              choices: [
                {
                  message: {
                    content: '尝试连续发两个睡觉动作并记笔记',
                    tool_calls: [
                      {
                        id: 'call_dup_1',
                        function: { name: 'camp_facility', arguments: '{"action":"sleep","hours":2}' },
                      },
                      {
                        id: 'call_dup_2',
                        function: { name: 'camp_facility', arguments: '{"action":"sleep","hours":4}' },
                      },
                      {
                        id: 'call_dup_note',
                        function: { name: 'update_notes', arguments: '{"notes":"测试同轮双动作拦截"}' },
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
      }

      if (turn === 2) {
        // Trigger mid-turn guardrail: start combat (with pauseOnCombat=true) followed by a query call
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              choices: [
                {
                  message: {
                    content: '主动发起战斗并尝试顺带查地图',
                    tool_calls: [
                      {
                        id: 'call_guard_combat',
                        function: { name: 'combat', arguments: '{"action":"start","monsterId":"rabbit"}' },
                      },
                      {
                        id: 'call_guard_after',
                        function: { name: 'query', arguments: '{"scope":"places"}' },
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
      }

      return {
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [
              {
                message: {
                  content: '护栏放开后继续查状态',
                  tool_calls: [{ id: 'call_t3', function: { name: 'query', arguments: '{"scope":"state"}' } }],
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

    const hourStart = engine.getState().time.hour;
    const runner = createLlmAgentRunner({
      ctx,
      config: {
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'mock-m59-guard',
        goal: '双动作限制与护栏配对验证',
        stepIntervalMs: 0,
      },
      guardrails: { ...DEFAULT_SAFETY_GUARDRAILS, pauseOnCombat: true, pauseOnEvent: false },
      fetchFn: mockFetch,
    });

    // Turn 1: only the FIRST sleep (2h) advances clock; 2nd sleep (4h) is rejected with ONE_STATE_ACTION_PER_TURN
    await runner.stepOnce();
    expect(engine.getState().time.hour).toBe(hourStart + 2);
    expect(runner.getNotes()).toBe('测试同轮双动作拦截');

    // Turn 2: inspects Turn 2 request messages for Turn 1's 3 tool_call_ids, and triggers mid-turn COMBAT_INTERRUPT
    await runner.stepOnce();
    const turn2Msgs = capturedTurns[1]!;
    assertStrictOpenAiToolCallPairing(turn2Msgs);

    const dup2ToolMsg = turn2Msgs.find((m) => m.role === 'tool' && m.tool_call_id === 'call_dup_2');
    expect(dup2ToolMsg).toBeDefined();
    const dup2Payload = JSON.parse(dup2ToolMsg!.content ?? '{}') as { ok: boolean; errorCode?: string };
    expect(dup2Payload.ok).toBe(false);
    expect(dup2Payload.errorCode).toBe('ONE_STATE_ACTION_PER_TURN');

    // Relax pauseOnCombat so Turn 3 sends full history (including Turn 2's mid-turn guardrail pair) to fetchFn
    runner.updateGuardrails({ pauseOnCombat: false });
    await runner.stepOnce();
    const turn3Msgs = capturedTurns[2]!;
    assertStrictOpenAiToolCallPairing(turn3Msgs);

    const guardAfterMsg = turn3Msgs.find((m) => m.role === 'tool' && m.tool_call_id === 'call_guard_after');
    expect(guardAfterMsg).toBeDefined();
    const guardPayload = JSON.parse(guardAfterMsg!.content ?? '{}') as { ok: boolean; errorCode?: string };
    expect(guardPayload.ok).toBe(false);
    expect(guardPayload.errorCode).toBe('PAUSED_BY_GUARDRAIL');
  });
});
