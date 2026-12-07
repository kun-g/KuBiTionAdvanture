import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createInitialWorldState } from '@kubition/domain';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M11 Wilderness Scenic Canvas, Scavenge/Hunt & Tramp Charity Acceptance', () => {
  it('Scenario AO: Wilderness SCAVENGE consumes stamina, drops weighted items into groundLoot, and projects abundance summary', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20270201 });
    expect(engine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' }).ok).toBe(true);

    const vm = engine.getViewModel();
    expect(vm.placeExploration.canScavenge).toBe(true);
    expect(vm.placeExploration.scavengeSummary).toContain('材料');
    expect(vm.placeExploration.hasTramp).toBe(true);

    const psBefore = engine.getState().player.vitals.ps;
    const res = engine.dispatch({ type: 'SCAVENGE', placeId: 'forest' });
    expect(res.ok).toBe(true);
    expect(res.events.some((e) => e.type === 'SCAVENGE_COMPLETED')).toBe(true);
    expect(res.events.some((e) => e.type === 'GROUND_LOOT_ADDED')).toBe(true);
    expect(engine.getState().player.vitals.ps).toBeLessThan(psBefore);
    expect(Object.keys(engine.getState().groundLoot ?? {}).length).toBeGreaterThan(0);

    // Scenic backdrop resolves distinctly for forest, river, town, and fallback wilderness
    const manifest = createClassicArtManifest();
    expect(manifest.resolvePlaceBackdrop('forest')).toBe('/assets/sprites/place_forest.jpg');
    expect(manifest.resolvePlaceBackdrop('river')).toBe('/assets/sprites/place_river.jpg');
    expect(manifest.resolvePlaceBackdrop('town')).toBe('/assets/sprites/place_town.jpg');
    expect(manifest.resolvePlaceBackdrop('mine')).toBe('/assets/sprites/place_wilderness.jpg');
  });

  it('Scenario AP: Wilderness HUNT initiates combat from the local place monster pool', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20270202 });
    expect(engine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' }).ok).toBe(true);

    expect(engine.getViewModel().placeExploration.canHunt).toBe(true);
    const hunt = engine.dispatch({ type: 'HUNT', placeId: 'forest' });
    expect(hunt.ok).toBe(true);
    expect(hunt.events.some((e) => e.type === 'COMBAT_STARTED')).toBe(true);
    expect(engine.getState().battle.active).toBe(true);
    expect(['scaryFlower', 'butterFly']).toContain(engine.getState().battle.monsterId);
  });

  it('Scenario AQ: Tramp charity rejects non-food, applies 0.5x drink discount, restores sanity, progresses 3-tier dialog, and unlocks Silverbrook Town at >= 50', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270203, catalog);
    const state = {
      ...base,
      player: { ...base.player, vitals: { ...base.player.vitals, san: 60 } },
      containers: {
        ...base.containers,
        bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, wood: 5, water: 2, bread: 3 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: state });

    // Non-food rejected with TRAMP_WANTS_FOOD
    const bad = engine.dispatch({ type: 'FEED_TRAMP', foodItemId: 'wood' });
    expect(bad.ok).toBe(false);
    expect(bad.errorCode).toBe('TRAMP_WANTS_FOOD');

    // Drink ('water', moist 10, isDrink: true) -> 0.5x discount = 5 value, san +1
    const feedWater = engine.dispatch({ type: 'FEED_TRAMP', foodItemId: 'water' });
    expect(feedWater.ok).toBe(true);
    const ev1 = feedWater.events.find((e) => e.type === 'TRAMP_FED');
    expect(ev1 && ev1.type === 'TRAMP_FED' ? ev1.valueAdded : 0).toBe(5);
    expect(engine.getState().player.vitals.san).toBeCloseTo(61, 1);
    expect(engine.getViewModel().places.find((p) => p.placeId === 'town')?.unlocked).toBe(false);

    // Feed 2 breads (+15 * 2 = 30 -> total 35 -> middle dialog "谢谢你...还有吗...")
    expect(engine.dispatch({ type: 'FEED_TRAMP', foodItemId: 'bread' }).ok).toBe(true);
    const feedBread1 = engine.dispatch({ type: 'FEED_TRAMP', foodItemId: 'bread' });
    expect(feedBread1.ok).toBe(true);
    const ev2 = feedBread1.events.find((e) => e.type === 'TRAMP_FED');
    expect(ev2 && ev2.type === 'TRAMP_FED' ? ev2.dialog : '').toContain('谢谢你');
    expect(engine.getViewModel().places.find((p) => p.placeId === 'town')?.unlocked).toBe(false);

    // Feed 3rd bread (+15 -> total 50 >= 50 -> final dialog + unlocks Silverbrook Town!)
    const feedBread2 = engine.dispatch({ type: 'FEED_TRAMP', foodItemId: 'bread' });
    expect(feedBread2.ok).toBe(true);
    const ev3 = feedBread2.events.find((e) => e.type === 'TRAMP_FED');
    expect(ev3 && ev3.type === 'TRAMP_FED' ? ev3.unlockedTown : false).toBe(true);
    expect(ev3 && ev3.type === 'TRAMP_FED' ? ev3.dialog : '').toContain('太感谢了');
    expect(engine.getViewModel().places.find((p) => p.placeId === 'town')?.unlocked).toBe(true);
  });

  it('Scenario AR (P0 Regression): Combat victory or flee restores pre-battle scene (forest or dungeon) instead of teleporting home', () => {
    const catalog = createClassicCatalog();

    // 1. Wilderness (forest) combat victory & flee stay in forest (and victory loot stages into groundLoot)
    const base = createInitialWorldState(20270204, catalog);
    const strong = {
      ...base,
      player: { ...base.player, skills: { fighter: 5, melee: 5 } },
    };
    const forestEngine = createGameEngine({ catalog, initialState: strong });
    expect(forestEngine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' }).ok).toBe(true);
    expect(forestEngine.dispatch({ type: 'HUNT', placeId: 'forest' }).ok).toBe(true);
    expect(forestEngine.getState().scene.current).toBe('battle');

    for (let i = 0; i < 10 && forestEngine.getState().battle.active; i++) {
      forestEngine.dispatch({ type: 'COMBAT_ACTION', action: 'attack' });
    }
    expect(forestEngine.getState().battle.active).toBe(false);
    expect(forestEngine.getState().scene.current).toBe('place');
    expect(forestEngine.getState().scene.placeId).toBe('forest');

    // Fleeing in forest also stays in forest
    expect(forestEngine.dispatch({ type: 'HUNT', placeId: 'forest' }).ok).toBe(true);
    for (let i = 0; i < 10 && forestEngine.getState().battle.active; i++) {
      forestEngine.dispatch({ type: 'COMBAT_ACTION', action: 'flee' });
    }
    expect(forestEngine.getState().battle.active).toBe(false);
    expect(forestEngine.getState().scene.current).toBe('place');
    expect(forestEngine.getState().scene.placeId).toBe('forest');

    // 2. Dungeon combat flee/victory restores exact dungeon floor & room instead of teleporting home
    const inDungeon = {
      ...strong,
      scene: { current: 'dungeon' as const, placeId: null, activeEventId: null },
      dungeon: { stairCount: 2, roomCount: 3, deepest: 2 },
    };
    const dungeonEngine = createGameEngine({ catalog, initialState: inDungeon });
    expect(dungeonEngine.dispatch({ type: 'START_COMBAT', monsterId: 'skeleton', forcedPrefixId: null }).ok).toBe(true);
    for (let i = 0; i < 10 && dungeonEngine.getState().battle.active; i++) {
      dungeonEngine.dispatch({ type: 'COMBAT_ACTION', action: 'attack' });
    }
    expect(dungeonEngine.getState().battle.active).toBe(false);
    expect(dungeonEngine.getState().scene.current).toBe('dungeon');
    expect(dungeonEngine.getState().dungeon.stairCount).toBe(2);
    expect(dungeonEngine.getState().dungeon.roomCount).toBe(3);
  });
});
