import { describe, expect, it } from 'vitest';
import {
  createGameEngine,
  createMemorySaveStorage,
  createPluginHost,
  type DomainEvent,
  type GameCommand,
  type GamePluginPort,
  type GameViewModel,
} from '@kubition/application';
import { createClassicCatalog, validateClassicBundle } from '@kubition/content-classic';

function runSurvivalScript(seed: number) {
  const catalog = createClassicCatalog();
  const engine = createGameEngine({ catalog, seed });
  const storage = createMemorySaveStorage();
  const allEvents: DomainEvent[] = [];

  const exec = (cmd: GameCommand) => {
    const res = engine.dispatch(cmd);
    expect(res.ok, `Command ${cmd.type} failed: ${res.errorCode}`).toBe(true);
    allEvents.push(...res.events);
    return res;
  };

  // 1. Travel & collect real resources across town and forest
  exec({ type: 'TRAVEL_TO', placeId: 'town' });
  exec({ type: 'COLLECT_RESOURCE', placeId: 'town', resourceId: 'tree', times: 2 });
  exec({ type: 'TRAVEL_TO', placeId: 'forest' });
  exec({ type: 'COLLECT_RESOURCE', placeId: 'forest', resourceId: 'tree', times: 3 });

  // 2. Return home, build workbench (makeTable requires 8 wood), craft knife/stick
  exec({ type: 'RETURN_HOME' });
  const woodCount = engine.getState().containers.bag?.items.wood ?? 0;
  if (woodCount < 8) {
    exec({ type: 'TRAVEL_TO', placeId: 'forest' });
    exec({ type: 'COLLECT_RESOURCE', placeId: 'forest', resourceId: 'tree', times: 3 });
    exec({ type: 'RETURN_HOME' });
  }
  exec({ type: 'BUILD_OR_UPGRADE', buildingId: 'makeTable' });
  expect(engine.getState().buildings.makeTable?.owned).toBe(true);

  // 3. Eat & drink to sustain vitals, advance time across day/night & season change
  exec({ type: 'USE_ITEM', itemId: 'bread' });
  exec({ type: 'USE_ITEM', itemId: 'water' });
  for (let i = 0; i < 6; i++) {
    exec({ type: 'SLEEP', hours: 6 });
  }

  // 4. Encounter & combat a classic monster, then flee or win
  exec({ type: 'START_COMBAT', monsterId: 'robber_1', forcedPrefixId: 'atk' });
  exec({ type: 'COMBAT_ACTION', action: 'attack' });
  exec({ type: 'COMBAT_ACTION', action: 'flee' });

  // 5. Export JSON save, re-import into a fresh engine, and continue
  const exported = storage.exportJson(engine.getState());
  const reimported = storage.importJson(exported);
  const engine2 = createGameEngine({ catalog, initialState: reimported });
  const postRes = engine2.dispatch({ type: 'SLEEP', hours: 4 });
  expect(postRes.ok).toBe(true);
  allEvents.push(...postRes.events);

  return { finalState: engine2.getState(), events: allEvents };
}

