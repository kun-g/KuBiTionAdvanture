import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { TRAP_CYCLE_HOURS } from '@kubition/domain';
import { formatEventLog } from '../../packages/plugins/renderer-2d/src/hud/log-formatter.js';

function topUpVitals(engine: ReturnType<typeof createGameEngine>) {
  const s = engine.getState();
  engine.loadState({
    ...s,
    player: {
      ...s.player,
      vitals: { ...s.player.vitals, hp: 100, full: 100, moist: 100, ps: 100, san: 100, temp: 0 },
    },
  });
}

describe('M27: Trap / Farm / Alco facility parity, zero English IDs & science gate', () => {
  it('1. Displays Chinese names everywhere (slots, recipes, logs) with zero raw English ID leakage', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261227 });
    const base = engine.getState();
    engine.loadState({
      ...base,
      buildings: {
        ...base.buildings,
        trap: { owned: true, level: 1 },
        farm: { owned: true, level: 1 },
        alco: { owned: true, level: 1 },
      },
      player: {
        ...base.player,
        skills: { ...base.player.skills, antiRogue: 1 },
      },
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: {
            ...base.containers.bag!.items,
            fruit: 20,
            meat: 10,
            carrot: 10,
            gold: 5,
            teeth: 10,
            fertilizer: 10,
            seed: 20,
            water: 20,
            hoe: 1,
            wheat: 20,
          },
        },
      },
    });

    const vm0 = engine.getViewModel();
    const trapNames = Object.fromEntries(vm0.facilities.traps.recipes.map((r) => [r.trapId, r.name]));
    expect(trapNames.fruitTrap).toBe('浆果陷阱');
    expect(trapNames.meatTrap).toBe('生肉陷阱');
    expect(trapNames.carrotTrap).toBe('胡萝卜陷阱');
    expect(trapNames.vegTrap).toBe('生菜陷阱');
    expect(trapNames.seedTrap).toBe('种子陷阱');
    expect(trapNames.antiRogue).toBe('防盗陷阱');

    const setRes = engine.dispatch({ type: 'SET_TRAP', trapId: 'fruitTrap' });
    expect(setRes.ok).toBe(true);
    const plantRes = engine.dispatch({ type: 'PLANT_CROP', cropId: 'wheatCrop' });
    expect(plantRes.ok).toBe(true);
    const brewRes = engine.dispatch({ type: 'START_BREWING', recipeId: 'fruitAlco' });
    expect(brewRes.ok).toBe(true);

    const vm1 = engine.getViewModel();
    expect(vm1.facilities.traps.slots[0]!.trapName).toBe('浆果陷阱');
    expect(vm1.facilities.farm.slots[0]!.itemName).toBe('小麦');
    expect(vm1.facilities.alco.slots[0]!.itemName).toBe('果酒');

    // Logs must never leak English IDs
    const trapSetEv = setRes.events.find((e) => e.type === 'TRAP_SET')!;
    const farmPlantEv = plantRes.events.find((e) => e.type === 'FARM_PLANTED')!;
    const alcoStartEv = brewRes.events.find((e) => e.type === 'ALCO_STARTED')!;
    const trapLog = formatEventLog(trapSetEv, vm1.nameLookup)!.text;
    const farmLog = formatEventLog(farmPlantEv, vm1.nameLookup)!.text;
    const alcoLog = formatEventLog(alcoStartEv, vm1.nameLookup)!.text;

    expect(trapLog).toContain('浆果陷阱');
    expect(trapLog).not.toContain('fruitTrap');
    expect(farmLog).toContain('小麦');
    expect(farmLog).not.toContain('wheatCrop');
    expect(alcoLog).toContain('果酒');
    expect(alcoLog).not.toContain('fruitAlco');

    // Static check: Renderer2DView no longer renders raw s.trapId
    const rendererSrc = readFileSync(
      resolve(process.cwd(), 'packages/plugins/renderer-2d/src/hud/Renderer2DView.tsx'),
      'utf-8'
    );
    expect(rendererSrc).not.toContain('{s.trapId}');
  });

  it('2. Trap cycle never sticks at 0h, supports REMOVE_TRAP, sentry mode for antiRogue, and legacy save self-heal', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261228 });
    const base = engine.getState();
    engine.loadState({
      ...base,
      buildings: { ...base.buildings, trap: { owned: true, level: 1 } },
      player: {
        ...base.player,
        skills: { ...base.player.skills, antiRogue: 1, trapSize_1: 1 },
      },
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: { ...base.containers.bag!.items, seed: 10, gold: 5, teeth: 10 },
        },
      },
    });

    // Place seedTrap (10% chance -> likely misses early cycles, must reset cleanly and never stick at 0h)
    expect(engine.dispatch({ type: 'SET_TRAP', trapId: 'seedTrap' }).ok).toBe(true);
    // Place antiRogue sentry trap
    expect(engine.dispatch({ type: 'SET_TRAP', trapId: 'antiRogue' }).ok).toBe(true);

    const vmStart = engine.getViewModel();
    const huntSlot = vmStart.facilities.traps.slots.find((s) => s.trapId === 'seedTrap')!;
    const sentrySlot = vmStart.facilities.traps.slots.find((s) => s.trapId === 'antiRogue')!;
    expect(huntSlot.remainingHours).toBeGreaterThan(0);
    expect(huntSlot.remainingHours).toBeLessThanOrEqual(TRAP_CYCLE_HOURS);
    expect(sentrySlot.isSentry).toBe(true);
    expect(sentrySlot.triggered).toBe(false);

    // Step 6h at a time until seedTrap captures; verify remainingHours is always > 0 while waiting
    let captured = false;
    for (let step = 0; step < 12; step++) {
      topUpVitals(engine);
      engine.dispatch({ type: 'SLEEP', hours: 6 });
      const cur = engine.getViewModel().facilities.traps.slots.find((s) => s.id === huntSlot.id)!;
      if (cur.triggered) {
        captured = true;
        expect(cur.rewardItems.length).toBeGreaterThan(0);
        expect(cur.rewardItems.some((r) => r.name === '生肉')).toBe(true);
        break;
      }
      expect(cur.remainingHours).toBeGreaterThan(0);
      expect(cur.remainingHours).toBeLessThanOrEqual(TRAP_CYCLE_HOURS);
    }
    expect(captured).toBe(true);

    // Anti-rogue sentry trap must remain armed (never falsely triggered as hunting catch)
    const sentryAfter = engine.getViewModel().facilities.traps.slots.find((s) => s.id === sentrySlot.id)!;
    expect(sentryAfter.triggered).toBe(false);
    expect(sentryAfter.isSentry).toBe(true);

    // Dismantle sentry trap via REMOVE_TRAP
    const rmRes = engine.dispatch({ type: 'REMOVE_TRAP', slotId: sentrySlot.id });
    expect(rmRes.ok).toBe(true);
    expect(engine.getViewModel().facilities.traps.slots.some((s) => s.id === sentrySlot.id)).toBe(false);
    const rmEv = rmRes.events.find((e) => e.type === 'TRAP_REMOVED')!;
    expect(formatEventLog(rmEv, engine.getViewModel().nameLookup)!.text).toContain('防盗陷阱');

    // Legacy save self-heal: load a save with a stuck non-triggered trap at elapsedHours = 99
    const s = engine.getState();
    engine.loadState({
      ...s,
      facilities: {
        ...(s.facilities ?? { farm: [], traps: [], alco: [], wellWater: 10 }),
        traps: [
          {
            id: 'legacy-stuck-trap',
            trapId: 'fruitTrap',
            elapsedHours: 99,
            triggered: false,
            reward: { meat: 2, feather: 2 },
          },
          {
            id: 'legacy-mid-trap',
            trapId: 'seedTrap',
            elapsedHours: 14,
            triggered: false,
            reward: { meat: 2, wing: 2 },
          },
        ],
      },
    });
    const healed = engine.getViewModel().facilities.traps.slots;
    const healedStuck = healed.find((t) => t.id === 'legacy-stuck-trap')!;
    const healedMid = healed.find((t) => t.id === 'legacy-mid-trap')!;
    expect(healedStuck.triggered).toBe(true);
    expect(healedMid.triggered).toBe(false);
    expect(healedMid.remainingHours).toBeGreaterThan(0);
  });

  it('3. Enforces trap.science gate (antiRogue hidden & blocked until researched) and projects yields + chancePct', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261229 });
    const base = engine.getState();
    engine.loadState({
      ...base,
      buildings: { ...base.buildings, trap: { owned: true, level: 1 } },
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: { ...base.containers.bag!.items, gold: 10, teeth: 10, fruit: 10 },
        },
      },
    });

    // Before researching antiRogue: not listed in recipes and domain rejects with SCIENCE_LOCKED
    const vmLocked = engine.getViewModel();
    expect(vmLocked.facilities.traps.recipes.some((r) => r.trapId === 'antiRogue')).toBe(false);
    const blocked = engine.dispatch({ type: 'SET_TRAP', trapId: 'antiRogue' });
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('SCIENCE_LOCKED');

    // Verify hunting trap recipes expose yields & chancePct
    const fruitRec = vmLocked.facilities.traps.recipes.find((r) => r.trapId === 'fruitTrap')!;
    expect(fruitRec.chancePct).toBe(30);
    expect(fruitRec.yields.map((y) => `${y.name}×${y.count}`)).toEqual(['生肉×2', '羽毛×2']);
    expect(fruitRec.requirements[0]).toMatchObject({ itemId: 'fruit', name: '浆果', need: 2, have: 10 });

    // After unlocking antiRogue science: appears in recipes and succeeds
    const cur = engine.getState();
    engine.loadState({
      ...cur,
      player: { ...cur.player, skills: { ...cur.player.skills, antiRogue: 1 } },
    });
    const vmUnlocked = engine.getViewModel();
    const antiRec = vmUnlocked.facilities.traps.recipes.find((r) => r.trapId === 'antiRogue');
    expect(antiRec).toBeDefined();
    expect(antiRec!.name).toBe('防盗陷阱');
    expect(antiRec!.isSentry).toBe(true);
    expect(engine.dispatch({ type: 'SET_TRAP', trapId: 'antiRogue' }).ok).toBe(true);
  });
});
