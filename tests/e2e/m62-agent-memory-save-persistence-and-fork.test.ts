import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createGameEngine, type PluginContext } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  buildScenarioWorldState,
  clearPersistedAgentMemory,
  cloneWorldState,
  createLlmAgentRunner,
  DEFAULT_SAFETY_GUARDRAILS,
  EMPTY_SCRATCHPAD_PLACEHOLDER,
  parseTrajectoryJsonl,
  readPersistedAgentMemory,
  reconcileAgentMemoryWithWorld,
  STORAGE_KEY_AGENT_MEMORY,
  writePersistedAgentMemory,
  type KeyValueStoragePort,
  type OpenAiChatMessage,
} from '@kubition/plugin-agent-autopilot';
import { createNodeWorkerSandbox } from '../../apps/agent-bridge/src/node-sandbox.js';
import { AgentConsole } from '../../apps/web/src/AgentConsole.js';

function createMemoryKvStore(): KeyValueStoragePort & { readonly rawMap: Map<string, string> } {
  const rawMap = new Map<string, string>();
  return {
    rawMap,
    getItem: (k) => rawMap.get(k) ?? null,
    setItem: (k, v) => {
      rawMap.set(k, v);
    },
    removeItem: (k) => {
      rawMap.delete(k);
    },
  };
}

function makePluginCtx(engine: ReturnType<typeof createGameEngine>): PluginContext {
  return {
    getViewModel: () => engine.getViewModel(),
    getState: () => engine.getState(),
    loadState: (s) => engine.loadState(s),
    getCatalog: () => engine.getCatalog(),
    dispatch: (cmd) => engine.dispatch(cmd),
    subscribe: (listener) => engine.subscribe(listener),
  };
}

