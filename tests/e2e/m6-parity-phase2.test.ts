import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';

function topUpVitals(engine: ReturnType<typeof createGameEngine>) {
  const s = engine.getState();
  engine.loadState({
    ...s,
    player: { ...s.player, vitals: { ...s.player.vitals, hp: 100, full: 100, moist: 100, ps: 100, san: 100 } },
  });
}

describe('M6 Parity Phase 2 Black-Box Acceptance (Camp Facilities, Upgrades & Silverbrook Trades)', () => {
  it('Scenario R: Farm crops plant -> grow across days -> harvest (and winter blocks planting)', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261212 });

    // Seed materials & farm building
    const base = engine.getState();
    engine.loadState({
      ...base,
      buildings: { ...base.buildings, farm: { owned: true, level: 1 } },
      containers: {
        ...base.containers,
        bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, fertilizer: 10, seed: 20, water: 10, hoe: 2 } },
      },
    });

    const plant = engine.dispatch({ type: 'PLANT_CROP', cropId: 'wheatCrop' });
    expect(plant.ok).toBe(true);
    const slotId = engine.getViewModel().facilities.farm.slots[0]!.id;
    expect(engine.getViewModel().facilities.farm.slots[0]!.ready).toBe(false);

    // Harvest early fails
    expect(engine.dispatch({ type: 'HARVEST_CROP', slotId }).errorCode).toBe('CROP_NOT_READY');

    // Advance 96 hours (8 * 12h) -> crop matures
    for (let i = 0; i < 8; i++) {
      topUpVitals(engine);
      engine.dispatch({ type: 'SLEEP', hours: 12 });
    }
    expect(engine.getViewModel().facilities.farm.slots[0]!.ready).toBe(true);

    const harvest = engine.dispatch({ type: 'HARVEST_CROP', slotId });
    expect(harvest.ok).toBe(true);
    expect(engine.getState().containers.bag?.items.wheat).toBe(24);
    expect(engine.getViewModel().facilities.farm.slots.length).toBe(0);

    // Winter blocks planting
    const s2 = engine.getState();
    engine.loadState({ ...s2, season: 'winter' });
    expect(engine.dispatch({ type: 'PLANT_CROP', cropId: 'wheatCrop' }).errorCode).toBe('WINTER_FARM_FROZEN');
  });

  it('Scenario S: Trap set -> time triggers catch -> harvest loot (with trapGet passive bonus)', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261213 });

    const base = engine.getState();
    engine.loadState({
      ...base,
      buildings: { ...base.buildings, trap: { owned: true, level: 1 } },
      containers: {
        ...base.containers,
        bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, fruit: 6, trapGet_1: 1 } },
      },
    });

    expect(engine.dispatch({ type: 'SET_TRAP', trapId: 'fruitTrap' }).ok).toBe(true);
    const slotId = engine.getViewModel().facilities.traps.slots[0]!.id;
    expect(engine.getViewModel().facilities.traps.slots[0]!.triggered).toBe(false);

    // Advance 24h -> trap triggers
    for (let i = 0; i < 2; i++) {
      topUpVitals(engine);
      engine.dispatch({ type: 'SLEEP', hours: 12 });
    }
    expect(engine.getViewModel().facilities.traps.slots[0]!.triggered).toBe(true);

    const harvest = engine.dispatch({ type: 'HARVEST_TRAP', slotId });
    expect(harvest.ok).toBe(true);
    // Base fruitTrap gives meat:2, feather:2; trapGet_1 adds +1 each -> 3
    expect(engine.getState().containers.bag?.items.meat).toBe(3);
    expect(engine.getState().containers.bag?.items.feather).toBe(3);
  });

  it('Scenario T: Brewing barrel ferments across 72h -> ready -> harvest alcohol', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261214 });

    const base = engine.getState();
    engine.loadState({
      ...base,
      buildings: { ...base.buildings, alco: { owned: true, level: 1 } },
      containers: {
        ...base.containers,
        bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, fruit: 10, water: 10 } },
      },
    });

    expect(engine.dispatch({ type: 'START_BREWING', recipeId: 'fruitAlco' }).ok).toBe(true);
    const slotId = engine.getViewModel().facilities.alco.slots[0]!.id;
    expect(engine.getViewModel().facilities.alco.slots[0]!.ready).toBe(false);

    for (let i = 0; i < 6; i++) {
      topUpVitals(engine);
      engine.dispatch({ type: 'SLEEP', hours: 12 });
    }
    expect(engine.getViewModel().facilities.alco.slots[0]!.ready).toBe(true);

    const out = engine.dispatch({ type: 'HARVEST_BREWING', slotId });
    expect(out.ok).toBe(true);
    expect(engine.getState().containers.bag?.items.fruitAlco).toBe(4);
  });

  it('Scenario U: Well refills & draws water; Toilet excrete cooldown & shower upgrade restores sanity', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261215 });

    const base = engine.getState();
    engine.loadState({
      ...base,
      buildings: { ...base.buildings, well: { owned: true, level: 1 }, toilet: { owned: true, level: 1 } },
      containers: {
        ...base.containers,
        bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, wood: 40 } },
      },
    });

    const waterBefore = engine.getState().containers.bag?.items.water ?? 0;
    expect(engine.dispatch({ type: 'DRAW_WELL_WATER', amount: 3 }).ok).toBe(true);
    expect(engine.getState().containers.bag?.items.water).toBe(waterBefore + 3);
    expect(engine.getViewModel().facilities.well.water).toBeLessThan(10);

    // Excrete gives shit x2 and starts 24h cooldown
    expect(engine.dispatch({ type: 'USE_TOILET', action: 'excrete' }).ok).toBe(true);
    expect(engine.getState().containers.bag?.items.shit).toBe(2);
    expect(engine.dispatch({ type: 'USE_TOILET', action: 'excrete' }).errorCode).toBe('COOLDOWN_ACTIVE');

    // Shower blocked until toiletUpdate 'showerPlace' is upgraded
    expect(engine.dispatch({ type: 'USE_TOILET', action: 'shower' }).errorCode).toBe('SHOWER_NOT_UPGRADED');
    expect(engine.dispatch({ type: 'UPGRADE_BUILDING_CHAIN', chainId: 'toiletUpdate', upgradeId: 'showerPlace' }).ok).toBe(true);

    // Lower sanity, then shower -> sanity increases
    const s2 = engine.getState();
    engine.loadState({ ...s2, player: { ...s2.player, vitals: { ...s2.player.vitals, san: 50 } } });
    expect(engine.dispatch({ type: 'USE_TOILET', action: 'shower' }).ok).toBe(true);
    expect(engine.getState().player.vitals.san).toBeGreaterThan(65);
  });

  it('Scenario V: Feeding Tramp unlocks Silverbrook Town, trades deduct currency/coupon and grant items', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261216 });

    // Feed tramp twice using starter bread -> unlocks Silverbrook Town ('town')
    const st0 = engine.getState();
    engine.loadState({
      ...st0,
      containers: { ...st0.containers, bag: { ...st0.containers.bag!, items: { ...st0.containers.bag!.items, bread: 4 } } },
    });
    expect(engine.dispatch({ type: 'FEED_TRAMP', foodItemId: 'bread' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'FEED_TRAMP', foodItemId: 'bread' }).ok).toBe(true);
    expect(engine.getViewModel().places.find((p) => p.placeId === 'town')?.unlocked).toBe(false);
    expect(engine.dispatch({ type: 'FEED_TRAMP', foodItemId: 'bread' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'FEED_TRAMP', foodItemId: 'bread' }).ok).toBe(true);
    expect(engine.getViewModel().places.find((p) => p.placeId === 'town')?.unlocked).toBe(true);

    // Travel to Silverbrook Town, trigger town event for coupon, and execute trade
    expect(engine.dispatch({ type: 'TRAVEL_TO', placeId: 'town' }).ok).toBe(true);
    expect(engine.getViewModel().trades.length).toBeGreaterThan(10);

    expect(engine.dispatch({ type: 'TRIGGER_TOWN_EVENT' }).ok).toBe(true);
    expect(engine.getState().containers.bag?.items.security).toBe(1);

    const s = engine.getState();
    engine.loadState({
      ...s,
      containers: { ...s.containers, bag: { ...s.containers.bag!, items: { ...s.containers.bag!.items, gold: 5 } } },
    });

    const tradeRes = engine.dispatch({ type: 'TRADE', tradeId: 'wood', count: 5, payItemId: 'gold' });
    expect(tradeRes.ok).toBe(true);
    expect(engine.getState().containers.bag?.items.wood).toBe(5);
    expect(engine.getState().containers.bag?.items.gold).toBeLessThan(5);
  });

  it('Scenario W: 5 Building Upgrade Chains enforce prerequisites and apply real gameplay bonuses', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261217 });

    const base = engine.getState();
    engine.loadState({
      ...base,
      buildings: {
        ...base.buildings,
        bigBox: { owned: true, level: 1 },
        sleepPlace: { owned: true, level: 1 },
        cooker: { owned: true, level: 1 },
        well: { owned: true, level: 1 },
      },
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: { ...base.containers.bag!.items, wood: 80, part: 20, iron: 20, pickaxe: 5 },
        },
      },
    });

    // Out-of-order upgrade fails fast
    expect(
      engine.dispatch({ type: 'UPGRADE_BUILDING_CHAIN', chainId: 'bigBoxUpdate', upgradeId: 'bigBoxSize_2' }).errorCode
    ).toBe('PREREQUISITE_UPGRADE_LOCKED');

    const capBefore = engine.getViewModel().bigBox.capacity;
    const wellCapBefore = engine.getViewModel().facilities.well.cap;
    const sleepMulBefore = engine.getViewModel().passives.sleepBonusMul;
    const cookMulBefore = engine.getViewModel().passives.cookSpeedMul;

    expect(engine.dispatch({ type: 'UPGRADE_BUILDING_CHAIN', chainId: 'bigBoxUpdate', upgradeId: 'bigBoxSize_1' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'UPGRADE_BUILDING_CHAIN', chainId: 'wellUpdate', upgradeId: 'wellDig_1' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'UPGRADE_BUILDING_CHAIN', chainId: 'sleepPlaceUpdate', upgradeId: 'bed_1' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'UPGRADE_BUILDING_CHAIN', chainId: 'cookerUpdate', upgradeId: 'cooker_1' }).ok).toBe(true);

    const vm = engine.getViewModel();
    expect(vm.bigBox.capacity).toBe(capBefore + 4);
    expect(vm.facilities.well.cap).toBeGreaterThan(wellCapBefore);
    expect(vm.passives.sleepBonusMul).toBeGreaterThan(sleepMulBefore);
    expect(vm.passives.cookSpeedMul).toBeLessThan(cookMulBefore);
  });
});
