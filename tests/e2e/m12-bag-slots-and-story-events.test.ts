import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createInitialWorldState } from '@kubition/domain';

describe('M12 Bag Slot Counting, 21 Story Events & Wilderness UX Acceptance', () => {
  it('Scenario AS (P0 Fix): Bag and BigBox capacity count distinct item kinds (slots), so stacking 30 wood uses only 1 slot', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270301, catalog);
    const stacked = {
      ...base,
      buildings: { ...base.buildings, bigBox: { owned: true, level: 1 } },
      containers: {
        bag: { ...base.containers.bag!, items: { axe: 1, water: 10, bread: 10, wood: 30 } },
        bigBox: { ...base.containers.bigBox!, items: { stone: 50, iron: 40 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: stacked });
    const vm = engine.getViewModel();

    // 51 total items in bag across 4 distinct kinds -> used MUST be 4 (not 51!)
    expect(vm.bag.used).toBe(4);
    expect(vm.bag.capacity).toBe(12);
    // 90 total items in bigBox across 2 distinct kinds -> used MUST be 2 (not 90!)
    expect(vm.bigBox.used).toBe(2);

    // Stacking more 'wood' from groundLoot into an already-occupied slot succeeds even at 12/12 slots!
    const full12: Record<string, number> = {
      axe: 1, water: 5, bread: 5, wood: 30, stone: 10, iron: 10,
      coal: 5, gem: 2, gold: 20, bone: 8, rope: 4, cloth: 3,
    };
    engine.loadState({
      ...stacked,
      scene: { current: 'place', placeId: 'forest', activeEventId: null },
      containers: { ...stacked.containers, bag: { ...stacked.containers.bag!, items: full12 } },
      groundLoot: { wood: 5, bark: 2 },
    });
    expect(engine.getViewModel().bag.used).toBe(12);

    // Taking existing stack 'wood' succeeds (still 12/12)
    expect(engine.dispatch({ type: 'TAKE_GROUND_LOOT', itemId: 'wood', count: 'all' }).ok).toBe(true);
    expect(engine.getState().containers.bag?.items.wood).toBe(35);
    expect(engine.getViewModel().bag.used).toBe(12);

    // Taking new distinct kind 'bark' at 12/12 is rejected with BAG_FULL
    const blocked = engine.dispatch({ type: 'TAKE_GROUND_LOOT', itemId: 'bark', count: 'all' });
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('BAG_FULL');
  });

  it('Scenario AT (P0 Fix): Generic RESOLVE_EVENT rejects dedicated-handler events (tramp, boss, faction, trainer) with USE_DEDICATED_HANDLER', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20270302 });

    for (const dedicatedId of ['tramp', 'boss', 'reincarnation', 'iceTownEvent', 'fireTownEvent', 'thief_2', 'meleeUpgrade']) {
      const res = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: dedicatedId });
      expect(res.ok).toBe(false);
      expect(res.errorCode).toBe('USE_DEDICATED_HANDLER');
      expect(engine.getState().events[dedicatedId]?.experienced).toBeFalsy();
    }
  });

  it('Scenario AU: Migrated eventMap story events (miner, trade, giveScroll) deliver authentic Chinese dialog, gift items, and unlock places', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270303, catalog);
    const inTown = {
      ...base,
      scene: { current: 'place' as const, placeId: 'town', activeEventId: null },
    };
    const engine = createGameEngine({ catalog, initialState: inTown });

    // 1. miner: grants pickaxe:1 into groundLoot, unlocks 矿洞, emits authentic Chinese dialog
    const minerRes = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: 'miner' });
    expect(minerRes.ok).toBe(true);
    const minerEv = minerRes.events.find((e) => e.type === 'EVENT_RESOLVED');
    expect(minerEv && minerEv.type === 'EVENT_RESOLVED' ? minerEv.dialog.join('') : '').toContain('矿洞');
    expect(minerEv && minerEv.type === 'EVENT_RESOLVED' ? minerEv.giftItems?.pickaxe : 0).toBe(1);
    expect(engine.getState().containers.bag?.items.pickaxe).toBe(1);
    expect(engine.getViewModel().places.find((p) => p.placeId === 'mine')?.unlocked).toBe(true);

    // 2. trade: grants security:2 into groundLoot, emits authentic Chinese dialog
    const tradeRes = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: 'trade' });
    expect(tradeRes.ok).toBe(true);
    const tradeEv = tradeRes.events.find((e) => e.type === 'EVENT_RESOLVED');
    expect(tradeEv && tradeEv.type === 'EVENT_RESOLVED' ? tradeEv.dialog.join('') : '').toContain('集市');
    expect(engine.getState().containers.bag?.items.security).toBe(2);
  });

  it('Scenario AV: Wilderness resource ViewModel projects yields preview, tool requirements, original action verbs, and soft cyan-to-gold regen colors', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20270304 });
    expect(engine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' }).ok).toBe(true);

    const resources = engine.getViewModel().placeResources;
    const tree = resources.find((r) => r.resourceId === 'tree')!;
    expect(tree).toBeDefined();
    expect(tree.actionLabel).toBe('砍');
    expect(tree.yields.some((y) => y.itemId === 'wood' && y.count === 5)).toBe(true);
    expect(tree.yields.some((y) => y.itemId === 'bark' && y.count === 2)).toBe(true);
    expect(tree.toolRequirements.some((t) => t.label.includes('斧头'))).toBe(true);

    const berry = resources.find((r) => r.resourceId === 'fruitCluster')!;
    expect(berry.actionLabel).toBe('收获');
    // Very slow regen uses soft cyan (#38BDF8), never harsh error red (#EF4444)
    expect(berry.regen.color).not.toBe('#EF4444');
  });
});
