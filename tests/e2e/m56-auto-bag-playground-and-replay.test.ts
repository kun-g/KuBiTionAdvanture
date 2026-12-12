import { describe, expect, it } from 'vitest';
import { createGameEngine, type PluginContext, type WorldState } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { addItemsToBagWithOverflow, createInitialWorldState, type DomainCatalogView } from '@kubition/domain';
import {
  buildHotObservation,
  buildScenarioWorldState,
  createLlmAgentRunner,
  DEFAULT_SAFETY_GUARDRAILS,
  evaluateScenario,
  listBenchmarkScenarios,
  parseTrajectoryJsonl,
  summarizeTrajectory,
  type FetchLike,
} from '@kubition/plugin-agent-autopilot';
import { runHeadlessBenchmark } from '../../apps/agent-bridge/src/bench.js';

describe('M56: Wilderness Auto-Bag Overflow + Playground Benchmark Suite, Time-Travel Fork & Replay', () => {
  it('Part 1: auto-merges into existing bag stacks and empty slots on collect/scavenge/combat, spilling to groundLoot ONLY on overflow (including unit-by-unit non-stackable items)', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(56001, catalog);

    // 1. Non-full bag: COLLECT_RESOURCE & SCAVENGE deposit directly into bag with zero groundLoot
    const engine = createGameEngine({ catalog, initialState: base });
    expect(engine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' }).ok).toBe(true);

    const col = engine.dispatch({ type: 'COLLECT_RESOURCE', placeId: 'forest', resourceId: 'tree', times: 1 });
    expect(col.ok).toBe(true);
    expect(col.events.some((e) => e.type === 'ITEM_GAINED')).toBe(true);
    expect(col.events.some((e) => e.type === 'GROUND_LOOT_ADDED')).toBe(false);
    expect(engine.getState().containers.bag?.items.wood).toBeGreaterThan(0);
    expect(Object.keys(engine.getState().groundLoot ?? {}).length).toBe(0);

    // 2. Wilderness combat victory deposits drops directly into bag when space exists
    const strongState: WorldState = {
      ...engine.getState(),
      groundLoot: {},
      player: { ...engine.getState().player, skills: { fighter: 5, melee: 5 } },
    };
    engine.loadState(strongState);
    expect(engine.dispatch({ type: 'HUNT', placeId: 'forest' }).ok).toBe(true);
    for (let i = 0; i < 8 && engine.getState().battle.active; i++) {
      engine.dispatch({ type: 'COMBAT_ACTION', action: 'attack' });
    }
    expect(engine.getState().battle.active).toBe(false);
    expect(Object.keys(engine.getState().groundLoot ?? {}).length).toBe(0);

    // 3. Full 12/12 bag that ALREADY contains `wood`: collecting `tree` (yields `wood` + `bark`)
    // merges `wood` into the existing stack in bag and overflows ONLY `bark` to groundLoot!
    const fullWithWood: Record<string, number> = {
      axe: 1, water: 2, bread: 2, wood: 10, stone: 1, iron: 1,
      coal: 1, gem: 1, gold: 1, bone: 1, rope: 1, cloth: 1,
    };
    engine.loadState({
      ...base,
      scene: { current: 'place', placeId: 'forest', activeEventId: null },
      places: { ...base.places, forest: { visited: true, remainingResources: { tree: 10 } } },
      containers: { ...base.containers, bag: { capacity: 12, items: fullWithWood } },
      groundLoot: {},
    });
    expect(engine.getViewModel().bag.used).toBe(12);

    const partialRes = engine.dispatch({ type: 'COLLECT_RESOURCE', placeId: 'forest', resourceId: 'tree', times: 1 });
    expect(partialRes.ok).toBe(true);
    expect(engine.getState().containers.bag?.items.wood).toBeGreaterThan(10); // wood merged!
    expect(engine.getState().containers.bag?.items.bark).toBeUndefined(); // bark couldn't fit
    expect(engine.getState().groundLoot?.wood).toBeUndefined(); // zero wood wasted in groundLoot
    expect(engine.getState().groundLoot?.bark).toBeGreaterThan(0); // only bark spilled to groundLoot

    // 4. Non-stackable items (`stackable: false`) allocate slot-by-slot per unit
    const customCatalog: DomainCatalogView = {
      ...catalog,
      getItem(id: string) {
        if (id === 'relic_blade') {
          return { name: '遗迹古剑', type: 'weapon', durable: 50, stackable: false };
        }
        return catalog.getItem(id);
      },
    };
    // 11/12 slots occupied -> 1 free slot left; acquiring 3 non-stackable relic_blades puts 1 in bag and 2 in groundLoot
    const elevenSlots: Record<string, number> = {
      axe: 1, water: 2, bread: 2, wood: 5, stone: 1, iron: 1,
      coal: 1, gem: 1, gold: 1, bone: 1, rope: 1,
    };
    const state11: WorldState = {
      ...base,
      containers: { ...base.containers, bag: { capacity: 12, items: elevenSlots } },
      groundLoot: {},
    };
    const nonStackRes = addItemsToBagWithOverflow(state11, { relic_blade: 3 }, customCatalog);
    expect(nonStackRes.addedToBag.relic_blade).toBe(1);
    expect(nonStackRes.overflowToGround.relic_blade).toBe(2);
    expect(nonStackRes.nextState.containers.bag?.items.relic_blade).toBe(1);
    expect(nonStackRes.nextState.groundLoot?.relic_blade).toBe(2);
  });

  it('Part 2.1: loads all 4 deterministic Benchmark Scenarios and evaluates pass/fail objectively', () => {
    const catalog = createClassicCatalog();
    const scenarios = listBenchmarkScenarios();
    expect(scenarios.map((s) => s.id)).toEqual([
      's1_first_week',
      's2_winter_crisis',
      's3_dungeon_push',
      's4_camp_economy',
      's5_remix_adaptation',
    ]);

    for (const sc of scenarios) {
      const sA = buildScenarioWorldState(sc.id, catalog);
      const sB = buildScenarioWorldState(sc.id, catalog);
      expect(sA).toEqual(sB); // 100% deterministic initial state

      const eng = createGameEngine({ catalog, initialState: sA });
      const initialEval = evaluateScenario(sc.id, eng.getViewModel());
      expect(initialEval.passed).toBe(false);
    }

    // Verify s1_first_week passes once sleep + cooker + science buildings are owned within 7 days
    const s1 = buildScenarioWorldState('s1_first_week', catalog);
    const eng1 = createGameEngine({ catalog, initialState: s1 });
    const vm1 = eng1.getViewModel();
    const targetRoles = new Set(['sleep', 'cooker', 'science']);
    const upgradedBuildings = { ...s1.buildings };
    for (const b of vm1.camp) {
      if (targetRoles.has(b.role)) {
        upgradedBuildings[b.buildingId] = { owned: true, level: 1 };
      }
    }
    eng1.loadState({ ...s1, time: { day: 6, hour: 12 }, buildings: upgradedBuildings });
    expect(evaluateScenario('s1_first_week', eng1.getViewModel()).passed).toBe(true);

    // Verify s2_winter_crisis starts in winter day 51 and passes when surviving to day 56
    const s2 = buildScenarioWorldState('s2_winter_crisis', catalog);
    expect(s2.season).toBe('winter');
    expect(s2.time.day).toBe(51);
    const eng2 = createGameEngine({ catalog, initialState: { ...s2, time: { day: 56, hour: 10 } } });
    expect(evaluateScenario('s2_winter_crisis', eng2.getViewModel()).passed).toBe(true);

    // Verify s3_dungeon_push passes when deepest >= 3 and alive
    const s3 = buildScenarioWorldState('s3_dungeon_push', catalog);
    const eng3 = createGameEngine({
      catalog,
      initialState: { ...s3, dungeon: { ...s3.dungeon, deepest: 3 } },
    });
    expect(eng3.getViewModel().dungeon.unlocked).toBe(true);
    expect(evaluateScenario('s3_dungeon_push', eng3.getViewModel()).passed).toBe(true);

    // Verify s4_camp_economy has market unlocked and passes when researchedTechs >= 3 & 8+ buildings
    const s4 = buildScenarioWorldState('s4_camp_economy', catalog);
    const eng4 = createGameEngine({ catalog, initialState: s4 });
    expect(eng4.getViewModel().market.unlocked).toBe(true);
    const sciIds = catalog.listScienceIds().slice(0, 3);
    const nextSkills = { ...s4.player.skills };
    for (const sid of sciIds) nextSkills[sid] = 1;
    const allBlds = { ...s4.buildings };
    for (const bid of catalog.listBuildingIds().slice(0, 8)) {
      allBlds[bid] = { owned: true, level: 1 };
    }
    eng4.loadState({ ...s4, player: { ...s4.player, skills: nextSkills }, buildings: allBlds });
    expect(evaluateScenario('s4_camp_economy', eng4.getViewModel()).passed).toBe(true);
  });

  it('Part 2.2 & 2.3: records per-step WorldState+RNG snapshots, parses JSONL for frame replay, and reproduces identical RNG outcomes on Time-Travel Fork', async () => {
    // Run 4 steps: update_notes -> travel to forest -> scavenge -> scavenge
    const makePolicyFetch = (branchActionOnStep3?: { name: string; arguments: string }): FetchLike => {
      let callIdx = 0;
      return async () => {
        callIdx += 1;
        let fn = { name: 'explore', arguments: '{"action":"scavenge","placeId":"forest"}' };
        if (callIdx === 1) {
          fn = { name: 'update_notes', arguments: '{"notes":"前往森林搜刮物资"}' };
        } else if (callIdx === 2) {
          fn = { name: 'explore', arguments: '{"action":"travel","placeId":"forest"}' };
        } else if (callIdx >= 3 && branchActionOnStep3) {
          fn = branchActionOnStep3;
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
              choices: [{ message: { content: `决策步骤 ${callIdx}`, tool_calls: [{ function: fn }] } }],
            };
          },
          async text() {
            return '';
          },
        };
      };
    };

    const originalRun = await runHeadlessBenchmark({
      scenarioId: 's1_first_week',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'mock-orig',
      maxSteps: 4,
      fetchFn: makePolicyFetch(),
    });

    expect(originalRun.trajectory.length).toBe(4);
    expect(originalRun.trajectory.every((e) => Boolean(e.snapshot && typeof e.snapshot.rngState === 'number'))).toBe(true);

    // Parse JSONL bundle (used by Web Trajectory Replay Player)
    const bundle = parseTrajectoryJsonl(originalRun.jsonl);
    expect(bundle.initialSnapshot).toBeDefined();
    expect(bundle.entries.length).toBe(4);
    expect(bundle.runMetadata?.scenarioId).toBe('s1_first_week');

    // Fork from Step 2 (just arrived at forest, with notes="前往森林搜刮物资") and run the SAME scavenge steps (Step 3 & 4)
    const replayForkSame = await runHeadlessBenchmark({
      forkFromJsonl: originalRun.jsonl,
      forkStep: 2,
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'mock-fork-same',
      maxSteps: 2,
      fetchFn: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            usage: { prompt_tokens: 80, completion_tokens: 15, total_tokens: 95 },
            choices: [
              {
                message: {
                  content: '分叉复现搜刮',
                  tool_calls: [{ function: { name: 'explore', arguments: '{"action":"scavenge","placeId":"forest"}' } }],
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

    expect(replayForkSame.forkedFromStep).toBe(2);
    // Bit-for-bit identical WorldState, bag items, and RNG cursor after 2 stochastic scavenge steps!
    expect(replayForkSame.trajectory[1]?.snapshot).toEqual(originalRun.trajectory[3]?.snapshot);
    expect(replayForkSame.summary.finalNotes).toBe('前往森林搜刮物资');

    // Counterfactual Fork from Step 2: return home instead of scavenging
    const counterfactualFork = await runHeadlessBenchmark({
      forkFromJsonl: originalRun.jsonl,
      forkStep: 2,
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'mock-fork-alt',
      maxSteps: 1,
      fetchFn: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            usage: { prompt_tokens: 70, completion_tokens: 15, total_tokens: 85 },
            choices: [
              {
                message: {
                  content: '反事实分支：立刻回营地',
                  tool_calls: [{ function: { name: 'explore', arguments: '{"action":"return_home"}' } }],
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
    expect(counterfactualFork.trajectory[0]?.snapshot?.scene.current).toBe('home');

    // Also verify in-memory runner.forkFromStep(step) for Web Console live rollback
    const catalog = createClassicCatalog();
    const webEng = createGameEngine({ catalog, seed: 56099 });
    const webCtx: PluginContext = {
      getViewModel: () => webEng.getViewModel(),
      getState: () => webEng.getState(),
      loadState: (s) => webEng.loadState(s),
      getCatalog: () => webEng.getCatalog(),
      dispatch: (cmd) => webEng.dispatch(cmd),
      subscribe: (l) => webEng.subscribe(l),
    };
    const webRunner = createLlmAgentRunner({
      ctx: webCtx,
      config: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'mock', goal: 'test', stepIntervalMs: 0 },
      guardrails: { ...DEFAULT_SAFETY_GUARDRAILS, pauseOnEvent: false },
      fetchFn: makePolicyFetch(),
    });
    await webRunner.stepOnce();
    await webRunner.stepOnce();
    expect(webEng.getState().scene.placeId).toBe('forest');
    expect(webRunner.forkFromStep(1)).toBe(true);
    expect(webEng.getState().scene.current).toBe('home');
    expect(webRunner.getTrajectory().length).toBe(1);
  });

  it('Part 2.4 & 2.5: computes objective multi-dimensional metrics, failure attribution tags, narrative observation mode, and partial observability masks', () => {
    const catalog = createClassicCatalog();
    const s2 = buildScenarioWorldState('s2_winter_crisis', catalog);
    const engine = createGameEngine({
      catalog,
      initialState: {
        ...s2,
        dead: true,
        deathCause: 'hypothermia',
        player: { ...s2.player, vitals: { ...s2.player.vitals, hp: 0, temp: -30 } },
      },
    });
    const vm = engine.getViewModel();
    const hot = buildHotObservation(vm);

    // Build 4-step trajectory with 3 repeated failed invalid calls -> triggers loop_detected, invalid_tool_spam, ignored_cold
    const entries = [1, 2, 3, 4].map((step) => ({
      step,
      ts: 1000 + step,
      gameDay: 51,
      hour: 8,
      season: 'winter',
      placeId: null,
      thought: '重复错误动作',
      toolName: step === 1 ? 'query' : 'camp_facility',
      toolArgs: step === 1 ? { scope: 'state' } : { action: 'invalid_op' },
      ok: step === 1,
      errorReason: step === 1 ? undefined : 'INVALID_TOOL_ACTION',
      latencyMs: 50,
      tokenUsage: { promptTokens: 100, completionTokens: 25, totalTokens: 125 },
      notes: '',
      hotObservation: hot,
    }));

    const summary = summarizeTrajectory(entries, vm, '', 0, {
      scenarioId: 's2_winter_crisis',
      toolProfile: 'compact',
      toolCount: 10,
    });

    expect(summary.validActionRate).toBe(0.25);
    expect(summary.loopRatio).toBe(0.5); // 2 consecutive repeats out of 4 steps
    expect(summary.progressionScore).toBeGreaterThan(0);
    expect(summary.tokensPerSurvivedDay).toBeCloseTo(500 / 51, 1);
    expect(summary.scenarioId).toBe('s2_winter_crisis');
    expect(summary.scenarioPassed).toBe(false);
    expect(summary.failureTags).toContain('loop_detected');
    expect(summary.failureTags).toContain('invalid_tool_spam');
    expect(summary.failureTags).toContain('ignored_cold');

    // Verify narrative observation mode & partial observability perturbation knobs
    const battleEngine = createGameEngine({ catalog, seed: 56088 });
    expect(battleEngine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' }).ok).toBe(true);
    const placeVm = battleEngine.getViewModel();

    const numericObs = buildHotObservation(placeVm);
    expect(Array.isArray((numericObs.player.vitals as { hp: unknown }).hp)).toBe(true);
    expect(typeof numericObs.time.bodyTemp).toBe('number');
    const numRes0 = ((numericObs.focus.resources as Array<Record<string, unknown>>) ?? [])[0]!;
    expect(typeof numRes0.rem).toBe('number');

    const perturbedPlaceObs = buildHotObservation(placeVm, [], 0, {
      observationMode: 'numeric',
      perturbation: { hideResourceRemaining: true },
    });
    const pertRes0 = ((perturbedPlaceObs.focus.resources as Array<Record<string, unknown>>) ?? [])[0]!;
    expect(pertRes0.rem).toBeUndefined();
    expect(typeof pertRes0.abundance).toBe('string');

    const narrativeObs = buildHotObservation(placeVm, [], 0, { observationMode: 'narrative' });
    expect(narrativeObs.observationMode).toBe('narrative');
    expect(typeof (narrativeObs.player.vitals as { hp: unknown }).hp).toBe('string');
    expect(narrativeObs.time.bodyTemp).toBeUndefined();
    expect(typeof narrativeObs.time.bodyTempDesc).toBe('string');
    expect(narrativeObs.bag.items[0]?.count).toBeUndefined();
    expect(typeof narrativeObs.bag.items[0]?.quantity).toBe('string');

    expect(battleEngine.dispatch({ type: 'HUNT', placeId: 'forest' }).ok).toBe(true);
    const battleVm = battleEngine.getViewModel();
    const maskedBattleObs = buildHotObservation(battleVm, [], 0, {
      observationMode: 'numeric',
      perturbation: { hideExactEnemyHp: true },
    });
    const monsterFocus = maskedBattleObs.focus.monster as Record<string, unknown>;
    expect(monsterFocus.hp).toBeUndefined();
    expect(monsterFocus.maxHp).toBeUndefined();
    expect(typeof monsterFocus.hpCondition).toBe('string');
  });
});
