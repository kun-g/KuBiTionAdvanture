import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M4 P0 Progressive Unlock & Scene Isolation Black-Box Acceptance', () => {
  it('Scenario K: Day 1 at Camp strictly isolates actions, places, buildings, and world events', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261207 });
    const vm = engine.getViewModel();

    // 1. Scene is strictly 'home' (Camp)
    expect(vm.scene.current).toBe('home');
    expect(vm.scene.placeId).toBeNull();

    // 2. Camp actions NEVER expose remote resource collection, dungeon entry, or combat patrol
    const actionTypes = vm.availableActions.map((a) => a.command.type);
    expect(actionTypes).not.toContain('COLLECT_RESOURCE');
    expect(actionTypes).not.toContain('DUNGEON_STEP');
    expect(actionTypes).not.toContain('START_COMBAT');
    expect(vm.availableActions.some((a) => a.label.includes('银溪镇'))).toBe(false);
    expect(vm.dungeon.unlocked).toBe(false);

    // Direct remote collection from camp is rejected by domain
    const illegalCollect = engine.dispatch({ type: 'COLLECT_RESOURCE', placeId: 'town', resourceId: 'tree', times: 1 });
    expect(illegalCollect.ok).toBe(false);
    expect(illegalCollect.errorCode).toBe('NOT_AT_PLACE');

    // 3. Only initial places ('forest', 'river') are unlocked & marked 'new' with resource summary
    const unlockedPlaces = vm.places.filter((p) => p.unlocked);
    expect(unlockedPlaces.map((p) => p.placeId).sort()).toEqual(['forest', 'river']);
    for (const p of unlockedPlaces) {
      expect(p.isNew).toBe(true);
      expect(p.timeNeed).toBeGreaterThan(0);
      expect(p.resourceSummary.length).toBeGreaterThan(0);
    }

    // Locked places reject TRAVEL_TO
    for (const lockedId of ['town', 'upgradePlace', 'robberPlace', 'den', 'dunguen']) {
      const res = engine.dispatch({ type: 'TRAVEL_TO', placeId: lockedId });
      expect(res.ok, `Locked place ${lockedId} should reject travel`).toBe(false);
      expect(res.errorCode).toBe('PLACE_LOCKED');
    }

    // 4. World events are strictly gated: 0 events exposed at Camp on Day 1
    expect(vm.events.length).toBe(0);
    expect(vm.eventStats.total).toBe(68);
    expect(vm.eventStats.completed).toBe(0);

    // 5. Buildings are progressively gated & expose full cost/desc/time metadata
    const unlockedBuildingIds = vm.camp.filter((b) => b.unlocked).map((b) => b.buildingId).sort();
    expect(unlockedBuildingIds).toEqual(['bigBox', 'cooker', 'makeTable', 'scienceTable', 'sleepPlace']);
    const makeTable = vm.camp.find((b) => b.buildingId === 'makeTable')!;
    expect(makeTable.desc.length).toBeGreaterThan(0);
    expect(makeTable.timeNeed).toBe(4);
    expect(makeTable.requirements).toEqual([{ itemId: 'wood', name: '木头', need: 8, have: 0 }]);

    const alchemy = vm.camp.find((b) => b.buildingId === 'alchemyTable')!;
    expect(alchemy.unlocked).toBe(false);
    const blockedBuild = engine.dispatch({ type: 'BUILD_OR_UPGRADE', buildingId: 'alchemyTable' });
    expect(blockedBuild.ok).toBe(false);
    expect(blockedBuild.errorCode).toBe('BUILDING_PREREQUISITE_LOCKED');
  });

  it('Scenario L: Traveling, resolving events, and building progressively unlock places, events, buildings, and dungeon', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261207 });

    // 1. Travel to forest -> only forest resources & forest's 'tramp' event appear
    const goForest = engine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' });
    expect(goForest.ok).toBe(true);
    const forestVm = engine.getViewModel();
    expect(forestVm.places.find((p) => p.placeId === 'forest')?.isNew).toBe(false);
    const collectActions = forestVm.availableActions.filter((a) => a.command.type === 'COLLECT_RESOURCE');
    expect(collectActions.length).toBe(3);
    expect(collectActions.every((a) => a.command.type === 'COLLECT_RESOURCE' && a.command.placeId === 'forest')).toBe(true);
    expect(forestVm.events.map((e) => e.eventId)).toEqual(['tramp']);

    // 2. Feeding 'tramp' via dedicated FEED_TRAMP unlocks 'town' (银溪镇)
    const stT = engine.getState();
    engine.loadState({
      ...stT,
      containers: { ...stT.containers, bag: { ...stT.containers.bag!, items: { ...stT.containers.bag!.items, bread: 4 } } },
    });
    for (let i = 0; i < 4; i++) {
      expect(engine.dispatch({ type: 'FEED_TRAMP', foodItemId: 'bread' }).ok).toBe(true);
    }
    const afterTramp = engine.getViewModel();
    expect(afterTramp.places.find((p) => p.placeId === 'town')?.unlocked).toBe(true);
    expect(engine.dispatch({ type: 'TRAVEL_TO', placeId: 'town' }).ok).toBe(true);

    // 3. Building makeTable unlocks mid-tier camp buildings (alchemyTable, magicTable, trap, well, farm, toilet)
    engine.dispatch({ type: 'RETURN_HOME' });
    const base = engine.getState();
    engine.loadState({
      ...base,
      containers: {
        ...base.containers,
        bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, wood: 20 } },
      },
    });
    expect(engine.dispatch({ type: 'BUILD_OR_UPGRADE', buildingId: 'makeTable' }).ok).toBe(true);
    const afterBench = engine.getViewModel();
    expect(afterBench.camp.find((b) => b.buildingId === 'alchemyTable')?.unlocked).toBe(true);
    expect(afterBench.camp.find((b) => b.buildingId === 'trap')?.unlocked).toBe(true);

    // 4. Unlocking map_4 unlocks 'dunguen' and exposes dungeon entry ONLY when standing at 'dunguen'
    const s2 = engine.getState();
    engine.loadState({
      ...s2,
      events: { ...s2.events, map_4: { experienced: true } },
    });
    const homeWithMap4 = engine.getViewModel();
    expect(homeWithMap4.dungeon.unlocked).toBe(true);
    expect(homeWithMap4.availableActions.some((a) => a.command.type === 'DUNGEON_STEP')).toBe(false);

    expect(engine.dispatch({ type: 'TRAVEL_TO', placeId: 'dunguen' }).ok).toBe(true);
    const atDungeonGate = engine.getViewModel();
    expect(atDungeonGate.availableActions.some((a) => a.command.type === 'DUNGEON_STEP')).toBe(true);
  });

  it('Scenario M: Camp visual manifest defines 7 non-overlapping transparent PNG slots', () => {
    const manifest = createClassicArtManifest();
    const slotIds = ['sleepPlace', 'alchemyTable', 'trap', 'scienceTable', 'makeTable', 'magicTable', 'bigBox'];
    const coords = slotIds.map((id, i) => {
      expect(manifest.hasBuildingSlot(id)).toBe(true);
      const vis = manifest.resolveBuilding(id, i);
      expect(vis.spriteUrl?.endsWith('.png')).toBe(true);
      return { id, x: vis.x, y: vis.y };
    });
    expect(manifest.hasBuildingSlot('build')).toBe(false);

    // Ensure minimum center-to-center distance >= 95px between every pair of camp slots
    for (let i = 0; i < coords.length; i++) {
      for (let j = i + 1; j < coords.length; j++) {
        const dx = coords[i]!.x - coords[j]!.x;
        const dy = coords[i]!.y - coords[j]!.y;
        const dist = Math.hypot(dx, dy);
        expect(dist, `Slots ${coords[i]!.id} and ${coords[j]!.id} overlap (dist=${dist.toFixed(1)})`).toBeGreaterThanOrEqual(95);
      }
    }
  });
});
