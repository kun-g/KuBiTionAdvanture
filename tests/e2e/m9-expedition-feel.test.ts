import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createInitialWorldState, describeTimeOfDay } from '@kubition/domain';

describe('M9 Expedition Feel & Spatial Isolation Black-Box Acceptance', () => {
  it('Scenario AH: Domain atomically rejects home-only actions (build/craft/bigBox/sleep) with MUST_BE_AT_HOME while in wilderness', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20261230, catalog);
    const stocked = {
      ...base,
      buildings: { ...base.buildings, bigBox: { owned: true, level: 1 }, makeTable: { owned: true, level: 1 } },
      containers: {
        ...base.containers,
        bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, wood: 20, bark: 10, iron: 10 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: stocked });

    expect(engine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' }).ok).toBe(true);
    expect(engine.getState().scene.current).toBe('place');

    const buildRes = engine.dispatch({ type: 'BUILD_OR_UPGRADE', buildingId: 'sleepPlace' });
    expect(buildRes.ok).toBe(false);
    expect(buildRes.errorCode).toBe('MUST_BE_AT_HOME');

    const craftRes = engine.dispatch({ type: 'CRAFT_ITEM', station: 'make', recipeId: 'dagger', count: 1 });
    expect(craftRes.ok).toBe(false);
    expect(craftRes.errorCode).toBe('MUST_BE_AT_HOME');

    const boxRes = engine.dispatch({ type: 'TRANSFER_ITEM', fromBox: 'bag', toBox: 'bigBox', itemId: 'wood', count: 5 });
    expect(boxRes.ok).toBe(false);
    expect(boxRes.errorCode).toBe('MUST_BE_AT_HOME');

    const sleepRes = engine.dispatch({ type: 'SLEEP', hours: 4 });
    expect(sleepRes.ok).toBe(false);
    expect(sleepRes.errorCode).toBe('MUST_BE_AT_HOME');
  });

  it('Scenario AI: Both outbound TRAVEL_TO and RETURN_HOME consume dynamic travel time shortened by fastShoe', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20261231, catalog);
    const withShoe = {
      ...base,
      player: { ...base.player, equip: { ...base.player.equip, foot: 'fastShoe' } },
      containers: {
        ...base.containers,
        bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, fastShoe: 1 } },
      },
    };

    const normalEngine = createGameEngine({ catalog, initialState: base });
    const fastEngine = createGameEngine({ catalog, initialState: withShoe });

    const normalRiver = normalEngine.getViewModel().places.find((p) => p.placeId === 'river')!;
    const fastRiver = fastEngine.getViewModel().places.find((p) => p.placeId === 'river')!;
    expect(fastRiver.timeNeed).toBeLessThan(normalRiver.timeNeed);

    // Outbound + Return both advance time by exact dynamic travel time
    const h0 = fastEngine.getState().time.hour;
    expect(fastEngine.dispatch({ type: 'TRAVEL_TO', placeId: 'river' }).ok).toBe(true);
    const h1 = fastEngine.getState().time.hour;
    expect(Math.round((h1 - h0) * 100) / 100).toBe(fastRiver.timeNeed);
    expect(fastEngine.getViewModel().scene.returnHomeHours).toBe(fastRiver.timeNeed);

    expect(fastEngine.dispatch({ type: 'RETURN_HOME' }).ok).toBe(true);
    const h2 = fastEngine.getState().time.hour;
    expect(Math.round((h2 - h1) * 100) / 100).toBe(fastRiver.timeNeed);
  });

  it('Scenario AJ: Wilderness collection stages loot in groundLoot, enforces bag capacity with drop-and-replace, and clears leftover loot on leaving', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270101, catalog);
    // Fill bag to exact 12/12 capacity with distinct items
    const fullBagItems: Record<string, number> = {
      axe: 1, water: 2, bread: 2, stone: 1, iron: 1, coal: 1,
      gem: 1, gold: 1, bone: 1, rope: 1, cloth: 1, fur: 1,
    };
    const fullState = {
      ...base,
      containers: {
        ...base.containers,
        bag: { ...base.containers.bag!, items: fullBagItems },
      },
    };
    const engine = createGameEngine({ catalog, initialState: fullState });
    expect(engine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' }).ok).toBe(true);

    // Collect tree -> wood enters groundLoot, NOT bag directly
    const col = engine.dispatch({ type: 'COLLECT_RESOURCE', placeId: 'forest', resourceId: 'tree', times: 1 });
    expect(col.ok).toBe(true);
    expect(col.events.some((e) => e.type === 'GROUND_LOOT_ADDED')).toBe(true);
    expect(engine.getState().groundLoot?.wood).toBeGreaterThan(0);
    expect(engine.getState().containers.bag?.items.wood).toBeUndefined();

    // Bag is 12/12 full -> taking new stack 'wood' is rejected with BAG_FULL
    const blockedTake = engine.dispatch({ type: 'TAKE_GROUND_LOOT', itemId: 'wood', count: 'all' });
    expect(blockedTake.ok).toBe(false);
    expect(blockedTake.errorCode).toBe('BAG_FULL');

    // Drop 'stone' to free 1 slot -> taking 'wood' succeeds
    expect(engine.dispatch({ type: 'DROP_BAG_ITEM', itemId: 'stone', count: 'all' }).ok).toBe(true);
    const takeWood = engine.dispatch({ type: 'TAKE_GROUND_LOOT', itemId: 'wood', count: 'all' });
    expect(takeWood.ok).toBe(true);
    expect(engine.getState().containers.bag?.items.wood).toBeGreaterThan(0);

    // Collect again and leave without taking -> leftover groundLoot is automatically cleared
    if (engine.getState().battle.active) {
      engine.dispatch({ type: 'COMBAT_ACTION', action: 'flee' });
      engine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' });
    }
    engine.dispatch({ type: 'COLLECT_RESOURCE', placeId: 'forest', resourceId: 'tree', times: 1 });
    if (engine.getState().battle.active) {
      engine.dispatch({ type: 'COMBAT_ACTION', action: 'flee' });
    } else {
      const leave = engine.dispatch({ type: 'RETURN_HOME' });
      expect(leave.ok).toBe(true);
      expect(leave.events.some((e) => e.type === 'GROUND_LOOT_CLEARED')).toBe(true);
      expect(Object.keys(engine.getState().groundLoot ?? {}).length).toBe(0);
    }
  });

  it('Scenario AK: 8-period Chinese time-of-day labels and color-coded resource regen speed project accurately', () => {
    expect(describeTimeOfDay(0)).toBe('半夜');
    expect(describeTimeOfDay(3)).toBe('凌晨');
    expect(describeTimeOfDay(6)).toBe('早晨');
    expect(describeTimeOfDay(11)).toBe('中午');
    expect(describeTimeOfDay(15)).toBe('下午');
    expect(describeTimeOfDay(18)).toBe('傍晚');
    expect(describeTimeOfDay(20)).toBe('晚上');
    expect(describeTimeOfDay(23)).toBe('深夜');

    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20270102 });
    expect(engine.getViewModel().clock.timeOfDayLabel).toBe('早晨');

    expect(engine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' }).ok).toBe(true);
    const resources = engine.getViewModel().placeResources;
    expect(resources.length).toBeGreaterThan(0);
    for (const r of resources) {
      expect(['停止', '非常慢', '较慢', '一般', '很快']).toContain(r.regen.label);
      expect(r.regen.color).toMatch(/^#/);
    }
  });
});
