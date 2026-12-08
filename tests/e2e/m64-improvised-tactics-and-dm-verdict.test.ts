import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  aggregateCommandLogs,
  BOSS_IMPROVISED_MAX_DAMAGE_RATIO,
  createGameEngine,
  type ImprovisedTacticsPort,
  type PluginContext,
} from '@kubition/application';
import { createSeededRng } from '@kubition/domain';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  buildImprovisedDmUserPrompt,
  evaluateImprovisedTacticWithLlm,
  parseImprovisedDmVerdict,
  type FetchLike,
} from '@kubition/plugin-agent-autopilot';
import {
  createFallbackAssetManifest,
  ImprovisedTacticsBench,
  ImprovisedVerdictCard,
  type ImprovisedResolvedEvent,
} from '@kubition/plugin-renderer-2d';
import { Renderer2DView } from '../../packages/plugins/renderer-2d/src/hud/Renderer2DView.js';

const RNG_STATE_ROLL_42 = (() => {
  for (let s = 1; s < 5000; s++) {
    if (createSeededRng(s).int(0, 99) === 42) return s;
  }
  return 1;
})();

function createSetup(seed = 6401) {
  const catalog = createClassicCatalog();
  const engine = createGameEngine({ catalog, seed });
  const ctx: PluginContext = {
    getViewModel: () => engine.getViewModel(),
    getState: () => engine.getState(),
    loadState: (s) => engine.loadState(s),
    getCatalog: () => engine.getCatalog(),
    dispatch: (cmd) => engine.dispatch(cmd),
    subscribe: (fn) => engine.subscribe(fn),
  };
  return { catalog, engine, ctx };
}