describe('M62: Save-Bound Agent Scratchpad & Voyager Skill Library Persistence, Boot Gate & Fork Inheritance', () => {
  it('1. persists update_notes & Voyager skills (including version and success/fail stats) and restores them into Console UI & Step-1 Prompt after simulated page refresh', async () => {
    const catalog = createClassicCatalog();
    const memStore = createMemoryKvStore();

    // --- Session 1 (Before Page Refresh) ---
    const engine1 = createGameEngine({ catalog, seed: 620101 });
    const ctx1 = makePluginCtx(engine1);

    let stepIdx = 0;
    const runner1 = createLlmAgentRunner({
      ctx: ctx1,
      sandbox: createNodeWorkerSandbox(),
      config: {
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'mock-m62',
        goal: '持久化测试',
        stepIntervalMs: 0,
        enableScripts: true,
        enableSkills: true,
      },
      guardrails: { ...DEFAULT_SAFETY_GUARDRAILS, pauseOnEvent: false, pauseOnCombat: false },
      onNotesChange: (nextNotes) => {
        const st = engine1.getState();
        writePersistedAgentMemory(
          { seed: st.seed, generation: st.generation, notes: nextNotes, skills: runner1.getSkills() },
          memStore
        );
      },
      onSkillsChange: (nextSkills) => {
        const st = engine1.getState();
        writePersistedAgentMemory(
          { seed: st.seed, generation: st.generation, notes: runner1.getNotes(), skills: nextSkills },
          memStore
        );
      },
      fetchFn: async () => {
        stepIdx += 1;
        const toolCalls =
          stepIdx === 1
            ? [
                {
                  id: 'c1',
                  function: {
                    name: 'update_notes',
                    arguments: JSON.stringify({ notes: '长期计划：优先建造水井与木床；红线：体力<25回营' }),
                  },
                },
                {
                  id: 'c2',
                  function: {
                    name: 'save_skill',
                    arguments: JSON.stringify({
                      name: 'quick_status_check',
                      description: '检查背包容量与当前天数',
                      code: 'const s = await game.getState(); return s.time.day;',
                    }),
                  },
                },
              ]
            : stepIdx === 2
              ? [
                  {
                    id: 'c3',
                    function: {
                      name: 'save_skill',
                      arguments: JSON.stringify({
                        name: 'quick_status_check',
                        description: 'v2 升级版：返回天数与场景',
                        code: 'const s = await game.getState(); return `${s.time.day}:${s.time.scene}`;',
                      }),
                    },
                  },
                ]
              : [
                  {
                    id: 'c4',
                    function: {
                      name: 'run_skill',
                      arguments: JSON.stringify({ name: 'quick_status_check' }),
                    },
                  },
                ];
        return {
          ok: true,
          status: 200,
          async json() {
            return { choices: [{ message: { content: '沉淀笔记与技能', tool_calls: toolCalls } }] };
          },
          async text() {
            return '';
          },
        };
      },
    });

    await runner1.stepOnce();
    await runner1.stepOnce();
    await runner1.stepOnce();

    // Verify persisted payload in localStorage before refresh
    const savedBeforeRefresh = readPersistedAgentMemory(memStore);
    expect(savedBeforeRefresh).not.toBeNull();
    expect(savedBeforeRefresh!.seed).toBe(620101);
    expect(savedBeforeRefresh!.notes).toBe('长期计划：优先建造水井与木床；红线：体力<25回营');
    expect(savedBeforeRefresh!.skills.length).toBe(1);
    expect(savedBeforeRefresh!.skills[0]).toMatchObject({
      name: 'quick_status_check',
      version: 2,
      successCount: 1,
      failCount: 0,
    });

    const savedWorldSnapshot = cloneWorldState(engine1.getState());
    runner1.emergencyStop();

    // --- Session 2 (Simulated Page Refresh: New Engine + Restored IndexedDB Save + New Console & Runner) ---
    const engine2 = createGameEngine({ catalog, seed: 20261206 });
    engine2.loadState(savedWorldSnapshot);
    const ctx2 = makePluginCtx(engine2);

    // 1a. Console UI immediately hydrates notes & skill v2 with stats when saveReady=true
    memStore.setItem(
      'kubition_agent_llm_cfg_v1',
      JSON.stringify({ enableSkills: true, enableScripts: true })
    );
    const consoleMarkup = renderToStaticMarkup(
      React.createElement(AgentConsole, {
        open: true,
        onClose: () => {},
        engine: engine2,
        onToast: () => {},
        saveReady: true,
        memoryStorage: memStore,
        initialMode: 'llm',
      })
    );
    expect(consoleMarkup).toContain('长期计划：优先建造水井与木床；红线：体力&lt;25回营');

    // 1b. Reconcile & hydrate a brand-new LlmAgentRunner and verify Turn 1 Prompt already carries notes + v2 skill stats
    const reconciled = reconcileAgentMemoryWithWorld(
      { seed: engine2.getState().seed, generation: engine2.getState().generation },
      memStore
    );
    expect(reconciled.matched).toBe(true);

    let capturedFirstTurnMessages: OpenAiChatMessage[] = [];
    const runner2 = createLlmAgentRunner({
      ctx: ctx2,
      sandbox: createNodeWorkerSandbox(),
      initialNotes: reconciled.notes,
      initialSkills: reconciled.skills,
      config: {
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'mock-m62-restored',
        goal: '刷新后继续',
        stepIntervalMs: 0,
        enableScripts: true,
        enableSkills: true,
      },
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { messages: OpenAiChatMessage[] };
        capturedFirstTurnMessages = body.messages;
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              choices: [
                {
                  message: {
                    content: '读取已恢复技能源码',
                    tool_calls: [{ id: 'g1', function: { name: 'get_skill', arguments: '{"name":"quick_status_check"}' } }],
                  },
                },
              ],
            };
          },
          async text() {
            return '';
          },
        };
      },
    });

    const stepAfterRefresh = await runner2.stepOnce();
    expect(stepAfterRefresh.status).toBe('acted');
    expect(capturedFirstTurnMessages[0]?.role).toBe('system');
    expect(capturedFirstTurnMessages[0]?.content).toContain('长期计划：优先建造水井与木床；红线：体力<25回营');
    expect(capturedFirstTurnMessages[0]?.content).not.toContain(EMPTY_SCRATCHPAD_PLACEHOLDER);

    const lastUserContent = capturedFirstTurnMessages[capturedFirstTurnMessages.length - 1]?.content ?? '';
    expect(lastUserContent).toContain('"name":"quick_status_check"');
    expect(lastUserContent).toContain('"version":2');
    expect(lastUserContent).toContain('"successCount":1');

    // get_skill also returned exact v2 code & stats
    expect(stepAfterRefresh.toolResult?.data).toMatchObject({
      name: 'quick_status_check',
      version: 2,
      successCount: 1,
      failCount: 0,
    });
  });

  it('2. protects persisted memory before IndexedDB async save restoration completes (saveReady=false -> saveReady=true)', () => {
    const catalog = createClassicCatalog();
    const memStore = createMemoryKvStore();

    // Persisted notes belong to custom/scenario save seed 560251
    writePersistedAgentMemory(
      {
        seed: 560251,
        generation: 0,
        notes: '严冬第51日：火炕已就绪，切勿夜间远行',
        skills: [
          {
            name: 'winter_fuel_guard',
            description: '检查木头余量',
            code: 'return true;',
            version: 3,
            successCount: 4,
            failCount: 1,
            updatedAt: 1700000000000,
          },
        ],
      },
      memStore
    );

    // At T=0ms on boot, engine temporarily holds default seed 20261206 while IndexedDB is still loading (saveReady=false)
    const bootEngine = createGameEngine({ catalog, seed: 20261206 });
    expect(bootEngine.getState().seed).toBe(20261206);

    renderToStaticMarkup(
      React.createElement(AgentConsole, {
        open: true,
        onClose: () => {},
        engine: bootEngine,
        onToast: () => {},
        saveReady: false,
        memoryStorage: memStore,
        initialMode: 'llm',
      })
    );

    // Persisted memory for seed 560251 MUST NOT be cleared or overwritten while saveReady === false!
    const stillIntact = readPersistedAgentMemory(memStore);
    expect(stillIntact).not.toBeNull();
    expect(stillIntact!.seed).toBe(560251);
    expect(stillIntact!.notes).toContain('严冬第51日');
    expect(stillIntact!.skills[0]?.version).toBe(3);

    // At T=30ms, IndexedDB restore finishes loading seed 560251 and saveReady flips to true
    const restoredSave = buildScenarioWorldState('s2_winter_crisis', catalog);
    expect(restoredSave.seed).toBe(560251);
    bootEngine.loadState(restoredSave);

    const hydratedHtml = renderToStaticMarkup(
      React.createElement(AgentConsole, {
        open: true,
        onClose: () => {},
        engine: bootEngine,
        onToast: () => {},
        saveReady: true,
        memoryStorage: memStore,
        initialMode: 'llm',
      })
    );
    expect(hydratedHtml).toContain('严冬第51日：火炕已就绪，切勿夜间远行');
  });

  it('3. prevents cross-save contamination when starting a new game, switching benchmark scenarios, or loading a different seed/generation', () => {
    const catalog = createClassicCatalog();
    const memStore = createMemoryKvStore();

    // Existing notes & skills bound to seed 11111, generation 0
    writePersistedAgentMemory(
      {
        seed: 11111,
        generation: 0,
        notes: '旧档 11111 的专属笔记',
        skills: [
          {
            name: 'old_run_skill',
            description: '旧档技能',
            code: 'return 1;',
            version: 2,
            successCount: 2,
            failCount: 0,
            updatedAt: 1700000000000,
          },
        ],
      },
      memStore
    );

    // 3a. Switching to Benchmark Scenario S1 (seed 560101) or a new random seed (22222) purges stale memory
    const s1Engine = createGameEngine({
      catalog,
      initialState: buildScenarioWorldState('s1_first_week', catalog),
    });
    const htmlAfterScenarioSwitch = renderToStaticMarkup(
      React.createElement(AgentConsole, {
        open: true,
        onClose: () => {},
        engine: s1Engine,
        onToast: () => {},
        saveReady: true,
        memoryStorage: memStore,
        initialMode: 'llm',
      })
    );
    expect(htmlAfterScenarioSwitch).not.toContain('旧档 11111 的专属笔记');
    expect(memStore.getItem(STORAGE_KEY_AGENT_MEMORY)).toBeNull();

    // 3b. Reincarnating into next generation (same seed 11111, generation 0 -> 1) also isolates memory cleanly
    writePersistedAgentMemory(
      { seed: 11111, generation: 0, notes: '第一周目笔记', skills: [] },
      memStore
    );
    const gen1Rec = reconcileAgentMemoryWithWorld({ seed: 11111, generation: 1 }, memStore);
    expect(gen1Rec.matched).toBe(false);
    expect(gen1Rec.notes).toBe('');
    expect(readPersistedAgentMemory(memStore)).toBeNull();

    // 3c. Explicit New Game / Reset Progress (even with identical seed!) wipes persisted memory via clearPersistedAgentMemory
    writePersistedAgentMemory(
      { seed: 20261206, generation: 0, notes: '重置前同Seed旧笔记', skills: [] },
      memStore
    );
    clearPersistedAgentMemory(memStore);
    expect(readPersistedAgentMemory(memStore)).toBeNull();
  });

  it('4. inherits and persists target step notes & skills when forking from a trajectory step', async () => {
    const catalog = createClassicCatalog();
    const memStore = createMemoryKvStore();
    const engine = createGameEngine({ catalog, seed: 620404 });
    const ctx = makePluginCtx(engine);

    const plannedNotes = [
      '第1步笔记：检查初始物资',
      '第2步笔记：准备砍树建工作台（目标分叉点）',
      '第3步笔记：误入歧途的错误路线',
    ];
    let turn = 0;

    const runner = createLlmAgentRunner({
      ctx,
      sandbox: createNodeWorkerSandbox(),
      config: {
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'mock-fork',
        goal: '测试轨迹分叉继承',
        stepIntervalMs: 0,
        enableSkills: true,
      },
      guardrails: { ...DEFAULT_SAFETY_GUARDRAILS, pauseOnEvent: false, pauseOnCombat: false },
      onNotesChange: (nextNotes) => {
        const st = engine.getState();
        writePersistedAgentMemory(
          { seed: st.seed, generation: st.generation, notes: nextNotes, skills: runner.getSkills() },
          memStore
        );
      },
      onSkillsChange: (nextSkills) => {
        const st = engine.getState();
        writePersistedAgentMemory(
          { seed: st.seed, generation: st.generation, notes: runner.getNotes(), skills: nextSkills },
          memStore
        );
      },
      fetchFn: async () => {
        const noteText = plannedNotes[turn] ?? '后续';
        turn += 1;
        const calls = [
          { id: `n_${turn}`, function: { name: 'update_notes', arguments: JSON.stringify({ notes: noteText }) } },
          ...(turn === 2
            ? [
                {
                  id: 'sk_2',
                  function: {
                    name: 'save_skill',
                    arguments: JSON.stringify({
                      name: 'forked_helper',
                      description: '第2步沉淀的技能',
                      code: 'return 42;',
                    }),
                  },
                },
              ]
            : []),
          { id: `q_${turn}`, function: { name: 'query', arguments: '{"scope":"state"}' } },
        ];
        return {
          ok: true,
          status: 200,
          async json() {
            return { choices: [{ message: { content: `执行第${turn}步`, tool_calls: calls } }] };
          },
          async text() {
            return '';
          },
        };
      },
    });

    await runner.stepOnce();
    await runner.stepOnce();
    await runner.stepOnce();

    expect(runner.getNotes()).toBe('第3步笔记：误入歧途的错误路线');
    const jsonl = runner.exportTrajectoryJsonl();

    // 4a. Live session forkFromStep(2) restores Step 2 notes & persists them to memStore
    expect(runner.forkFromStep(2)).toBe(true);
    expect(runner.getNotes()).toBe('第2步笔记：准备砍树建工作台（目标分叉点）');
    expect(readPersistedAgentMemory(memStore)?.notes).toBe('第2步笔记：准备砍树建工作台（目标分叉点）');

    // 4b. Imported JSONL bundle fork at Step 2 into a clean engine/runner also restores Step 2 notes + bundle skills
    const parsed = parseTrajectoryJsonl(jsonl);
    const step2Entry = parsed.entries.find((e) => e.step === 2)!;
    expect(step2Entry.notes).toBe('第2步笔记：准备砍树建工作台（目标分叉点）');

    const freshEngine = createGameEngine({ catalog, seed: 1 });
    freshEngine.loadState(cloneWorldState(step2Entry.snapshot!));
    writePersistedAgentMemory(
      {
        seed: step2Entry.snapshot!.seed,
        generation: step2Entry.snapshot!.generation,
        notes: step2Entry.notes ?? '',
        skills: parsed.skills,
      },
      memStore
    );

    const afterForkRefresh = reconcileAgentMemoryWithWorld(
      { seed: freshEngine.getState().seed, generation: freshEngine.getState().generation },
      memStore
    );
    expect(afterForkRefresh.matched).toBe(true);
    expect(afterForkRefresh.notes).toBe('第2步笔记：准备砍树建工作台（目标分叉点）');
    expect(afterForkRefresh.skills.map((s) => s.name)).toEqual(['forked_helper']);
  });
});
