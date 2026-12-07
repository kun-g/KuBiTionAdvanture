import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';

describe('M5 Parity Phase 1 Black-Box Acceptance (Core Early-Game Survival Loop)', () => {
  it('Scenario N: Daily resource regeneration (circle, capped at initAmount) & organic wild monster encounters', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261208 });

    // Travel to forest & verify no manual patrol button is forced
    expect(engine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' }).ok).toBe(true);
    const forestVm = engine.getViewModel();
    expect(forestVm.availableActions.some((a) => a.command.type === 'START_COMBAT')).toBe(false);

    // Collect trees and verify count drops & wild encounter triggers organically across attempts
    const initTrees = engine.getState().places.forest?.remainingResources.tree ?? 30;
    let sawWildEncounter = false;
    for (let i = 0; i < 12; i++) {
      if (engine.getState().battle.active) {
        sawWildEncounter = true;
        engine.dispatch({ type: 'COMBAT_ACTION', action: 'flee' });
      }
      const res = engine.dispatch({ type: 'COLLECT_RESOURCE', placeId: 'forest', resourceId: 'tree', times: 1 });
      if (res.events.some((e) => e.type === 'COMBAT_STARTED')) {
        sawWildEncounter = true;
        engine.dispatch({ type: 'COMBAT_ACTION', action: 'flee' });
      }
      // Keep stamina topped up if needed
      if (engine.getState().player.vitals.ps < 20) {
        engine.dispatch({ type: 'RETURN_HOME' });
        engine.dispatch({ type: 'SLEEP', hours: 6 });
        engine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' });
      }
    }
    expect(sawWildEncounter).toBe(true);
    const afterCollectTrees = engine.getState().places.forest?.remainingResources.tree ?? 0;
    expect(afterCollectTrees).toBeLessThan(initTrees);

    // Return home and advance across days -> resources regenerate without exceeding initAmount
    engine.dispatch({ type: 'RETURN_HOME' });
    let sawRegenEvent = false;
    for (let i = 0; i < 6; i++) {
      const s = engine.getState();
      engine.loadState({
        ...s,
        player: { ...s.player, vitals: { ...s.player.vitals, full: 100, moist: 100, hp: 100 } },
      });
      const sleep = engine.dispatch({ type: 'SLEEP', hours: 12 });
      if (sleep.events.some((e) => e.type === 'RESOURCES_REGENERATED')) {
        sawRegenEvent = true;
      }
    }
    expect(sawRegenEvent).toBe(true);
    const afterRegenTrees = engine.getState().places.forest?.remainingResources.tree ?? 0;
    expect(afterRegenTrees).toBeGreaterThan(afterCollectTrees);
    expect(afterRegenTrees).toBeLessThanOrEqual(initTrees);
  });

  it('Scenario O: Bag <-> BigBox bidirectional transfer, capacity invariants, sorting, and passive item bonuses', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261209 });

    // Before building bigBox, transfer is rejected
    const blocked = engine.dispatch({ type: 'TRANSFER_ITEM', fromBox: 'bag', toBox: 'bigBox', itemId: 'bread', count: 1 });
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('BIG_BOX_NOT_BUILT');

    // Give wood + passive items, build bigBox
    const base = engine.getState();
    engine.loadState({
      ...base,
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: {
            ...base.containers.bag!.items,
            wood: 20,
            bark: 6,
            iron: 5,
            bagSize_1: 1,
            bigBoxSize_1: 1,
            collectDec_1: 1,
            makeSpeed_1: 1,
            lock_1: 1,
          },
        },
      },
    });
    expect(engine.dispatch({ type: 'BUILD_OR_UPGRADE', buildingId: 'bigBox' }).ok).toBe(true);

    // Passive bonuses apply dynamically without hardcoded IDs in domain
    const vm = engine.getViewModel();
    expect(vm.bigBox.owned).toBe(true);
    expect(vm.bag.capacity).toBe(13); // 12 + 1
    expect(vm.bigBox.capacity).toBe(20); // 16 + 4
    expect(vm.passives.collectCostMul).toBe(0.8);
    expect(vm.passives.makeSpeedMul).toBe(0.8);
    expect(vm.passives.lockBonusDays).toBe(1);

    // Transfer single item & verify conservation
    const woodBefore = engine.getState().containers.bag!.items.wood!;
    expect(engine.dispatch({ type: 'TRANSFER_ITEM', fromBox: 'bag', toBox: 'bigBox', itemId: 'wood', count: 3 }).ok).toBe(true);
    expect(engine.getState().containers.bag!.items.wood).toBe(woodBefore - 3);
    expect(engine.getState().containers.bigBox!.items.wood).toBe(3);

    // One-click store all materials ('met') from bag to bigBox
    const matRes = engine.dispatch({ type: 'TRANSFER_MATERIALS_TO_BOX' });
    expect(matRes.ok).toBe(true);
    expect(engine.getState().containers.bag!.items.wood).toBeUndefined();
    expect(engine.getState().containers.bag!.items.iron).toBeUndefined();
    expect(engine.getState().containers.bigBox!.items.wood).toBe(woodBefore);
    expect(engine.getState().containers.bigBox!.items.iron).toBe(5);

    // Transfer back from bigBox to bag & sort container
    expect(engine.dispatch({ type: 'TRANSFER_ITEM', fromBox: 'bigBox', toBox: 'bag', itemId: 'wood', count: 'all' }).ok).toBe(true);
    expect(engine.getState().containers.bag!.items.wood).toBe(woodBefore);
    expect(engine.dispatch({ type: 'SORT_CONTAINER', boxId: 'bag' }).ok).toBe(true);
  });

  it('Scenario P: Extreme winter outdoor temperature triggers hypothermia penalty & warm gear mitigates it', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261210 });

    // Place player outdoors in winter with extreme cold bodyTemp (-32) and low stamina (3)
    const base = engine.getState();
    engine.loadState({
      ...base,
      season: 'winter',
      time: { day: 46, hour: 23 },
      scene: { current: 'place', placeId: 'forest', activeEventId: null },
      player: {
        ...base.player,
        vitals: { ...base.player.vitals, ps: 3, temp: -32 },
      },
    });

    const coldVm = engine.getViewModel();
    expect(coldVm.clock.bodyTemp).toBeLessThan(-30);
    expect(coldVm.clock.tempStatus.id).toBe('veryCold');
    expect(coldVm.clock.tempStatus.label).toBe('极寒');

    const hpBefore = engine.getState().player.vitals.hp;
    const psBefore = engine.getState().player.vitals.ps;
    engine.dispatch({ type: 'COLLECT_RESOURCE', placeId: 'forest', resourceId: 'fruitCluster', times: 1 });
    expect(engine.getState().player.vitals.ps).toBeLessThan(psBefore);
    expect(engine.getState().player.vitals.hp).toBeLessThan(hpBefore);

    // Equip warm winter gear (jacket + glove + shoe) and return home / rest -> bodyTemp warms up gradually
    const s2 = engine.getState();
    engine.loadState({
      ...s2,
      season: 'spring',
      battle: { active: false, monsterId: null, monsterName: null, prefixId: null, monsterHp: 0, monsterMaxHp: 0, monsterDamage: 0 },
      scene: { current: 'home', placeId: null, activeEventId: null },
      player: { ...s2.player, vitals: { ...s2.player.vitals, ps: 80, hp: 90 } },
      containers: {
        ...s2.containers,
        bag: { ...s2.containers.bag!, items: { ...s2.containers.bag!.items, jacket: 1, glove: 1, shoe: 1 } },
      },
    });
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: 'jacket' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: 'glove' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: 'shoe' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'SLEEP', hours: 8 }).ok).toBe(true);

    const warmVm = engine.getViewModel();
    expect(warmVm.clock.bodyTemp).toBeGreaterThan(coldVm.clock.bodyTemp + 5);
    expect(warmVm.clock.tempStatus.id).not.toBe('veryCold');
  });

  it('Scenario Q: Crossing ROBBER_DAY (10 days) triggers ROBBER_RAIDED, steals items, drops traces clue, and locks/traps mitigate raid', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261211 });

    // Stock bigBox with wood and advance 10 days cleanly while keeping vitals fed
    const base = engine.getState();
    engine.loadState({
      ...base,
      buildings: { ...base.buildings, bigBox: { owned: true, level: 1 } },
      containers: {
        ...base.containers,
        bigBox: { ...base.containers.bigBox!, items: { wood: 20, iron: 10 } },
      },
    });

    let raidEvent: { day: number; stolen: Readonly<Record<string, number>>; clueItemId: string | null; clueCount: number; defenseLevel: number } | null = null;
    for (let i = 0; i < 24; i++) {
      const s = engine.getState();
      engine.loadState({
        ...s,
        player: { ...s.player, vitals: { ...s.player.vitals, full: 100, moist: 100, hp: 100, san: 100 } },
      });
      const res = engine.dispatch({ type: 'SLEEP', hours: 12 });
      const found = res.events.find((e) => e.type === 'ROBBER_RAIDED');
      if (found && found.type === 'ROBBER_RAIDED') {
        raidEvent = found;
        break;
      }
    }

    expect(raidEvent).not.toBeNull();
    expect(raidEvent!.day).toBeGreaterThanOrEqual(11);
    expect(Object.keys(raidEvent!.stolen).length).toBeGreaterThan(0);
    expect(raidEvent!.clueItemId).toBe('traces');
    expect(raidEvent!.clueCount).toBeGreaterThanOrEqual(1);
    expect(engine.getState().containers.bag?.items.traces).toBeGreaterThanOrEqual(1);

    // With lock_1 + trap defense, next cooldown extends beyond base 10 days
    const sAfter = engine.getState();
    engine.loadState({
      ...sAfter,
      buildings: { ...sAfter.buildings, trap: { owned: true, level: 1 } },
      containers: {
        ...sAfter.containers,
        bag: { ...sAfter.containers.bag!, items: { ...sAfter.containers.bag!.items, lock_1: 1 } },
      },
      robber: { active: true, cooldownDays: 1 },
    });
    const nextDay = engine.dispatch({ type: 'SLEEP', hours: 12 });
    const nextDay2 = nextDay.events.some((e) => e.type === 'ROBBER_RAIDED')
      ? nextDay
      : engine.dispatch({ type: 'SLEEP', hours: 12 });
    const defendedRaid = nextDay2.events.find((e) => e.type === 'ROBBER_RAIDED');
    expect(defendedRaid?.type).toBe('ROBBER_RAIDED');
    if (defendedRaid?.type === 'ROBBER_RAIDED') {
      expect(defendedRaid.defenseLevel).toBe(2);
    }
    expect(engine.getState().robber.cooldownDays).toBe(11); // 10 base + 1 lock_1
  });
});
