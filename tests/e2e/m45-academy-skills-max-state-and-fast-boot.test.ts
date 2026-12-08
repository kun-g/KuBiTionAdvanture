import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  advanceTime,
  collectResource,
  computeSingleWeaponDamage,
  createInitialWorldState,
  createSeededRng,
  getMaxState,
  harvestBrewing,
  harvestCrop,
  resolveCombatAction,
  sleepAtCamp,
  startCombat,
  useConsumableItem,
  type WorldState,
} from '@kubition/domain';
import { projectViewModel } from '@kubition/application';

const ROOT = path.resolve(__dirname, '..', '..');

describe('M45: Academy 16 Skills Real Effects, Dynamic getMaxState & Fast Staged Boot', () => {
  const catalog = createClassicCatalog();

  it('computes dynamic getMaxState for physique (hp/full/moist) and durable (ps/san) and exposes maxVitals in ViewModel', () => {
    const base = createInitialWorldState(4501, catalog);
    expect(getMaxState(base, 'hp', catalog)).toBe(100);
    expect(getMaxState(base, 'ps', catalog)).toBe(100);

    const leveled: WorldState = {
      ...base,
      player: {
        ...base.player,
        skills: { ...base.player.skills, physique: 2, durable: 2 },
      },
    };
    expect(getMaxState(leveled, 'hp', catalog)).toBe(300);
    expect(getMaxState(leveled, 'full', catalog)).toBe(300);
    expect(getMaxState(leveled, 'moist', catalog)).toBe(300);
    expect(getMaxState(leveled, 'ps', catalog)).toBe(300);
    expect(getMaxState(leveled, 'san', catalog)).toBe(300);

    const vm = projectViewModel(leveled, catalog);
    expect(vm.player.maxVitals).toEqual({
      hp: 300,
      full: 300,
      moist: 300,
      ps: 300,
      san: 300,
    });
  });

  it('allows healing, eating, sleeping, and time advancement above 100 up to dynamic getMaxState', () => {
    const base = createInitialWorldState(4502, catalog);
    const leveled: WorldState = {
      ...base,
      player: {
        ...base.player,
        skills: { ...base.player.skills, physique: 2, durable: 2 },
        vitals: { ...base.player.vitals, hp: 180, full: 150, moist: 150, ps: 140, san: 160 },
      },
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: { ...base.containers.bag!.items, fruit: 5, water: 5 },
        },
      },
    };

    // Eating fruit raises full/moist past 100 without clamping to 100
    const ate = useConsumableItem(leveled, 'fruit', catalog);
    expect(ate.ok).toBe(true);
    expect(ate.nextState.player.vitals.full).toBeGreaterThan(150);
    expect(ate.nextState.player.vitals.hp).toBe(180);

    // Sleeping raises ps past 140 without clamping to 100
    const slept = sleepAtCamp(ate.nextState, 8, catalog);
    expect(slept.ok).toBe(true);
    expect(slept.nextState.player.vitals.ps).toBeGreaterThan(180);
    expect(slept.nextState.player.vitals.hp).toBeGreaterThan(180);
    expect(slept.nextState.player.vitals.san).toBeGreaterThan(150);

    // Advancing 1h preserves values above 100
    const advanced = advanceTime(slept.nextState, 1, catalog);
    expect(advanced.nextState.player.vitals.hp).toBeGreaterThan(170);
    expect(advanced.nextState.player.vitals.ps).toBeGreaterThan(170);
  });

  it('wires greedy, manage, farm, alco, def, blood, absorb, and combat skills to real domain outcomes', () => {
    const base = createInitialWorldState(4503, catalog);

    // 1. greedy doubles resource collection yield
    const atForestBase: WorldState = {
      ...base,
      scene: { current: 'place', placeId: 'forest', activeEventId: null },
      places: { ...base.places, forest: { visited: true, remainingResources: { fruitCluster: 10 } } },
    };
    const atForestGreedy: WorldState = {
      ...atForestBase,
      player: { ...atForestBase.player, skills: { ...atForestBase.player.skills, greedy: 1 } },
    };
    const colBase = collectResource(atForestBase, 'forest', 'fruitCluster', 1, catalog);
    const colGreedy = collectResource(atForestGreedy, 'forest', 'fruitCluster', 1, catalog);
    expect(colBase.ok && colGreedy.ok).toBe(true);
    const fruitBase = colBase.nextState.containers.bag?.items.fruit ?? 0;
    const fruitGreedy = colGreedy.nextState.containers.bag?.items.fruit ?? 0;
    expect(fruitBase).toBe(3);
    expect(fruitGreedy).toBe(6);

    // 2. manage doubles farm/alco/well production speed
    const withFarm: WorldState = {
      ...base,
      season: 'summer',
      facilities: {
        farm: [{ id: 'f1', cropId: catalog.listCropIds!()[0]!, elapsedHours: 0, timeMax: 24, ready: false }],
        traps: [],
        alco: [{ id: 'a1', recipeId: catalog.listAlcoRecipeIds!()[0]!, elapsedHours: 0, timeMax: 24, ready: false }],
        wellWater: 0,
      },
    };
    const withManage: WorldState = {
      ...withFarm,
      player: { ...withFarm.player, skills: { ...withFarm.player.skills, manage: 1 } },
    };
    const advBase = advanceTime(withFarm, 6, catalog).nextState.facilities!;
    const advManage = advanceTime(withManage, 6, catalog).nextState.facilities!;
    expect(advManage.farm[0]!.elapsedHours).toBe(advBase.farm[0]!.elapsedHours * 2);
    expect(advManage.alco[0]!.elapsedHours).toBe(advBase.alco[0]!.elapsedHours * 2);
    expect(advManage.wellWater).toBeGreaterThan(advBase.wellWater);

    // 3. farm & alco increase harvest yields
    const readyState: WorldState = {
      ...base,
      facilities: {
        farm: [{ id: 'f1', cropId: catalog.listCropIds!()[0]!, elapsedHours: 24, timeMax: 24, ready: true }],
        traps: [],
        alco: [{ id: 'a1', recipeId: catalog.listAlcoRecipeIds!()[0]!, elapsedHours: 24, timeMax: 24, ready: true }],
        wellWater: 10,
      },
    };
    const readySkilled: WorldState = {
      ...readyState,
      player: { ...readyState.player, skills: { ...readyState.player.skills, farm: 5, alco: 4 } },
    };
    const fBase = harvestCrop(readyState, 'f1', catalog);
    const fSkilled = harvestCrop(readySkilled, 'f1', catalog);
    expect(fBase.ok && fSkilled.ok).toBe(true);
    const fEvBase = fBase.events.find((e) => e.type === 'FARM_HARVESTED');
    const fEvSkilled = fSkilled.events.find((e) => e.type === 'FARM_HARVESTED');
    expect(fEvBase?.type === 'FARM_HARVESTED' && fEvSkilled?.type === 'FARM_HARVESTED' && fEvSkilled.amount > fEvBase.amount).toBe(true);

    const aBase = harvestBrewing(readyState, 'a1', catalog);
    const aSkilled = harvestBrewing(readySkilled, 'a1', catalog);
    expect(aBase.ok && aSkilled.ok).toBe(true);
    const aEvBase = aBase.events.find((e) => e.type === 'ALCO_HARVESTED');
    const aEvSkilled = aSkilled.events.find((e) => e.type === 'ALCO_HARVESTED');
    expect(aEvBase?.type === 'ALCO_HARVESTED' && aEvSkilled?.type === 'ALCO_HARVESTED' && aEvSkilled.amount > aEvBase.amount).toBe(true);

    // 4. def reduces incoming monster damage & fighter/melee/agile boost player offense/range
    const dmgBase = computeSingleWeaponDamage(base, null, catalog);
    const fighterState: WorldState = {
      ...base,
      player: { ...base.player, skills: { ...base.player.skills, fighter: 1, melee: 2, agile: 3 } },
    };
    const dmgFighter = computeSingleWeaponDamage(fighterState, null, catalog);
    expect(dmgFighter.damage).toBeGreaterThan(dmgBase.damage);
    expect(dmgFighter.range).toBe(dmgBase.range + 3);

    const rng1 = createSeededRng(4509);
    const rng2 = createSeededRng(4509);
    const combatBase = startCombat(base, 'wolf', catalog, rng1).nextState;
    const combatDef = startCombat(
      { ...base, player: { ...base.player, skills: { ...base.player.skills, def: 5 } } },
      'wolf',
      catalog,
      rng2
    ).nextState;
    // Place monster within range so it counter-attacks
    const closeBase: WorldState = { ...combatBase, battle: { ...combatBase.battle, distance: 0, monsterHp: 999 } };
    const closeDef: WorldState = { ...combatDef, battle: { ...combatDef.battle, distance: 0, monsterHp: 999 } };
    const hitBase = resolveCombatAction(closeBase, 'attack', catalog, rng1);
    const hitDef = resolveCombatAction(closeDef, 'attack', catalog, rng2);
    const mstHitBase = hitBase.events.find((e) => e.type === 'COMBAT_HIT' && e.actor === 'monster');
    const mstHitDef = hitDef.events.find((e) => e.type === 'COMBAT_HIT' && e.actor === 'monster');
    expect(mstHitBase?.type === 'COMBAT_HIT' && mstHitDef?.type === 'COMBAT_HIT' && mstHitDef.damage < mstHitBase.damage).toBe(true);
  });

  it('implements staged fast boot in pixi-stage.ts, preload hint in index.html, and dynamic HUD bars', () => {
    const stageSrc = fs.readFileSync(
      path.join(ROOT, 'packages', 'plugins', 'renderer-2d', 'src', 'canvas', 'pixi-stage.ts'),
      'utf-8'
    );
    const initIdx = stageSrc.indexOf('await nextApp.init(');
    const preloadBgIdx = stageSrc.indexOf('const preloadBackground = async ()');
    expect(initIdx).toBeGreaterThan(0);
    expect(preloadBgIdx).toBeGreaterThan(initIdx);
    expect(stageSrc).toContain('BATCH_SIZE = 4');
    expect(stageSrc).toContain('vm.player.maxVitals.hp');
    expect(stageSrc).toContain('vm.player.maxVitals.san');

    const htmlSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'index.html'), 'utf-8');
    expect(htmlSrc).toContain('<link rel="preload" as="image" href="/assets/camp_backdrop_wide_clean.jpg" />');

    const hudSrc = fs.readFileSync(
      path.join(ROOT, 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf-8'
    );
    expect(hudSrc).toContain('vm.player.maxVitals.hp');
    expect(hudSrc).toContain('maxVal > 100');
  });
});
