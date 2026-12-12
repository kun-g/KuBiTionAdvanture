import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';

const ROOT = process.cwd();
const SEED_SAMPLE_COUNT = 200;
const BASE_SEED = 20260001;
const SEED_STRIDE = 9973;

const vite = await createServer({
  root: ROOT,
  configFile: path.join(ROOT, 'vitest.config.ts'),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
});

try {
  const startMs = performance.now();
  const { createClassicCatalog } = await vite.ssrLoadModule('@kubition/content-classic');
  const {
    aggregateEquippedAffixes,
    buildForgedItemId,
    computeEffectiveMutatorModifiers,
    computePassiveBonuses,
    computePlayerDamageTakenMul,
    computeTravelTime,
    getCombatActionPreview,
    isRemixMutatorPenaltyActive,
    MIN_PLAYER_DAMAGE_TAKEN_MUL,
    MIN_SPEED_OR_COST_MULTIPLIER,
    REMIX_DUNGEON_ECOLOGY_KEY,
  } = await vite.ssrLoadModule('@kubition/domain');
  const { createGameEngine } = await vite.ssrLoadModule('@kubition/application');

  const catalog = createClassicCatalog();
  const remixCfg = catalog.remix;
  assert.ok(remixCfg, 'catalog.remix must be defined');

  const expectedPotionIds = [...remixCfg.potionItemIds].sort();
  const validDisguiseIds = new Set(remixCfg.potionDisguises.map((d) => d.id));
  const mutatorById = new Map(remixCfg.mutators.map((m) => [m.id, m]));
  const mutatorHitCounts = new Map(remixCfg.mutators.map((m) => [m.id, 0]));
  const ecologyHitCounts = new Map(remixCfg.ecologies.map((e) => [e.id, 0]));

  const foodItems = ['bread', 'fruit', 'meatSoap', 'woodBread', 'meat'];
  const waterItems = ['water', 'meatSoap', 'fruitAlco', 'juice'];
  const firstWildPlaceId = catalog.listPlaceIds().find((pid) => {
    const p = catalog.getPlace(pid);
    return p && !p.requireEvent && Object.keys(p.resource ?? {}).length > 0;
  });
  const firstHandResourceId = firstWildPlaceId
    ? Object.entries(catalog.getPlace(firstWildPlaceId)?.resource ?? {}).find(
        ([, rDef]) => !rDef.require || Object.keys(rDef.require).length === 0
      )?.[0] ?? Object.keys(catalog.getPlace(firstWildPlaceId)?.resource ?? {})[0]
    : null;
  const heatedBedId = catalog.initialLoadout.heatedBedScienceId ?? 'heatedBed';

  let graceZeroPenaltyVerified = 0;
  let day9Survivors = 0;
  let day15Survivors = 0;
  let totalBotSteps = 0;

  for (let i = 0; i < SEED_SAMPLE_COUNT; i++) {
    const seed = (BASE_SEED + i * SEED_STRIDE) & 0x7fffffff;
    const engine = createGameEngine({ catalog, seed, worldMode: 'remix' });
    const st0 = engine.getState();

    // 1. Mutator pick count & strict mutex table enforcement
    assert.equal(st0.worldMode, 'remix');
    const activeIds = st0.activeMutators ?? [];
    assert.equal(activeIds.length, remixCfg.mutatorPickCount, `Seed ${seed}: expected ${remixCfg.mutatorPickCount} mutators`);
    const seenMutex = new Set();
    for (const mid of activeIds) {
      const m = mutatorById.get(mid);
      assert.ok(m, `Seed ${seed}: unknown mutator ${mid}`);
      assert.ok(!seenMutex.has(m.mutexGroup), `Seed ${seed}: mutexGroup collision on ${m.mutexGroup}`);
      seenMutex.add(m.mutexGroup);
      mutatorHitCounts.set(mid, (mutatorHitCounts.get(mid) ?? 0) + 1);
    }
    assert.ok(
      !(activeIds.includes('humid_decay') && activeIds.includes('frost_cellar')),
      `Seed ${seed}: humid_decay and frost_cellar must never co-occur`
    );

    // 2. 1:1 Bijective Potion Conservation
    const pMap = st0.potionDisguises ?? {};
    const mappedPotions = Object.keys(pMap).sort();
    assert.deepEqual(mappedPotions, expectedPotionIds, `Seed ${seed}: potion keys must match 13 remix potions 1:1`);
    const assignedDisguises = Object.values(pMap);
    assert.equal(
      new Set(assignedDisguises).size,
      expectedPotionIds.length,
      `Seed ${seed}: potion disguise shuffle must be a strict 1:1 bijection`
    );
    for (const did of assignedDisguises) {
      assert.ok(validDisguiseIds.has(did), `Seed ${seed}: invalid disguiseId ${did}`);
    }

    // 3. Regional Ecology Coverage
    const rEco = st0.regionEcologies ?? {};
    assert.ok(rEco[REMIX_DUNGEON_ECOLOGY_KEY], `Seed ${seed}: __dungeon__ must receive an ecology trait`);
    for (const eid of Object.values(rEco)) {
      assert.ok(ecologyHitCounts.has(eid), `Seed ${seed}: unknown ecologyId ${eid}`);
      ecologyHitCounts.set(eid, (ecologyHitCounts.get(eid) ?? 0) + 1);
    }

    // 4. Days 1–7 Grace Period Zero-Penalty Gate
    assert.equal(isRemixMutatorPenaltyActive(st0, catalog), false);
    const modsDay1 = computeEffectiveMutatorModifiers(st0, catalog);
    assert.equal(modsDay1.dailyCookedSpoilRate, 0);
    assert.equal(modsDay1.envTempDelta, 0);
    assert.equal(modsDay1.oreGatherMul, 1);
    assert.equal(modsDay1.nightMonsterDmgMul, 1);
    assert.equal(modsDay1.wildEncounterBonus, 0);
    assert.equal(modsDay1.robberIntervalDelta, 0);
    assert.equal(modsDay1.wellRegenMul, 1);
    assert.equal(modsDay1.wildernessSanDrainPerHour, 0);

    // On first 25 seeds, explicitly verify midnight transitions on Days 1..7 emit zero spoilage/activation events
    if (i < 25) {
      const graceEngine = createGameEngine({ catalog, seed, worldMode: 'remix' });
      const gs = graceEngine.getState();
      graceEngine.loadState({
        ...gs,
        containers: {
          ...gs.containers,
          bag: {
            ...gs.containers.bag,
            items: { ...gs.containers.bag.items, bread: 20, water: 20 },
          },
        },
        player: {
          ...gs.player,
          vitals: { hp: 100, full: 100, moist: 100, ps: 100, san: 100 },
        },
      });
      for (let d = 1; d < remixCfg.protectionDays; d++) {
        const cur = graceEngine.getState();
        graceEngine.loadState({
          ...cur,
          player: { ...cur.player, vitals: { hp: 100, full: 100, moist: 100, ps: 100, san: 100 } },
        });
        const r1 = graceEngine.dispatch({ type: 'SLEEP', hours: 12 });
        const r2 = graceEngine.dispatch({ type: 'SLEEP', hours: 12 });
        for (const ev of [...r1.events, ...r2.events]) {
          assert.notEqual(ev.type, 'REMIX_FOOD_SPOILED', `Seed ${seed}: food must not spoil during grace period (day <= 7)`);
          assert.notEqual(ev.type, 'REMIX_MUTATORS_ACTIVATED', `Seed ${seed}: mutators must not activate before day 8`);
        }
      }
      graceZeroPenaltyVerified++;
    }

    // 5. Fast Headless 15-Day Survival Policy Simulation (verifying 0 NaN/Inf across Day 8+ cataclysm activation)
    const simInit = engine.getState();
    engine.loadState({
      ...simInit,
      buildings: {
        ...simInit.buildings,
        sleepPlace: { owned: true, level: 1 },
        cooker: { owned: true, level: 1 },
        well: { owned: true, level: 1 },
      },
      facilities: {
        farm: simInit.facilities?.farm ?? [],
        traps: simInit.facilities?.traps ?? [],
        alco: simInit.facilities?.alco ?? [],
        wellWater: 14,
      },
      player: {
        ...simInit.player,
        skills: {
          ...simInit.player.skills,
          [heatedBedId]: 1,
        },
      },
      containers: {
        ...simInit.containers,
        bag: {
          ...simInit.containers.bag,
          items: {
            ...simInit.containers.bag.items,
            bread: 22,
            fruit: 16,
            meatSoap: 12,
            water: 24,
            wood: 40,
            healPotion: 3,
          },
        },
      },
    });

    const vmStart = engine.getViewModel();
    assert.equal(vmStart.worldMode, 'remix');
    assert.ok(vmStart.remix && vmStart.remix.gracePeriod === true);

    let maxDayReached = engine.getState().time.day;
    let checkedPostActivationVm = false;
    for (let step = 0; step < 300; step++) {
      const cur = engine.getState();
      maxDayReached = Math.max(maxDayReached, cur.time.day);
      if (cur.dead || cur.time.day >= 15) break;

      for (const [vk, vv] of Object.entries(cur.player.vitals)) {
        assert.ok(Number.isFinite(vv) && !Number.isNaN(vv), `Seed ${seed} step ${step}: vital ${vk} became ${vv}`);
      }
      for (const [, cnt] of Object.entries(cur.containers.bag.items)) {
        assert.ok(Number.isFinite(cnt) && cnt >= 0, `Seed ${seed} step ${step}: invalid bag count ${cnt}`);
      }

      if (!checkedPostActivationVm && cur.time.day >= 8) {
        const vmMid = engine.getViewModel();
        assert.ok(
          Number.isFinite(vmMid.clock.envTemp) && Number.isFinite(vmMid.clock.bodyTemp),
          `Seed ${seed}: non-finite temperature after Day 8 activation`
        );
        assert.equal(vmMid.remix?.gracePeriod, false);
        checkedPostActivationVm = true;
      }

      const bag = cur.containers.bag.items;
      if (cur.battle.active) {
        const res = engine.dispatch({ type: 'COMBAT_ACTION', action: 'flee' });
        if (!res.ok) engine.dispatch({ type: 'COMBAT_ACTION', action: 'attack' });
      } else if (cur.player.vitals.hp < 50 && (bag.healPotion ?? 0) > 0) {
        engine.dispatch({ type: 'USE_ITEM', itemId: 'healPotion' });
      } else if (cur.player.vitals.moist < 48) {
        const drinkId = waterItems.find((id) => (bag[id] ?? 0) > 0);
        if (drinkId) {
          engine.dispatch({ type: 'USE_ITEM', itemId: drinkId });
        } else if (cur.scene.current !== 'home') {
          engine.dispatch({ type: 'RETURN_HOME' });
        } else if ((cur.facilities?.wellWater ?? 0) >= 1) {
          engine.dispatch({ type: 'DRAW_WELL_WATER', amount: 2 });
        } else {
          engine.dispatch({ type: 'SLEEP', hours: 4 });
        }
      } else if (cur.player.vitals.full < 48) {
        const eatId = foodItems.find((id) => (bag[id] ?? 0) > 0);
        if (eatId) {
          engine.dispatch({ type: 'USE_ITEM', itemId: eatId });
        } else if (cur.scene.current === 'home' && firstWildPlaceId && cur.player.vitals.ps >= 30) {
          engine.dispatch({ type: 'TRAVEL_TO', placeId: firstWildPlaceId });
        } else if (cur.scene.current === 'place' && firstHandResourceId) {
          const g = engine.dispatch({
            type: 'COLLECT_RESOURCE',
            placeId: cur.scene.placeId,
            resourceId: firstHandResourceId,
            times: 1,
          });
          if (g.ok) engine.dispatch({ type: 'TAKE_GROUND_LOOT', itemId: 'all', count: 'all' });
          else engine.dispatch({ type: 'RETURN_HOME' });
        } else {
          engine.dispatch({ type: 'SLEEP', hours: 4 });
        }
      } else if (cur.player.vitals.ps < 35) {
        if (cur.scene.current !== 'home') {
          engine.dispatch({ type: 'RETURN_HOME' });
        } else {
          engine.dispatch({ type: 'SLEEP', hours: 6 });
        }
      } else if (cur.scene.current === 'home' && step % 7 === 0 && firstWildPlaceId) {
        engine.dispatch({ type: 'TRAVEL_TO', placeId: firstWildPlaceId });
      } else if (cur.scene.current === 'place' && firstHandResourceId) {
        const g = engine.dispatch({
          type: 'COLLECT_RESOURCE',
          placeId: cur.scene.placeId,
          resourceId: firstHandResourceId,
          times: 1,
        });
        if (g.ok) {
          engine.dispatch({ type: 'TAKE_GROUND_LOOT', itemId: 'all', count: 'all' });
        }
        engine.dispatch({ type: 'RETURN_HOME' });
      } else {
        engine.dispatch({ type: 'SLEEP', hours: 6 });
      }
      totalBotSteps++;
    }
    maxDayReached = Math.max(maxDayReached, engine.getState().time.day);
    if (maxDayReached >= 9 && (!engine.getState().dead || engine.getState().time.day >= 9)) {
      day9Survivors++;
    }
    if (!engine.getState().dead && maxDayReached >= 15) {
      day15Survivors++;
    }
  }

  // 6. Hard-Cap & Ecology Combat Bound Gate (stacked extreme gear + skills)
  {
    const capEngine = createGameEngine({ catalog, seed: 20261208, worldMode: 'remix' });
    const base = capEngine.getState();
    const extremeWeapon = buildForgedItemId('knife', 'featherweight');
    const extremeBody = buildForgedItemId('forgetCoat', 'furnace');
    const extremeHand = buildForgedItemId('strGlove', 'featherweight');
    const extremeFoot = buildForgedItemId('fastShoe', 'featherweight');
    const extremeHead = buildForgedItemId('ninjaHat', 'bloodthirst');
    const extremeAcc = buildForgedItemId('shelter', 'armor_break');

    const stackedState = {
      ...base,
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag,
          items: {
            ...base.containers.bag.items,
            [extremeWeapon]: 1,
            [extremeBody]: 1,
            [extremeHand]: 1,
            [extremeFoot]: 1,
            [extremeHead]: 1,
            [extremeAcc]: 1,
          },
        },
      },
      player: {
        ...base.player,
        skills: { ...base.player.skills, def: 10, melee: 10, shoot: 10, agile: 10 },
        equip: {
          weapon: extremeWeapon,
          body: extremeBody,
          hand: extremeHand,
          foot: extremeFoot,
          head: extremeHead,
          accessory: extremeAcc,
        },
      },
    };

    const dmgTakenMul = computePlayerDamageTakenMul(stackedState, catalog);
    assert.ok(
      dmgTakenMul >= MIN_PLAYER_DAMAGE_TAKEN_MUL,
      `Hard cap violated: dmgTakenMul=${dmgTakenMul} < ${MIN_PLAYER_DAMAGE_TAKEN_MUL} (85% DR cap)`
    );

    const passives = computePassiveBonuses(stackedState, catalog);
    assert.ok(passives.collectCostMul >= MIN_SPEED_OR_COST_MULTIPLIER, `collectCostMul below floor: ${passives.collectCostMul}`);
    assert.ok(passives.makeSpeedMul >= MIN_SPEED_OR_COST_MULTIPLIER, `makeSpeedMul below floor: ${passives.makeSpeedMul}`);
    assert.ok(passives.cookSpeedMul >= MIN_SPEED_OR_COST_MULTIPLIER, `cookSpeedMul below floor: ${passives.cookSpeedMul}`);
    const eqAffix = aggregateEquippedAffixes(stackedState, catalog);
    assert.ok(eqAffix.actionTimeMul >= MIN_SPEED_OR_COST_MULTIPLIER, `actionTimeMul below floor: ${eqAffix.actionTimeMul}`);
    assert.ok(eqAffix.staminaAndTravelMul >= MIN_SPEED_OR_COST_MULTIPLIER, `staminaAndTravelMul below floor: ${eqAffix.staminaAndTravelMul}`);
    if (firstWildPlaceId) {
      const baseTimeNeed = catalog.getPlace(firstWildPlaceId)?.timeNeed ?? 1;
      const effTravel = computeTravelTime(stackedState, baseTimeNeed, catalog);
      assert.ok(
        effTravel >= Number((baseTimeNeed * MIN_SPEED_OR_COST_MULTIPLIER).toFixed(2)),
        `computeTravelTime=${effTravel} fell below 0.30x floor`
      );
    }

    for (const eco of remixCfg.ecologies) {
      const battleState = {
        ...stackedState,
        battle: {
          active: true,
          monsterId: 'wolf',
          prefixId: null,
          isElite: false,
          isBoss: false,
          ecologyId: eco.id,
          monsterHp: 120,
          monsterMaxHp: 120,
          monsterDamage: 18,
          monsterRange: 8,
          distance: 5,
          turnCount: 1,
          playerPoison: 0,
          monsterPoison: 0,
          monsterFrozen: 0,
        },
      };
      const preview = getCombatActionPreview(battleState, catalog);
      assert.ok(preview, `Preview missing for ecology ${eco.id}`);
      for (const w of preview.weapons) {
        assert.ok(
          Number.isFinite(w.playerDamage) && w.playerDamage >= 1,
          `Invalid playerDamage=${w.playerDamage} against ecology ${eco.id}`
        );
        assert.ok(
          Number.isFinite(w.monsterDamage) && w.monsterDamage >= 1,
          `Invalid monsterDamage=${w.monsterDamage} against ecology ${eco.id}`
        );
      }
    }
  }

  for (const [mid, cnt] of mutatorHitCounts.entries()) {
    assert.ok(cnt > 10, `Mutator ${mid} under-sampled across ${SEED_SAMPLE_COUNT} seeds (count=${cnt})`);
  }
  for (const [eid, cnt] of ecologyHitCounts.entries()) {
    assert.ok(cnt > 50, `Ecology ${eid} under-sampled across ${SEED_SAMPLE_COUNT} seeds (count=${cnt})`);
  }
  const day9Rate = Math.round((day9Survivors / SEED_SAMPLE_COUNT) * 1000) / 10;
  const day15Rate = Math.round((day15Survivors / SEED_SAMPLE_COUNT) * 1000) / 10;
  assert.ok(
    day9Survivors >= Math.floor(SEED_SAMPLE_COUNT * 0.7),
    `Remix Day 9+ survival rate too low (${day9Rate}%), expected >= 70%`
  );

  const elapsedSec = ((performance.now() - startMs) / 1000).toFixed(2);
  console.log(
    `check-remix-balance OK (${elapsedSec}s): ${SEED_SAMPLE_COUNT} seeds verified | 0 mutex collisions | 13/13 potion bijection | ${graceZeroPenaltyVerified}/25 7-day grace sweeps clean | DR<=85% & speed>=0.30 caps enforced | ${totalBotSteps} headless steps (0 NaN/Inf, Day9+=${day9Rate}%, Day15=${day15Rate}%).`
  );
} finally {
  await vite.close();
}
