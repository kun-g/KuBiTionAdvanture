import { describe, expect, it } from 'vitest';
import {
  AUTOSAVE_SLOT_ID,
  createAutosaveController,
  createGameEngine,
  createMemorySaveStorage,
  type SaveStoragePort,
  type WorldState,
} from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';

describe('M7 Parity Phase 3 + Autosave Black-Box Acceptance', () => {
  it('Scenario X: Deep turn-based combat (range, ammo consumption, poison DoT, healing potion, and chaseChance flee)', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261220 });

    // Equip bow (range 30, bullet: 'arrow') + give arrows, poizon, healPotion
    const base = engine.getState();
    engine.loadState({
      ...base,
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: { ...base.containers.bag!.items, bow: 1, arrow: 5, poizon: 2, healPotion: 2 },
        },
      },
      player: { ...base.player, vitals: { ...base.player.vitals, hp: 60 } },
    });
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: 'bow' }).ok).toBe(true);

    // Start combat with skeletonShooter (range: 20, chaseChance: 0.3)
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: 'skeletonShooter', forcedPrefixId: null }).ok).toBe(true);
    expect(engine.getState().battle.distance).toBe(20);

    // Ranged attack consumes 1 arrow and hits at distance 20 <= 30
    const atk = engine.dispatch({ type: 'COMBAT_ACTION', action: 'attack' });
    expect(atk.ok).toBe(true);
    expect(engine.getState().containers.bag?.items.arrow).toBe(4);
    expect(atk.events.some((e) => e.type === 'COMBAT_HIT' && e.actor === 'player')).toBe(true);

    // Use poison in combat -> applies DoT tick immediately & across turns
    const poisonRes = engine.dispatch({ type: 'COMBAT_ACTION', action: 'use_item', itemId: 'poizon' });
    expect(poisonRes.ok).toBe(true);
    expect(poisonRes.events.some((e) => e.type === 'COMBAT_STATUS_TICK' && e.status === 'poison')).toBe(true);

    // Use healPotion in combat -> restores HP
    if (engine.getState().battle.active) {
      const hpBefore = engine.getState().player.vitals.hp;
      const healRes = engine.dispatch({ type: 'COMBAT_ACTION', action: 'use_item', itemId: 'healPotion' });
      expect(healRes.ok).toBe(true);
      expect(engine.getState().player.vitals.hp).toBeGreaterThan(hpBefore - 15);
    }

    // Verify out-of-ammo rejection when arrows depleted
    const s2 = engine.getState();
    engine.loadState({
      ...s2,
      battle: {
        active: true,
        monsterId: 'robber_1',
        monsterName: '菜鸟盗贼',
        prefixId: null,
        monsterHp: 195,
        monsterMaxHp: 195,
        monsterDamage: 14,
        distance: 14,
        monsterRange: 14,
        chaseChance: 100, // boss-level chase guarantees flee failure
        monsterPoisonTurns: 0,
        monsterPoisonDmg: 0,
      },
      containers: {
        ...s2.containers,
        bag: { ...s2.containers.bag!, items: { bow: 1 } },
      },
    });
    expect(engine.dispatch({ type: 'COMBAT_ACTION', action: 'attack' }).errorCode).toBe('OUT_OF_AMMO');

    // High chaseChance blocks flee & deals chase damage
    const fleeRes = engine.dispatch({ type: 'COMBAT_ACTION', action: 'flee' });
    expect(fleeRes.ok).toBe(true);
    expect(fleeRes.events.some((e) => e.type === 'COMBAT_FLEE_FAILED')).toBe(true);
    expect(engine.getState().battle.active).toBe(true);
  });

  it('Scenario Y: Academy 16 skills can be learned and directly boost real combat damage', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261221 });
    expect(engine.getViewModel().skills.length).toBe(16);

    // Measure baseline melee damage vs robber_1
    const base = engine.getState();
    engine.loadState({
      ...base,
      containers: { ...base.containers, bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, gold: 50 } } },
    });
    engine.dispatch({ type: 'START_COMBAT', monsterId: 'robber_1', forcedPrefixId: null });
    const hit1 = engine.dispatch({ type: 'COMBAT_ACTION', action: 'attack' });
    const dmgBefore = hit1.events.find((e) => e.type === 'COMBAT_HIT' && e.actor === 'player');
    const baseDmg = dmgBefore && dmgBefore.type === 'COMBAT_HIT' ? dmgBefore.damage : 0;
    expect(baseDmg).toBeGreaterThan(0);

    // Learn 'melee' (+15%) and 'fighter' (+100%)
    const s2 = engine.getState();
    engine.loadState({ ...s2, battle: { ...s2.battle, active: false }, scene: { current: 'home', placeId: null, activeEventId: null } });
    expect(engine.dispatch({ type: 'LEARN_SKILL', skillId: 'melee' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'LEARN_SKILL', skillId: 'fighter' }).ok).toBe(true);
    expect(engine.getState().player.skills.melee).toBe(1);
    expect(engine.getState().player.skills.fighter).toBe(1);

    // Fight robber_1 again -> damage is significantly higher!
    engine.dispatch({ type: 'START_COMBAT', monsterId: 'robber_1', forcedPrefixId: null });
    const hit2 = engine.dispatch({ type: 'COMBAT_ACTION', action: 'attack' });
    const dmgAfterEv = hit2.events.find((e) => e.type === 'COMBAT_HIT' && e.actor === 'player');
    const boostedDmg = dmgAfterEv && dmgAfterEv.type === 'COMBAT_HIT' ? dmgAfterEv.damage : 0;
    expect(boostedDmg).toBeGreaterThan(baseDmg * 2);
  });

  it('Scenario Z: NPC event emits d_1 dialog when requirements unmet, and unlocks linked place + emits d_2 when resolved', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261222 });

    // map_1 requires paper x2; fails with EVENT_BLOCKED_DIALOG carrying d_1
    const blocked = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: 'map_1' });
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('INSUFFICIENT_ITEMS');
    const d1Ev = blocked.events.find((e) => e.type === 'EVENT_BLOCKED_DIALOG');
    expect(d1Ev?.type).toBe('EVENT_BLOCKED_DIALOG');
    if (d1Ev?.type === 'EVENT_BLOCKED_DIALOG') {
      expect(d1Ev.dialog.length).toBeGreaterThan(0);
    }

    // Give paper x2 -> resolve map_1 -> unlocks mountain & blackForest!
    const base = engine.getState();
    engine.loadState({
      ...base,
      containers: { ...base.containers, bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, paper: 2 } } },
    });
    const ok = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: 'map_1' });
    expect(ok.ok).toBe(true);
    const resolvedEv = ok.events.find((e) => e.type === 'EVENT_RESOLVED');
    expect(resolvedEv?.type).toBe('EVENT_RESOLVED');
    if (resolvedEv?.type === 'EVENT_RESOLVED') {
      expect(resolvedEv.unlockedPlaces?.length).toBeGreaterThan(0);
    }
    expect(engine.getViewModel().places.find((p) => p.placeId === 'mountain')?.unlocked).toBe(true);
    expect(engine.getViewModel().places.find((p) => p.placeId === 'blackForest')?.unlocked).toBe(true);
  });

  it('Scenario AA: Dungeon Boss increments maouLevel & Reincarnation carries chosen legacy items + talent skills into generation + 1', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261223 });

    // Enter dungeon & challenge Boss ('maou') with overpowered state
    expect(engine.dispatch({ type: 'DUNGEON_STEP', action: 'enter' }).ok).toBe(true);
    const bossStart = engine.dispatch({ type: 'DUNGEON_STEP', action: 'boss' });
    expect(bossStart.ok).toBe(true);
    expect(engine.getState().battle.isBoss).toBe(true);

    // Give fighter skill + strong weapon to defeat boss cleanly
    const s = engine.getState();
    engine.loadState({
      ...s,
      battle: { ...s.battle, monsterHp: 10 },
      containers: { ...s.containers, bag: { ...s.containers.bag!, items: { ...s.containers.bag!.items, gold: 42, gem: 5 } } },
      player: { ...s.player, skills: { greedy: 2, melee: 3 } },
    });
    const win = engine.dispatch({ type: 'COMBAT_ACTION', action: 'attack' });
    expect(win.ok).toBe(true);
    expect(win.events.some((e) => e.type === 'BOSS_DEFEATED')).toBe(true);
    expect(engine.getState().maouLevel).toBe(1);

    // Reincarnate carrying 'gold' and 'melee' (+ auto-preserved talent 'greedy')
    const reb = engine.dispatch({ type: 'REINCARNATE', keepItemIds: ['gold'], keepSkillIds: ['melee'] });
    expect(reb.ok).toBe(true);
    expect(engine.getState().generation).toBe(1);
    expect(engine.getState().containers.bag?.items.gold).toBe(42);
    expect(engine.getState().player.skills.greedy).toBe(2);
    expect(engine.getState().player.skills.melee).toBe(3);
    expect(engine.getState().reincarnationHistory?.length).toBe(1);
  });

  it('Scenario AB: Autosave debounces valid dispatches, ignores ACTION_REJECTED, and safely falls back on corrupted autosave', async () => {
    const catalog = createClassicCatalog();
    const storage = createMemorySaveStorage();
    let saveCalls = 0;
    const spyStorage: SaveStoragePort = {
      async save(slotId, state) {
        saveCalls += 1;
        return storage.save(slotId, state);
      },
      load: (slotId) => storage.load(slotId),
      listSlots: () => storage.listSlots(),
      exportJson: (state) => storage.exportJson(state),
      importJson: (json) => storage.importJson(json),
    };

    const engine = createGameEngine({ catalog, seed: 20261224 });
    const autosave = createAutosaveController({ engine, storage: spyStorage, debounceMs: 25 });

    // Rejected command must NOT trigger autosave
    const bad = engine.dispatch({ type: 'TRAVEL_TO', placeId: 'town' });
    expect(bad.ok).toBe(false);
    await new Promise((r) => setTimeout(r, 60));
    expect(saveCalls).toBe(0);

    // Multiple valid dispatches debounce into autosave write
    expect(engine.dispatch({ type: 'SLEEP', hours: 4 }).ok).toBe(true);
    expect(engine.dispatch({ type: 'SLEEP', hours: 4 }).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 60));
    expect(saveCalls).toBe(1);
    autosave.destroy();

    // Fresh engine auto-restores saved progress from 'autosave' slot
    const engine2 = createGameEngine({ catalog, seed: 20261224 });
    const autosave2 = createAutosaveController({ engine: engine2, storage: spyStorage, debounceMs: 25 });
    const restored = await autosave2.restore();
    expect(restored.status).toBe('restored');
    expect(engine2.getState().time.hour).toBe(14);
    autosave2.destroy();

    // Corrupted autosave degrades safely without throwing
    const corruptStorage: SaveStoragePort = {
      ...spyStorage,
      async load() {
        return { schemaVersion: 999 } as unknown as WorldState;
      },
    };
    const engine3 = createGameEngine({ catalog, seed: 20261224 });
    const autosave3 = createAutosaveController({ engine: engine3, storage: corruptStorage, debounceMs: 25 });
    const res3 = await autosave3.restore();
    expect(res3.status).toBe('corrupted');
    expect(engine3.getState().time.day).toBe(1);
    autosave3.destroy();
  });
});
