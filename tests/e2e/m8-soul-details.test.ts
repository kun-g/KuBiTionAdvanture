import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createInitialWorldState } from '@kubition/domain';

describe('M8 Soul Details Black-Box Acceptance', () => {
  it('Scenario AC: Faction mutual exclusion grants exclusive skill/supplies and locks out opposite faction', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261225 });

    const joinIce = engine.dispatch({ type: 'CHOOSE_FACTION', factionId: 'ice' });
    expect(joinIce.ok).toBe(true);
    expect(joinIce.events.some((e) => e.type === 'FACTION_CHOSEN' && e.factionId === 'ice' && e.lockedFactionId === 'fire')).toBe(true);

    const st = engine.getState();
    expect(st.faction?.choice).toBe('ice');
    expect(st.player.skills.blood).toBeGreaterThanOrEqual(1);
    expect(st.containers.bag?.items.iceBumb).toBe(20);
    expect(st.events.fireTownEvent?.experienced).toBe(true);

    // Opposite faction is permanently locked out in this generation
    const joinFire = engine.dispatch({ type: 'CHOOSE_FACTION', factionId: 'fire' });
    expect(joinFire.ok).toBe(false);
    expect(joinFire.errorCode).toBe('FACTION_ALREADY_CHOSEN');
  });

  it('Scenario AD: Dynamic weather transitions deterministically and shifts env/body temperature', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20261226, catalog, { startSeason: 'autumn' });
    const coldSeedState = {
      ...base,
      weather: { type: 'cold_snap' as const, label: '寒潮', tempDelta: -8, sanDeltaPerHour: 0.5, remainingHours: 12 },
    };
    const clearEngine = createGameEngine({ catalog, initialState: base });
    const coldEngine = createGameEngine({ catalog, initialState: coldSeedState });

    const clearTemp = clearEngine.getViewModel().clock.envTemp;
    const coldTemp = coldEngine.getViewModel().clock.envTemp;
    expect(coldTemp).toBe(clearTemp - 8);
    expect(coldEngine.getViewModel().clock.weather.label).toBe('寒潮');

    // Advancing time past remainingHours triggers WEATHER_CHANGED deterministically
    let sawWeatherChange = false;
    for (let i = 0; i < 6; i++) {
      const res = clearEngine.dispatch({ type: 'SLEEP', hours: 6 });
      if (res.events.some((e) => e.type === 'WEATHER_CHANGED')) {
        sawWeatherChange = true;
        break;
      }
    }
    expect(sawWeatherChange).toBe(true);
  });

  it('Scenario AE: Quick weapon hotbar lets player fire ranged & melee weapons directly in combat without swapping bags', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20261227, catalog);
    const ready = {
      ...base,
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: { ...base.containers.bag!.items, bow: 1, arrow: 5, axe: 1 },
        },
      },
    };
    const engine = createGameEngine({ catalog, initialState: ready });

    const pin = engine.dispatch({ type: 'SET_QUICK_WEAPONS', weaponIds: ['bow', 'axe'] });
    expect(pin.ok).toBe(true);
    expect(engine.getState().player.quickWeapons).toEqual(['bow', 'axe']);

    // Start combat with skeletonShooter (20m) while axe is equipped, then fire bow directly via weaponId!
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: 'skeletonShooter', forcedPrefixId: null }).ok).toBe(true);
    expect(engine.getState().player.equip.weapon).toBe('axe');

    const bowStrike = engine.dispatch({ type: 'COMBAT_ACTION', action: 'attack', weaponId: 'bow' });
    expect(bowStrike.ok).toBe(true);
    expect(bowStrike.events.some((e) => e.type === 'COMBAT_HIT' && e.actor === 'player')).toBe(true);
    expect(engine.getState().containers.bag?.items.arrow).toBe(4);
    expect(engine.getState().player.equip.weapon).toBe('bow');
  });

  it('Scenario AF: Silverbrook thief heist requires evilBook, yields loot on success or triggers guard ambush on failure', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20261228, catalog);
    const inTownNoBook = {
      ...base,
      scene: { current: 'place' as const, placeId: 'town', activeEventId: null },
    };
    const engineNoBook = createGameEngine({ catalog, initialState: inTownNoBook });
    const blocked = engineNoBook.dispatch({ type: 'ATTEMPT_THEFT' });
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('THEFT_ITEM_REQUIRED');

    // With evilBook + high agile/lucky -> guaranteed success path
    const inTownWithBook = {
      ...inTownNoBook,
      player: { ...inTownNoBook.player, skills: { agile: 6, lucky: 6 } },
      containers: {
        ...inTownNoBook.containers,
        bag: { ...inTownNoBook.containers.bag!, items: { ...inTownNoBook.containers.bag!.items, evilBook: 1 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: inTownWithBook });
    expect(engine.getViewModel().thief.canAttempt).toBe(true);

    const heist = engine.dispatch({ type: 'ATTEMPT_THEFT' });
    expect(heist.ok).toBe(true);
    const resolved = heist.events.find((e) => e.type === 'THEFT_RESOLVED');
    expect(resolved).toBeDefined();
    expect(engine.getState().player.cooldowns.thief).toBeGreaterThan(0);

    // Cooldown prevents immediate repeat
    const repeat = engine.dispatch({ type: 'ATTEMPT_THEFT' });
    expect(repeat.ok).toBe(false);
    expect(repeat.errorCode).toBe('THEFT_ON_COOLDOWN');
  });

  it('Scenario AG: Security box protects marked items from robber raids while unprotected items can still be stolen', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20261229, catalog);
    const stocked = {
      ...base,
      robber: { active: false, cooldownDays: 1 },
      containers: {
        ...base.containers,
        bigBox: {
          ...base.containers.bigBox!,
          items: { gold: 20, wood: 20 },
        },
      },
    };
    const engine = createGameEngine({ catalog, initialState: stocked });

    // Protect 'gold' in the security box (leave 'wood' unprotected)
    const lock = engine.dispatch({ type: 'TOGGLE_SECURITY_ITEM', itemId: 'gold' });
    expect(lock.ok).toBe(true);
    expect(engine.getState().protectedItems).toEqual(['gold']);

    // Advance 24h to trigger daily robber check
    expect(engine.dispatch({ type: 'SLEEP', hours: 10 }).ok).toBe(true);
    const raidRes = engine.dispatch({ type: 'SLEEP', hours: 10 });
    expect(raidRes.ok).toBe(true);
    const raidEvent = raidRes.events.find((e) => e.type === 'ROBBER_RAIDED');
    expect(raidEvent).toBeDefined();

    // Protected gold is 100% intact, while unprotected wood was stolen!
    expect(engine.getState().containers.bigBox?.items.gold).toBe(20);
    expect(engine.getState().containers.bigBox?.items.wood).toBeLessThan(20);
  });
});
