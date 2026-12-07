import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '../../packages/content-classic/src/index.js';
import { createGameEngine } from '../../packages/application/src/index.js';
import {
  advanceTime,
  computePassiveBonuses,
  computeSingleWeaponDamage,
  createInitialWorldState,
  describeBodyTemperature,
  getCombatActionPreview,
  getTimeInNight,
} from '../../packages/domain/src/index.js';

describe('M19: 1:1 Core Survival & Combat Formula Calibration (legacy/src/main.js)', () => {
  it('Scenario M19-1: 0-centered gradual temperature model & exact cold/heat penalties without extra direct cold HP drain', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270801, catalog);
    expect(base.player.vitals.temp).toBe(0);
    expect(describeBodyTemperature(0).id).toBe('nice');
    expect(describeBodyTemperature(-25).id).toBe('cold');
    expect(describeBodyTemperature(25).id).toBe('hot');

    // Cold (-30 target, starting at -25, 2h -> half-step = -27 -> ps -= ceil(2 * 7 / 10) = 2, HP untouched when ps >= 0!)
    const coldState = {
      ...base,
      season: 'winter' as const,
      player: {
        ...base.player,
        vitals: { ...base.player.vitals, hp: 100, ps: 50, full: 90, moist: 90, san: 90, temp: -25 },
      },
    };
    const coldRes = advanceTime(coldState, 2, catalog, { tempOverride: -30 });
    expect(coldRes.nextState.player.vitals.temp).toBe(-29);
    expect(coldRes.nextState.player.vitals.ps).toBe(48); // 50 - ceil(2 * 7 / 10) = 48
    expect(coldRes.nextState.player.vitals.hp).toBe(100); // NO direct cold HP drain while ps > 0!

    // Cold with low ps=1 -> ps overflows to negative -> converts overflow to HP loss & clamps ps to 0
    const coldOverflow = {
      ...coldState,
      player: {
        ...coldState.player,
        vitals: { ...coldState.player.vitals, hp: 100, ps: 1, temp: -25 },
      },
    };
    const overRes = advanceTime(coldOverflow, 2, catalog, { tempOverride: -30 });
    expect(overRes.nextState.player.vitals.ps).toBe(0);
    expect(overRes.nextState.player.vitals.hp).toBe(99); // 1 - 2 = -1 -> hp -= 1

    // Heat (+30 target, starting at +25, 2h -> half-step = +27 -> moist -= ceil(2 * 7 / 10) = 2 extra + 2 base = 4)
    const hotState = {
      ...base,
      season: 'summer' as const,
      player: {
        ...base.player,
        vitals: { ...base.player.vitals, hp: 100, ps: 90, full: 90, moist: 90, san: 90, temp: 25 },
      },
    };
    const hotRes = advanceTime(hotState, 2, catalog, { tempOverride: 30 });
    expect(hotRes.nextState.player.vitals.temp).toBe(29);
    expect(hotRes.nextState.player.vitals.moist).toBe(86); // 90 - 2 (heat) - 2 (base) = 86
  });

  it('Scenario M19-2: Exact wilderness night overlap getTimeInNight(from, to) drives SAN decay without extra weather SAN drain', () => {
    const catalog = createClassicCatalog();
    // NIGHT_BEGIN = 22, NIGHT_END = 2
    expect(getTimeInNight(10, 14, catalog)).toBe(0);
    expect(getTimeInNight(21, 23, catalog)).toBe(1);
    expect(getTimeInNight(23, 27, catalog)).toBe(3); // 23..24 (1h) + 0..2 (2h) = 3h
    expect(getTimeInNight(20, 22, catalog)).toBe(0);

    const base = createInitialWorldState(20270802, catalog);
    // In wilderness from 21:00 to 23:00 (2h total, only 1h inside night!) with stormy weather
    const wildCrossNight = {
      ...base,
      scene: { current: 'place' as const, placeId: 'forest', activeEventId: null },
      time: { day: 1, hour: 21 },
      weather: { type: 'rain' as const, label: '暴雨', tempDelta: -5, sanDeltaPerHour: 0.8, remainingHours: 10 },
      player: {
        ...base.player,
        vitals: { hp: 70, full: 72, moist: 72, ps: 70, san: 70, temp: 0 },
      },
    };
    const res = advanceTime(wildCrossNight, 2, catalog, { tempOverride: 0 });
    // Night SAN decay = 3 * 1h = 3 (NOT 3 * 2h = 6, and NO 0.8 * 2 weather SAN drain!)
    // Total state sum ~= (70+70+70+70+67+100)/600 = 0.745 -> dynamic san += +0.045 -> ~67.05
    expect(res.nextState.player.vitals.san).toBeGreaterThan(66.5);
    expect(res.nextState.player.vitals.san).toBeLessThan(67.5);
  });

  it('Scenario M19-3: Holistic totalState recovers SAN when well-fed/healthy, and equipped `rec` items restore vitals per hour', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270803, catalog);

    // 1. Well-fed, healthy, comfortable at home -> totalState > 0.7 -> SAN naturally recovers slightly
    const healthyAtHome = {
      ...base,
      time: { day: 1, hour: 10 },
      player: {
        ...base.player,
        vitals: { hp: 100, full: 100, moist: 100, ps: 100, san: 80, temp: 0 },
      },
    };
    const sanRes = advanceTime(healthyAtHome, 1, catalog, { tempOverride: 0 });
    // stateCurrentSum = 100+99+99+100+80+100 = 578 -> totalState = 578/600 = 0.9633 -> +0.2633 SAN
    expect(sanRes.nextState.player.vitals.san).toBeGreaterThan(80.2);

    // 2. Equipped `forceBelt` (rec: { ps: 4, full: -2 }) over 2h -> +8 ps, -4 extra full (-6 total)
    const withBelt = {
      ...base,
      time: { day: 1, hour: 10 },
      player: {
        ...base.player,
        equip: { ...base.player.equip, body: 'forceBelt' },
        vitals: { hp: 100, full: 90, moist: 90, ps: 50, san: 80, temp: 0 },
      },
    };
    const beltRes = advanceTime(withBelt, 2, catalog, { tempOverride: 0 });
    expect(beltRes.nextState.player.vitals.ps).toBe(58); // 50 + 4 * 2
    expect(beltRes.nextState.player.vitals.full).toBe(84); // 90 - 2*2 (rec) - 2*1 (base)
  });

  it('Scenario M19-4: Special combat affixes (hpTo_magic, reiToAtk, reiToDmg, curse) match preview 1:1 & MAKE/COOK speed mul = 0.8', () => {
    const catalog = createClassicCatalog();
    expect(catalog.balance.MAKE_SPEED_MUL).toBe(0.8);
    expect(catalog.balance.COOK_SPEED_MUL).toBe(0.8);

    const base = createInitialWorldState(20270804, catalog);
    // Check passive makeSpeedMul / cookSpeedMul = 0.8^level
    const withSpeed = {
      ...base,
      player: { ...base.player, skills: { makeSpeed_1: 1 } },
      buildingUpgrades: { ...base.buildingUpgrades, cookerUpdate: ['pot_1'] },
    };
    const passives = computePassiveBonuses(withSpeed, catalog);
    expect(passives.makeSpeedMul).toBe(0.8);
    expect(passives.cookSpeedMul).toBe(0.8);

    // 1. curseSword (curse: 0.2 of monsterMaxHp) + forgetClaw (reiToAtk: 0.5 * generation) at generation=2
    const battleState = {
      ...base,
      generation: 2,
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { curseSword: 1, forgetClaw: 1, ghostArm: 1, vanity: 1 } },
      },
      player: {
        ...base.player,
        equip: { weapon: null, neck: null, head: null, body: 'forgetClaw', foot: null, hand: 'curseSword' },
        vitals: { ...base.player.vitals, hp: 50, san: 100 },
      },
      battle: {
        active: true,
        monsterId: 'bossTest',
        monsterName: '测试巨兽',
        monsterHp: 500,
        monsterMaxHp: 500,
        monsterDamage: 10,
        monsterRange: 5,
        distance: 5,
        prefixId: null,
        returnScene: { current: 'home' as const, placeId: null },
      },
    };
    const swordDef = catalog.getItem('curseSword')!;
    const expectedBase = (swordDef.damage ?? 12) + 500 * (swordDef.curse ?? 0);
    const expectedDmg = Math.round(expectedBase * (1 + 0.5 * 2)); // reiToAtk: 0.5 * gen 2 = +100%
    const calcSword = computeSingleWeaponDamage(battleState, 'curseSword', catalog);
    expect(calcSword.damage).toBe(expectedDmg);

    // Preview & actual combat attack hit must be 100% identical
    const preview = getCombatActionPreview(battleState, catalog, ['curseSword']);
    expect(preview.weapons[0]!.playerDamage).toBe(expectedDmg);

    const engine = createGameEngine({ catalog, initialState: battleState });
    const atk = engine.dispatch({ type: 'COMBAT_ACTION', action: 'attack', weaponId: 'curseSword' });
    const hitEv = atk.events.find((e) => e.type === 'COMBAT_HIT' && e.actor === 'player');
    expect(hitEv && hitEv.type === 'COMBAT_HIT' ? hitEv.damage : -1).toBe(expectedDmg);

    // 2. ghostArm (hpTo_magic: 1) at 50% HP -> +0.5 magic buff; nightmare (reiToDmg: 200) at gen=2 -> +400 dmg
    const magicBattle = {
      ...battleState,
      player: {
        ...battleState.player,
        equip: { weapon: null, neck: null, head: null, body: 'ghostArm', foot: null, hand: 'vanity' },
      },
    };
    const nmDef = catalog.getItem('vanity')!;
    const nmBase = (nmDef.damage ?? 12) + (nmDef.reiToDmg ?? 0) * 2;
    const nmExpected = Math.round(nmBase * (1 + 1 * (1 - 50 / 100)));
    expect(computeSingleWeaponDamage(magicBattle, 'vanity', catalog).damage).toBe(nmExpected);
  });
});