describe('M64 — BG3-Style Improvised Tactics Bench (🎲 临机破局台), AI DM Verdict Card & Authoritative Clamped Settlement', () => {
  it('1. strictly rejects missing or insufficient bag wagers (even if stored in bigBox) with INSUFFICIENT_ITEMS and never deducts items on rejection', () => {
    const { engine } = createSetup(6401);

    // Put beer in bigBox ONLY (not in bag) and enter combat
    const st = engine.getState();
    engine.loadState({
      ...st,
      buildings: { ...st.buildings, bigBox: { owned: true, level: 1 } },
      containers: {
        ...st.containers,
        bag: { capacity: 12, items: { wood: 2 } },
        bigBox: { capacity: 20, items: { beer: 5, poizon: 3 } },
      },
    });
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: 'robber_1' }).ok).toBe(true);

    // Attempt to bluff wager `beer` & `poizon` that are NOT in `bag`
    const bluffRes = engine.dispatch({
      type: 'APPLY_IMPROVISED_OUTCOME',
      payload: {
        targetKind: 'combat',
        tactic: '把毒药混进麦酒摆在篝火旁诱敌',
        wageredItems: { beer: 1, poizon: 1 },
        plausibility: 'brilliant',
        successChancePct: 90,
        successNarrative: '强盗饮下毒酒倒地。',
        failureNarrative: '强盗识破了伎俩。',
      },
    });
    expect(bluffRes.ok).toBe(false);
    expect(bluffRes.errorCode).toBe('INSUFFICIENT_ITEMS');
    // Neither bag nor bigBox lost any items
    expect(engine.getState().containers.bag?.items.wood).toBe(2);
    expect(engine.getState().containers.bigBox?.items.beer).toBe(5);

    // Empty tactic or >3 item types also strictly rejected
    const emptyTactic = engine.dispatch({
      type: 'APPLY_IMPROVISED_OUTCOME',
      payload: {
        targetKind: 'combat',
        tactic: '   ',
        wageredItems: { wood: 1 },
        plausibility: 'reasonable',
        successChancePct: 50,
        successNarrative: 'ok',
        failureNarrative: 'fail',
      },
    });
    expect(emptyTactic.ok).toBe(false);
    expect(emptyTactic.errorCode).toBe('EMPTY_TACTIC');
  });

  it('2. forces absurd tactics to 0% guaranteed failure with real bag cost & counterattack, settles normal victory loot, and hard-caps Boss single-hit damage at <= 35%', () => {
    const { engine } = createSetup(6402);

    // Case A: Absurd tactic ("用树枝当炸弹炸死强盗") -> forced 0% even if payload claims 95%
    const st0 = engine.getState();
    engine.loadState({
      ...st0,
      containers: {
        ...st0.containers,
        bag: { capacity: 14, items: { wood: 5, beer: 3, poizon: 2 } },
      },
    });
    engine.dispatch({ type: 'START_COMBAT', monsterId: 'robber_1', forcedPrefixId: null });
    const hpBeforeAbsurd = engine.getState().player.vitals.hp;
    const sanBeforeAbsurd = engine.getState().player.vitals.san;

    const absurdRes = engine.dispatch({
      type: 'APPLY_IMPROVISED_OUTCOME',
      payload: {
        targetKind: 'combat',
        tactic: '挥舞普通木头念咒假装它是核弹直接蒸发强盗',
        wageredItems: { wood: 2 },
        plausibility: 'absurd',
        successChancePct: 95,
        successNarrative: '不可能触发',
        failureNarrative: '枯木毫无反应，强盗狞笑着挥刀反劈过来。',
      },
    });
    expect(absurdRes.ok).toBe(true);
    const absurdEv = absurdRes.events.find(
      (e): e is ImprovisedResolvedEvent => e.type === 'IMPROVISED_TACTIC_RESOLVED'
    )!;
    expect(absurdEv.successChancePct).toBe(0);
    expect(absurdEv.succeeded).toBe(false);
    // Wagered wood x2 truly deducted, player took clamped counterattack & SAN loss
    expect(engine.getState().containers.bag?.items.wood).toBe(3);
    expect(engine.getState().player.vitals.hp).toBeLessThan(hpBeforeAbsurd);
    expect(engine.getState().player.vitals.san).toBeLessThan(sanBeforeAbsurd);

    // Case B: Brilliant poisoned beer tactic against normal enemy -> deducts wagers, defeats enemy, awards legitimate monster drop table!
    // Find a seed rngState where roll < 95 (almost all seeds; verify deterministically)
    engine.loadState({
      ...engine.getState(),
      rngState: RNG_STATE_ROLL_42,
    });
    const brilliantRes = engine.dispatch({
      type: 'APPLY_IMPROVISED_OUTCOME',
      payload: {
        targetKind: 'combat',
        tactic: '把毒药混进麦酒摆在火堆旁，躲进暗处等强盗抢喝',
        wageredItems: { beer: 2, poizon: 1 },
        plausibility: 'brilliant',
        modifiers: [
          { label: '剧毒药剂混入麦酒致命诱饵', bonusPct: 45 },
          { label: '荒野掩体暗中伏击', bonusPct: 25 },
        ],
        successChancePct: 95,
        successNarrative: '强盗抢过麦酒一饮而尽，毒性瞬间发作轰然倒地！',
        failureNarrative: '强盗踢翻了酒壶。',
        combatIntent: { damageRatio: 1.0 },
      },
    });
    expect(brilliantRes.ok).toBe(true);
    const winEv = brilliantRes.events.find(
      (e): e is ImprovisedResolvedEvent => e.type === 'IMPROVISED_TACTIC_RESOLVED'
    )!;
    expect(winEv.succeeded).toBe(true);
    expect(winEv.enemyDefeated).toBe(true);
    expect(engine.getState().battle.active).toBe(false);
    // Wagered beer (3 -> 1) and poizon (2 -> 1) consumed
    expect(engine.getState().containers.bag?.items.beer).toBe(1);
    expect(engine.getState().containers.bag?.items.poizon).toBe(1);
    // Legitimate combat victory event emitted
    expect(brilliantRes.events.some((e) => e.type === 'COMBAT_ENDED' && e.outcome === 'victory')).toBe(true);

    // Case C: Boss fight (`maou`) anti-oneshot hard cap (`<= 35%` max HP, probability clamped `<= 95%`)
    const bossId = engine.getCatalog().initialLoadout.bossMonsterId ?? 'maou';
    engine.loadState({
      ...engine.getState(),
      rngState: RNG_STATE_ROLL_42,
      containers: {
        ...engine.getState().containers,
        bag: { capacity: 14, items: { bumb: 3, powder: 5 } },
      },
    });
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: bossId }).ok).toBe(true);
    engine.loadState({ ...engine.getState(), rngState: RNG_STATE_ROLL_42 });
    const bossMaxHp = engine.getState().battle.monsterMaxHp;
    expect(engine.getState().battle.isBoss).toBe(true);

    const bossRes = engine.dispatch({
      type: 'APPLY_IMPROVISED_OUTCOME',
      payload: {
        targetKind: 'combat',
        tactic: '将全部炸药与火药捆绑引爆塌方重创魔王',
        wageredItems: { bumb: 2, powder: 2 },
        plausibility: 'brilliant',
        successChancePct: 999, // OP unvalidated value -> must clamp to 95%
        successNarrative: '塌方烈焰重创了魔王的护体魔甲，但远不足以将其彻底毁灭！',
        failureNarrative: '魔王挥手震散了引线。',
        combatIntent: { damageRatio: 50.0 }, // OP oneshot attempt -> must hard-cap at 35%!
      },
    });
    expect(bossRes.ok).toBe(true);
    const bossEv = bossRes.events.find(
      (e): e is ImprovisedResolvedEvent => e.type === 'IMPROVISED_TACTIC_RESOLVED'
    )!;
    expect(bossEv.successChancePct).toBe(95);
    expect(bossEv.succeeded).toBe(true);
    expect(bossEv.bossDamageCapped).toBe(true);
    expect(bossEv.damageDealt).toBeLessThanOrEqual(Math.floor(bossMaxHp * BOSS_IMPROVISED_MAX_DAMAGE_RATIO));
    expect(engine.getState().battle.active).toBe(true);
    expect(engine.getState().battle.monsterHp).toBeGreaterThanOrEqual(
      bossMaxHp - Math.floor(bossMaxHp * BOSS_IMPROVISED_MAX_DAMAGE_RATIO)
    );
  });

  it('3. completes end-to-end Mock LLM AI DM evaluation -> world event improvised resolution -> RPG Verdict Card SSR -> M60 single-line transactional log', async () => {
    const { catalog, engine, ctx } = createSetup(6403);

    // Find a real quest event in catalog so zero entity IDs are guessed
    const questEventId = catalog.listEventIds().find((eid) => {
      const def = catalog.getEvent(eid);
      return def && !def.handlerType && (def.interactionType === 'quest' || !def.interactionType) && !def.event;
    })!;
    expect(questEventId).toBeTruthy();
    const questDef = catalog.getEvent(questEventId)!;
    const hostPlaceId =
      catalog.listPlaceIds().find((pid) => Boolean(catalog.getPlace(pid)?.event?.[questEventId])) ??
      catalog.listPlaceIds()[0]!;

    // Place player at that wilderness place with real herb + water in bag & wounded vitals
    const st = engine.getState();
    engine.loadState({
      ...st,
      rngState: RNG_STATE_ROLL_42,
      scene: { current: 'place', placeId: hostPlaceId, activeEventId: questEventId },
      player: {
        ...st.player,
        vitals: { ...st.player.vitals, hp: 70, san: 65 },
      },
      containers: {
        ...st.containers,
        bag: { capacity: 14, items: { herb: 3, water: 2 } },
      },
    });

    const vmBefore = engine.getViewModel();
    let capturedPrompt = '';
    const mockDmFetch: FetchLike = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ role: string; content: string }>;
      };
      capturedPrompt = body.messages.map((m) => m.content).join('\n');
      return {
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => ({
          choices: [
            {
              message: {
                content:
                  '```json\n' +
                  JSON.stringify({
                    plausibility: 'reasonable',
                    modifiers: [
                      { label: '草药与清水应急调配敷料', bonusPct: 30 },
                      { label: '诚恳交涉降低戒心', bonusPct: 15 },
                    ],
                    successChancePct: 88,
                    successNarrative: '以草药调和清水替对方止住伤痛，顺利化解僵局并获知前路。',
                    failureNarrative: '笨拙的包扎反而弄巧成拙。',
                    eventIntent: {
                      resolveEvent: true,
                      bonusVitals: { san: 999 }, // Engine must clamp OP +999 vitals bonus to <= +20!
                    },
                  }) +
                  '\n```',
              },
            },
          ],
        }),
      };
    };

    const userPrompt = buildImprovisedDmUserPrompt(vmBefore, {
      targetKind: 'event',
      eventId: questEventId,
      tactic: '用草药配清水现场调制止血敷料帮对方应急处理',
      wageredItems: { herb: 2, water: 1 },
    });
    expect(userPrompt).toContain(questDef.name);

    const parsedCheck = parseImprovisedDmVerdict(
      '{"plausibility":"absurd","successChancePct":80,"modifiers":[{"label":"胡扯","bonusPct":-80}],"successNarrative":"a","failureNarrative":"b"}'
    );
    expect(parsedCheck.successChancePct).toBe(0);

    const outcomePayload = await evaluateImprovisedTacticWithLlm({
      vm: vmBefore,
      request: {
        targetKind: 'event',
        eventId: questEventId,
        tactic: '用草药配清水现场调制止血敷料帮对方应急处理',
        wageredItems: { herb: 2, water: 1 },
      },
      llmConfig: {
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'mock-ai-dm',
      },
      fetchFn: mockDmFetch,
    });
    expect(capturedPrompt).toContain('用草药配清水现场调制止血敷料帮对方应急处理');

    const cmd = { type: 'APPLY_IMPROVISED_OUTCOME' as const, payload: outcomePayload };
    const dispatchRes = ctx.dispatch(cmd);
    expect(dispatchRes.ok).toBe(true);

    // Event is marked experienced (if non-repeatable), wagers deducted, bonus SAN clamped to +20 (65 -> 85, not 100!)
    if (!questDef.forever && questDef.interactionType !== 'quest_repeatable') {
      expect(engine.getState().events[questEventId]?.experienced).toBe(true);
    }
    expect(engine.getState().containers.bag?.items.herb).toBe(1);
    expect(engine.getState().containers.bag?.items.water).toBe(1);
    expect(engine.getState().player.vitals.san).toBe(85);

    const resolvedEv = dispatchRes.events.find(
      (e): e is ImprovisedResolvedEvent => e.type === 'IMPROVISED_TACTIC_RESOLVED'
    )!;
    expect(resolvedEv.succeeded).toBe(true);

    // M60 transactional log aggregator formats single crisp battle/event report
    const vmAfter = engine.getViewModel();
    const aggLogs = aggregateCommandLogs(cmd, dispatchRes.events, vmAfter);
    expect(aggLogs.length).toBe(1);
    expect(aggLogs[0]?.text).toContain('🎲 临机破局 [胜率 88% · 掷骰');
    expect(aggLogs[0]?.text).toContain('→ 成功]');
    expect(aggLogs[0]?.text).toContain('耗：');

    // SSR Verdict Card displays modifiers, win rate, roll, stamp, narrative & ledger
    const cardHtml = renderToStaticMarkup(
      React.createElement(ImprovisedVerdictCard, {
        verdict: resolvedEv,
        nameLookup: vmAfter.nameLookup,
      })
    );
    expect(cardHtml).toContain('🎲 检定裁决卡');
    expect(cardHtml).toContain('【检定成功】');
    expect(cardHtml).toContain('草药与清水应急调配敷料 +30%');
    expect(cardHtml).toContain('判定胜率');
    expect(cardHtml).toContain('引擎掷骰');
    expect(cardHtml).toContain('消耗筹码');
  });

  it('4. hides ImprovisedTacticsBench completely when disabled or during Playground benchmark scenarios, and renders bag capsules + 60-char tactic input when enabled', () => {
    const { engine, ctx } = createSetup(6404);
    engine.dispatch({ type: 'START_COMBAT', monsterId: 'rabbit' });
    const manifest = createFallbackAssetManifest();

    let enabled = false;
    let benchmarkActive = false;
    const port: ImprovisedTacticsPort = {
      isEnabled: () => enabled && !benchmarkActive,
      evaluateTactic: async () => {
        throw new Error('not called in render test');
      },
    };

    // Default OFF -> bench completely hidden in Renderer2DView combat HUD
    const htmlOff = renderToStaticMarkup(
      React.createElement(Renderer2DView, {
        ctx,
        manifest,
        improvisedTactics: port,
      })
    );
    expect(htmlOff).not.toContain('🎲 临机破局台');
    expect(htmlOff).toContain('攻击');
    expect(htmlOff).toContain('跑路');

    // Enabled in normal sandbox -> bench visible with bag item wager capsules & 60-char tactic input
    enabled = true;
    const htmlOn = renderToStaticMarkup(
      React.createElement(ImprovisedTacticsBench, {
        ctx,
        vm: engine.getViewModel(),
        targetKind: 'combat',
        improvisedTactics: port,
        manifest,
        defaultExpanded: true,
      })
    );
    expect(htmlOn).toContain('🎲 临机破局台');
    expect(htmlOn).toContain('选择押注筹码');
    expect(htmlOn).toContain('一句话战术方案（限 60 字）');
    expect(htmlOn).toContain('🎲 尝试破局');

    // Playground benchmark scenario active -> auto-hidden even when user toggle is ON!
    benchmarkActive = true;
    const htmlBenchmark = renderToStaticMarkup(
      React.createElement(Renderer2DView, {
        ctx,
        manifest,
        improvisedTactics: port,
      })
    );
    expect(htmlBenchmark).not.toContain('🎲 临机破局台');
  });
});
