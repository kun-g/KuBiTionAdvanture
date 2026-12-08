import { describe, expect, it } from 'vitest';
import { createGameEngine, type PluginContext } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  buildScenarioWorldState,
  createLlmAgentRunner,
  DEFAULT_SAFETY_GUARDRAILS,
  parseTrajectoryJsonl,
  sanitizeModelThought,
  type FetchLike,
  type OpenAiChatMessage,
} from '@kubition/plugin-agent-autopilot';
import { runHeadlessBenchmark } from '../../apps/agent-bridge/src/bench.js';
import { createAgentGymServer } from '../../apps/agent-bridge/src/gym-server.js';
import { createNodeWorkerSandbox } from '../../apps/agent-bridge/src/node-sandbox.js';

describe('M58: Direct LLM Protocol Fixes (Cold Query Data Return, Native tool_calls History & Chinese recentLogs)', () => {
  it('P0 + P1: returns full toolResult.data (storage, recipes, places, script output) in native role:tool messages, records toolResultData in JSONL, and eliminates "| 动作：" text pollution', async () => {
    const catalog = createClassicCatalog();
    // Use s4_camp_economy so bigBox is owned & populated with materials, workbench is built, etc.
    const initState = buildScenarioWorldState('s4_camp_economy', catalog);
    const engine = createGameEngine({ catalog, initialState: initState });
    const ctx: PluginContext = {
      getViewModel: () => engine.getViewModel(),
      getState: () => engine.getState(),
      loadState: (s) => engine.loadState(s),
      getCatalog: () => engine.getCatalog(),
      dispatch: (cmd) => engine.dispatch(cmd),
      subscribe: (l) => engine.subscribe(l),
    };

    const capturedMessagesPerTurn: OpenAiChatMessage[][] = [];
    let turn = 0;

    const mockFetch: FetchLike = async (_url, init) => {
      turn += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages: OpenAiChatMessage[];
      };
      capturedMessagesPerTurn.push(body.messages);

      if (turn === 1) {
        // Model outputs nested "思考：思考：" prefix and queries storage
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
              choices: [
                {
                  message: {
                    content: '思考：思考：先检查大箱子仓库里的存货清单 | 动作：inspect_storage({})',
                    tool_calls: [
                      {
                        id: 'call_storage_1',
                        function: { name: 'query', arguments: JSON.stringify({ scope: 'storage' }) },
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
        // Query make recipes
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              usage: { prompt_tokens: 120, completion_tokens: 20, total_tokens: 140 },
              choices: [
                {
                  message: {
                    content: '查看制造台当前可做的配方',
                    tool_calls: [
                      {
                        id: 'call_recipes_2',
                        function: { name: 'query', arguments: JSON.stringify({ scope: 'recipes', station: 'make' }) },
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

      if (turn === 3) {
        // Execute sandbox script returning computed value & logs
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              usage: { prompt_tokens: 140, completion_tokens: 30, total_tokens: 170 },
              choices: [
                {
                  message: {
                    content: '用脚本查询解锁地点并汇总返回',
                    tool_calls: [
                      {
                        id: 'call_script_3',
                        function: {
                          name: 'run_script',
                          arguments: JSON.stringify({
                            code: 'log("checking places"); const p = await game.query("list_places", {}); return { unlockedCount: p.data.places.length, firstPlace: p.data.places[0]?.placeId };',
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
      }

      if (turn === 4) {
        // Simulate a NO_TOOL_CALL turn to verify recovery guidance on turn 5
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              usage: { prompt_tokens: 150, completion_tokens: 15, total_tokens: 165 },
              choices: [
                {
                  message: {
                    content: '思考：我走神忘了发 tool_calls',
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

      // Turn 5: sleep 1h after receiving recovery prompt
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            usage: { prompt_tokens: 160, completion_tokens: 20, total_tokens: 180 },
            choices: [
              {
                message: {
                  content: '收到提醒，通过 tool_calls 正常休息 1 小时',
                  tool_calls: [
                    {
                      id: 'call_sleep_5',
                      function: { name: 'camp_facility', arguments: JSON.stringify({ action: 'sleep', hours: 1 }) },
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

    expect(sanitizeModelThought('思考：思考：先查看仓库 | 动作：list_places({})')).toBe('先查看仓库');

    const runner = createLlmAgentRunner({
      ctx,
      config: {
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'mock-m58',
        goal: '验证冷查询数据回传与原生 tool_calls 消息历史',
        stepIntervalMs: 0,
        enableScripts: true,
      },
      sandbox: createNodeWorkerSandbox(),
      guardrails: { ...DEFAULT_SAFETY_GUARDRAILS, pauseOnEvent: false },
      fetchFn: mockFetch,
    });

    for (let i = 0; i < 5; i++) {
      await runner.stepOnce();
    }

    // Check Turn 4 request messages (contains history of Turn 1 storage, Turn 2 recipes, Turn 3 script)
    const turn4Msgs = capturedMessagesPerTurn[3]!;
    const serializedAllTurn4 = JSON.stringify(turn4Msgs);
    expect(serializedAllTurn4).not.toContain('| 动作：');
    expect(serializedAllTurn4).not.toContain('思考：思考：');

    // Verify native assistant(tool_calls) + role:'tool' pairs
    const assistantWithCalls = turn4Msgs.filter((m) => m.role === 'assistant' && Array.isArray(m.tool_calls));
    const toolRoleMsgs = turn4Msgs.filter((m) => m.role === 'tool');
    expect(assistantWithCalls.length).toBe(3);
    expect(toolRoleMsgs.length).toBe(3);

    expect(assistantWithCalls[0]?.content).toBe('先检查大箱子仓库里的存货清单');
    expect(assistantWithCalls[0]?.tool_calls?.[0]?.id).toBe('call_storage_1');
    expect(toolRoleMsgs[0]?.tool_call_id).toBe('call_storage_1');

    // P0 Check 1: Storage tool response contains actual bigBox items array!
    const storagePayload = JSON.parse(toolRoleMsgs[0]!.content ?? '{}') as {
      ok: boolean;
      data?: { owned: boolean; items: Array<{ id: string; count: number }> };
    };
    expect(storagePayload.ok).toBe(true);
    expect(storagePayload.data?.owned).toBe(true);
    expect((storagePayload.data?.items.length ?? 0)).toBeGreaterThan(0);

    // P0 Check 2: Recipes tool response contains actual make recipes list!
    const recipesPayload = JSON.parse(toolRoleMsgs[1]!.content ?? '{}') as {
      ok: boolean;
      data?: { recipes?: { make?: Array<{ id: string; name: string }> } };
    };
    expect(recipesPayload.ok).toBe(true);
    expect((recipesPayload.data?.recipes?.make?.length ?? 0)).toBeGreaterThan(0);

    // P0 Check 3: run_script tool response contains actual script return value & logs!
    const scriptPayload = JSON.parse(toolRoleMsgs[2]!.content ?? '{}') as {
      ok: boolean;
      data?: { value?: { unlockedCount: number; firstPlace: string }; logs?: string[] };
    };
    expect(scriptPayload.ok).toBe(true);
    expect((scriptPayload.data?.value?.unlockedCount ?? 0)).toBeGreaterThan(0);
    expect(scriptPayload.data?.logs).toContain('checking places');

    // P1 Check: Turn 5 messages contain explicit NO_TOOL_CALL correction & base-100 vital scale note
    const turn5Msgs = capturedMessagesPerTurn[4]!;
    expect(turn5Msgs.some((m) => m.role === 'user' && (m.content ?? '').includes('上一步未发出合法的 tool_calls'))).toBe(true);
    const lastUserMsg = turn5Msgs[turn5Msgs.length - 1]!;
    expect(lastUserMsg.role).toBe('user');
    expect(lastUserMsg.content).toContain('原版基础体征刻度为 100');

    // Trajectory & JSONL also preserve toolResultData for replay inspection
    const bundle = parseTrajectoryJsonl(runner.exportTrajectoryJsonl());
    expect(bundle.entries[0]?.toolResultData).toBeDefined();
    expect(Array.isArray((bundle.entries[0]?.toolResultData as { items?: unknown[] })?.items)).toBe(true);
    expect(bundle.entries[2]?.toolResultData).toBeDefined();
  });

  it('P2: formats hotObservation.recentLogs as informative Chinese details (zero bare ALL_CAPS event codes) across Direct LLM, CLI bench, and Gym HTTP', async () => {
    const bareEventCodeRegex = /^[A-Z][A-Z0-9_]+$/;

    // 1. CLI Headless Benchmark: travel to forest -> collect tree -> sleep/eat
    const benchRun = await runHeadlessBenchmark({
      seed: 58002,
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'mock-logs',
      maxSteps: 3,
      fetchFn: (() => {
        let step = 0;
        return async () => {
          step += 1;
          const call =
            step === 1
              ? { name: 'explore', arguments: '{"action":"travel","placeId":"forest"}' }
              : step === 2
                ? { name: 'explore', arguments: '{"action":"collect","placeId":"forest","resourceId":"tree","times":1}' }
                : { name: 'inventory', arguments: '{"action":"use","itemId":"bread"}' };
          return {
            ok: true,
            status: 200,
            async json() {
              return {
                usage: { prompt_tokens: 60, completion_tokens: 15, total_tokens: 75 },
                choices: [{ message: { content: '测试中文日志', tool_calls: [{ function: call }] } }],
              };
            },
            async text() {
              return '';
            },
          };
        };
      })(),
    });

    const step2Logs = benchRun.trajectory[1]?.hotObservation.recentLogs ?? [];
    const step3Logs = benchRun.trajectory[2]?.hotObservation.recentLogs ?? [];
    expect(step2Logs.length).toBeGreaterThan(0);
    expect(step2Logs.some((l) => l.includes('获得') && l.includes('木头'))).toBe(true);
    expect(step3Logs.some((l) => l.includes('面包'))).toBe(true);
    for (const line of [...step2Logs, ...step3Logs]) {
      expect(bareEventCodeRegex.test(line)).toBe(false);
    }

    // 2. Standalone Direct LLM Runner (even when caller omits getRecentLogs!)
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 58003 });
    const ctx: PluginContext = {
      getViewModel: () => engine.getViewModel(),
      dispatch: (cmd) => engine.dispatch(cmd),
      subscribe: (l) => engine.subscribe(l),
    };
    const standaloneRunner = createLlmAgentRunner({
      ctx,
      config: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'mock', goal: 'logs', stepIntervalMs: 0 },
      guardrails: { ...DEFAULT_SAFETY_GUARDRAILS, pauseOnEvent: false },
      fetchFn: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [
              {
                message: {
                  content: '睡 2 小时看日志',
                  tool_calls: [{ function: { name: 'camp_facility', arguments: '{"action":"sleep","hours":2}' } }],
                },
              },
            ],
          };
        },
        async text() {
          return '';
        },
      }),
    });
    const sleepStep = await standaloneRunner.stepOnce();
    const sleepLogs = sleepStep.entry?.hotObservation.recentLogs ?? [];
    expect(sleepLogs.length).toBeGreaterThan(0);
    expect(sleepLogs.some((l) => l.includes('睡了'))).toBe(true);
    expect(sleepLogs.every((l) => !bareEventCodeRegex.test(l))).toBe(true);

    // 3. Headless Gym HTTP Server
    const gym = createAgentGymServer({ host: '127.0.0.1', port: 0 });
    const info = await gym.start();
    try {
      const resetRes = await fetch(`${info.baseUrl}/env/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'm58-gym', seed: 58004 }),
      });
      expect(resetRes.status).toBe(200);

      const stepRes = await fetch(`${info.baseUrl}/env/step`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: 'm58-gym',
          tool: 'camp_facility',
          args: { action: 'sleep', hours: 2 },
        }),
      });
      const stepJson = (await stepRes.json()) as { observation: { recentLogs: string[] } };
      expect(stepJson.observation.recentLogs.some((l) => l.includes('睡了'))).toBe(true);
      expect(stepJson.observation.recentLogs.every((l) => !bareEventCodeRegex.test(l))).toBe(true);
    } finally {
      await gym.stop();
    }
  });
});
