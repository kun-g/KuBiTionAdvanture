import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';

describe('M3 Deep Classic Gameplay Parity (Dungeon, Events, Studio)', () => {
  it('Scenario E: 16-floor dungeon exploration, combat/loot rolls, stair descent, and exit', () => {
    const catalog = createClassicCatalog();
    expect(catalog.listDungeonFloors().length).toBe(16);

    const engine = createGameEngine({ catalog, seed: 20261207 });
    const enter = engine.dispatch({ type: 'DUNGEON_STEP', action: 'enter' });
    expect(enter.ok).toBe(true);
    expect(engine.getViewModel().dungeon.active).toBe(true);
    expect(engine.getViewModel().dungeon.stairCount).toBe(1);

    // Step through rooms until we observe either combat or loot cleanly
    let sawCombatOrLoot = false;
    for (let i = 0; i < 4; i++) {
      const step = engine.dispatch({ type: 'DUNGEON_STEP', action: 'next_room' });
      expect(step.ok).toBe(true);
      if (step.events.some((e) => e.type === 'COMBAT_STARTED' || e.type === 'DUNGEON_LOOT_FOUND')) {
        sawCombatOrLoot = true;
      }
      if (engine.getState().battle.active) {
        engine.dispatch({ type: 'COMBAT_ACTION', action: 'flee' });
        engine.dispatch({ type: 'DUNGEON_STEP', action: 'enter' });
      }
    }
    expect(sawCombatOrLoot).toBe(true);

    // Descend stairs & verify deepest updates
    const descend = engine.dispatch({ type: 'DUNGEON_STEP', action: 'next_stair' });
    expect(descend.ok).toBe(true);
    expect(engine.getViewModel().dungeon.stairCount).toBe(2);
    expect(engine.getViewModel().dungeon.deepest).toBe(2);

    // Leave dungeon cleanly back to camp
    const leave = engine.dispatch({ type: 'DUNGEON_STEP', action: 'leave' });
    expect(leave.ok).toBe(true);
    expect(engine.getViewModel().dungeon.active).toBe(false);
    expect(engine.getViewModel().scene.current).toBe('home');
  });

  it('Scenario F: 68 NPC/mechanism events enforce prerequisite chains & item requirements', () => {
    const catalog = createClassicCatalog();
    expect(catalog.listEventIds().length).toBe(68);

    const engine = createGameEngine({ catalog, seed: 77 });
    // part_1 requires traces_1 to be experienced first
    const locked = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: 'part_1' });
    expect(locked.ok).toBe(false);
    expect(locked.errorCode).toBe('EVENT_PREREQUISITE_LOCKED');

    // traces_1 requires 3 traces — fails when missing
    const noItems = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: 'traces_1' });
    expect(noItems.ok).toBe(false);
    expect(noItems.errorCode).toBe('INSUFFICIENT_ITEMS');

    // Load a state where player collected 3 traces and 1 part_1
    const base = engine.getState();
    engine.loadState({
      ...base,
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: { ...base.containers.bag!.items, traces: 3, part_1: 1 },
        },
      },
    });

    const ok1 = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: 'traces_1' });
    expect(ok1.ok).toBe(true);
    expect(ok1.events.some((e) => e.type === 'EVENT_RESOLVED')).toBe(true);

    // Duplicate resolution rejected
    const dup = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: 'traces_1' });
    expect(dup.ok).toBe(false);
    expect(dup.errorCode).toBe('EVENT_ALREADY_RESOLVED');

    // Now part_1 is unlocked and succeeds!
    const ok2 = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: 'part_1' });
    expect(ok2.ok).toBe(true);
  });

  it('Scenario G: Studio ViewModel projects all 5 stations & enforces building/science/amount rules', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 101 });
    const vm = engine.getViewModel();

    expect(vm.studio.make.length).toBe(60);
    expect(vm.studio.alchemy.length).toBe(12);
    expect(vm.studio.science.length).toBe(74);
    expect(vm.studio.magic.length).toBe(33);
    expect(vm.studio.cook.length).toBeGreaterThan(0);

    // Researching 'tool' requires makeTable building first
    const blockedSci = engine.dispatch({ type: 'RESEARCH_SCIENCE', scienceId: 'tool' });
    expect(blockedSci.ok).toBe(false);
    expect(blockedSci.errorCode).toBe('BUILDING_LOCKED');

    // Give materials, build makeTable, research 'tool', then craft 'stick'
    const s = engine.getState();
    engine.loadState({
      ...s,
      containers: {
        ...s.containers,
        bag: { ...s.containers.bag!, items: { ...s.containers.bag!.items, wood: 20, jellyfish: 1 } },
      },
      events: { gulf: { experienced: true } },
    });

    expect(engine.dispatch({ type: 'BUILD_OR_UPGRADE', buildingId: 'makeTable' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'RESEARCH_SCIENCE', scienceId: 'tool' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'CRAFT_ITEM', station: 'make', recipeId: 'stick', count: 1 }).ok).toBe(true);
    expect(engine.getState().containers.bag?.items.stick).toBe(1);

    // Alchemy 'water' yields amount=5 from 1 jellyfish
    const waterBefore = engine.getState().containers.bag?.items.water ?? 0;
    expect(engine.dispatch({ type: 'CRAFT_ITEM', station: 'alchemy', recipeId: 'water', count: 1 }).ok).toBe(true);
    expect(engine.getState().containers.bag?.items.water).toBe(waterBefore + 5);
  });
});