describe('M1 Black-Box Behavioral Acceptance', () => {
  it('Scenario A: fixed-seed survival loop + save/load produces 100% deterministic replay', () => {
    const run1 = runSurvivalScript(20261206);
    const run2 = runSurvivalScript(20261206);

    expect(run1.finalState.time.day).toBeGreaterThanOrEqual(2);
    expect(run1.events.some((e) => e.type === 'BUILDING_CHANGED')).toBe(true);
    expect(run1.events.some((e) => e.type === 'COMBAT_HIT')).toBe(true);
    expect(run1.events.some((e) => e.type === 'DURABILITY_CHANGED')).toBe(true);
    expect(JSON.stringify(run1.finalState)).toBe(JSON.stringify(run2.finalState));
    expect(JSON.stringify(run1.events)).toBe(JSON.stringify(run2.events));
  });

  it('Scenario B: affixed combat, starvation/dehydration death, and reincarnation increment generation', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 42 });

    // Start combat with 'atk' prefix (+40% damage)
    const start = engine.dispatch({ type: 'START_COMBAT', monsterId: 'robber_1', forcedPrefixId: 'atk' });
    expect(start.ok).toBe(true);
    expect(engine.getState().battle.monsterDamage).toBe(Math.round(14 * 1.4));

    // Fight until player dies from monster hits
    let died = false;
    for (let i = 0; i < 20; i++) {
      const turn = engine.dispatch({ type: 'COMBAT_ACTION', action: 'attack' });
      if (turn.events.some((e) => e.type === 'PLAYER_DIED')) {
        died = true;
        break;
      }
    }
    expect(died).toBe(true);
    expect(engine.getState().dead).toBe(true);

    // Non-reincarnate commands rejected while dead
    const blocked = engine.dispatch({ type: 'SLEEP', hours: 2 });
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('PLAYER_DEAD');

    // Reincarnate increments generation and resets vitals
    const rebirth = engine.dispatch({ type: 'REINCARNATE' });
    expect(rebirth.ok).toBe(true);
    expect(engine.getState().dead).toBe(false);
    expect(engine.getState().generation).toBe(1);
    expect(engine.getState().player.vitals.hp).toBe(100);
  });

  it('Scenario C: PluginHost hot-swaps renderers with zero state loss and zero listener leaks', async () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 99 });
    const host = createPluginHost(engine);

    let p1Ticks = 0;
    let p2Ticks = 0;
    let p2Snapshot: GameViewModel | null = null;

    const makeMockRenderer = (id: string, onTick: (vm: GameViewModel) => void): GamePluginPort => ({
      id,
      kind: 'renderer',
      mount(ctx) {
        onTick(ctx.getViewModel());
        ctx.subscribe((vm) => onTick(vm));
      },
      unmount() {},
    });

    await host.switchRenderer(makeMockRenderer('renderer-a', () => { p1Ticks++; }));
    engine.dispatch({ type: 'SLEEP', hours: 2 });
    expect(p1Ticks).toBe(2);

    // Hot-swap to renderer-b
    await host.switchRenderer(makeMockRenderer('renderer-b', (vm) => { p2Ticks++; p2Snapshot = vm; }));
    expect(host.getActiveRendererId()).toBe('renderer-b');
    engine.dispatch({ type: 'SLEEP', hours: 2 });

    // renderer-a must NOT receive events after unmount (zero leak)
    expect(p1Ticks).toBe(2);
    expect(p2Ticks).toBe(2);
    expect((p2Snapshot as GameViewModel | null)?.clock.hour).toBe(10);
  });

  it('Scenario D: negative cases fail fast without mutating WorldState', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 7 });
    const storage = createMemorySaveStorage();

    // 1. Insufficient materials craft is rejected atomically
    const before = JSON.stringify(engine.getState());
    const badCraft = engine.dispatch({ type: 'CRAFT_ITEM', station: 'make', recipeId: 'knife', count: 1 });
    expect(badCraft.ok).toBe(false);
    expect(badCraft.errorCode).toBe('INSUFFICIENT_MATERIALS');
    expect(JSON.stringify(engine.getState())).toBe(before);

    // 2. Corrupt or wrong-version save JSON throws fast
    expect(() => storage.importJson('{bad json')).toThrow('INVALID_SAVE_JSON');
    expect(() => storage.importJson(JSON.stringify({ schemaVersion: 999 }))).toThrow('UNSUPPORTED_SAVE_VERSION');

    // 3. Broken cross-reference in catalog bundle throws fast
    expect(() =>
      validateClassicBundle({
        items: { wood: { name: '木头', type: 'met' } },
        make: { ghostItem: { require: { nonexistent: 1 } } },
        alchemy: {},
        science: {},
        magic: {},
        places: {},
        buildings: {},
        monsters: {},
        prefixes: {},
        cook: [],
        balance: catalog.balance,
      })
    ).toThrow('INVALID_CATALOG_REF');
  });
});
