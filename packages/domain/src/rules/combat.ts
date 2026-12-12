import type { RandomPort } from '../prng.js';
import type { CombatPreview, CombatWeaponPreview, DomainCatalogView, DomainEvent, ReincarnationRecord, WorldState } from '../state/world-state.js';
import { createInitialWorldState } from '../state/world-state.js';
import { addItemsToBagWithOverflow, addItemsToBox, consumeItemDurability, consumeRequiredItems, getTotalItemCount, useConsumableItem } from './inventory.js';
import {
  aggregateEquippedAffixes,
  computeEffectiveMutatorModifiers,
  evaluateEcologyDamageRelation,
  getActiveRegionEcology,
  getPotionDisguiseForItem,
  isItemUnidentified,
  isRemixMode,
  MIN_PLAYER_DAMAGE_TAKEN_MUL,
  resolveRemixItemToken,
} from './remix.js';
import { advanceTime, clampVital, getMaxState, isNightHour } from './time.js';

export function computePlayerDamageTakenMul(
  state: WorldState,
  catalog: DomainCatalogView
): number {
  const defLvl = state.player.skills.def ?? 0;
  const defBuff = catalog.getSkill?.('def')?.buff ?? 0.9;
  const skillMul = Math.pow(defBuff, defLvl);
  if (!isRemixMode(state)) {
    return skillMul;
  }

  let equipDmgMul = 1;
  for (const eqId of Object.values(state.player.equip)) {
    if (!eqId) continue;
    const eqDef = catalog.getItem(eqId);
    if (typeof eqDef?.dmgMul === 'number' && eqDef.dmgMul > 0) {
      equipDmgMul *= eqDef.dmgMul;
    }
  }
  const eqAffixes = aggregateEquippedAffixes(state, catalog);
  const rawMul = skillMul * equipDmgMul * (1 + eqAffixes.armorReductionPenaltyPct / 100);
  // Hard cap: total player damage reduction <= 85% (dmgTakenMul >= 0.15)
  return Math.max(MIN_PLAYER_DAMAGE_TAKEN_MUL, rawMul);
}

function computeEffectiveMonsterAttackDamage(
  state: WorldState,
  catalog: DomainCatalogView
): number {
  const dmgTakenMul = computePlayerDamageTakenMul(state, catalog);
  if (!isRemixMode(state)) {
    return Math.max(1, Math.round(state.battle.monsterDamage * dmgTakenMul));
  }
  const mutMods = computeEffectiveMutatorModifiers(state, catalog);
  const nightMul = isNightHour(state.time.hour, catalog) ? mutMods.nightMonsterDmgMul : 1;
  const activeEco = getActiveRegionEcology(state, catalog);
  const enrageMul =
    activeEco?.lowHpEnrageThreshold &&
    state.battle.monsterMaxHp > 0 &&
    state.battle.monsterHp / state.battle.monsterMaxHp <= activeEco.lowHpEnrageThreshold
      ? (activeEco.lowHpEnrageDmgMul ?? 1)
      : 1;
  return Math.max(1, Math.round(state.battle.monsterDamage * nightMul * enrageMul * dmgTakenMul));
}

export function startCombat(
  state: WorldState,
  monsterId: string,
  catalog: DomainCatalogView,
  rng: RandomPort,
  forcedPrefixId?: string | null,
  isBoss = false
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const mst = catalog.getMonster(monsterId);
  if (!mst) return { ok: false, errorCode: 'UNKNOWN_MONSTER', nextState: state, events: [] };

  const bossMode = isBoss || monsterId === catalog.initialLoadout.bossMonsterId;
  const eliteId = catalog.initialLoadout.elitePrefixId;
  const upperChance = catalog.balance.UPPER_CHANCE ?? 0.1;
  let prefixId: string | null = null;
  let isElite = false;

  if (forcedPrefixId !== undefined) {
    prefixId = forcedPrefixId;
    isElite = Boolean(eliteId && forcedPrefixId === eliteId);
  } else if (!bossMode) {
    if (eliteId && catalog.getPrefix(eliteId) && rng.next() < upperChance) {
      prefixId = eliteId;
      isElite = true;
    } else {
      const prefixes = catalog.listPrefixIds().filter((p) => p !== eliteId);
      if (prefixes.length > 0 && rng.next() < 0.35) {
        prefixId = prefixes[rng.int(0, prefixes.length - 1)] ?? null;
      }
    }
  }

  const prefix = prefixId ? catalog.getPrefix(prefixId) : undefined;
  const buff = prefix?.buff ?? 0;
  const baseHp = bossMode ? Math.max(mst.maxHp, 300 * (state.maouLevel + 1)) : mst.maxHp;
  const baseDmg = bossMode ? Math.max(mst.damage, 25 * (state.maouLevel + 1)) : mst.damage;
  const eliteHpMul = isElite ? 1.5 : 1;
  const eliteDmgMul = isElite ? 1.35 : 1;
  const maxHp = Math.round(baseHp * eliteHpMul * (prefixId === 'fat' || prefixId === 'def' ? 1 + buff : 1));
  const damage = Math.round(baseDmg * eliteDmgMul * (prefixId === 'atk' ? 1 + buff : 1));
  const monsterName = bossMode && state.maouLevel > 0 ? `${mst.name} Lv.${state.maouLevel + 1}` : `${prefix?.name ?? ''}${mst.name}`;
  const range = mst.range ?? catalog.balance.DEFAULT_MONSTER_RANGE ?? 10;
  const chaseChance = mst.chaseChance ?? 0.3;

  const regionEcology = isRemixMode(state) ? getActiveRegionEcology(state, catalog) : undefined;
  const initialDistance = regionEcology?.distanceStartDelta
    ? Math.max(2, range + regionEcology.distanceStartDelta)
    : range;

  const nextState: WorldState = {
    ...state,
    rngState: rng.getState(),
    scene: { ...state.scene, current: 'battle' },
    battle: {
      active: true,
      monsterId,
      monsterName,
      prefixId,
      ecologyId: regionEcology?.id ?? null,
      monsterHp: maxHp,
      monsterMaxHp: maxHp,
      monsterDamage: damage,
      distance: initialDistance,
      monsterRange: range,
      chaseChance,
      monsterPoisonTurns: 0,
      monsterPoisonDmg: 0,
      isBoss: bossMode,
      isElite,
      returnScene: {
        current: state.scene.current === 'battle' ? 'home' : state.scene.current,
        placeId: state.scene.placeId,
      },
    },
  };

  const startEvents: DomainEvent[] = [
    { type: 'SCENE_CHANGED', from: state.scene.current, to: 'battle', placeId: state.scene.placeId },
    { type: 'COMBAT_STARTED', monsterId, prefixId, monsterName, isElite },
  ];
  if (isElite && prefixId) {
    startEvents.push({ type: 'ELITE_ENCOUNTERED', monsterId, monsterName, prefixId });
  }

  return {
    ok: true,
    nextState,
    events: startEvents,
  };
}

function finalizeVictory(
  cur: WorldState,
  catalog: DomainCatalogView,
  rng: RandomPort,
  events: DomainEvent[]
): { readonly ok: true; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const mstId = cur.battle.monsterId!;
  const mstDef = catalog.getMonster(mstId);
  const luckyLvl = cur.player.skills.lucky ?? 0;
  const mutMods = computeEffectiveMutatorModifiers(cur, catalog);
  const eqAffixes = aggregateEquippedAffixes(cur, catalog);
  const lootMul = (1 + luckyLvl * 0.5) * (cur.battle.isElite ? 1.6 : 1) * mutMods.combatLootMul;
  const loot: Record<string, number> = {};
  for (const [k, v] of Object.entries(mstDef?.reward ?? {})) {
    loot[k] = Math.max(1, Math.round(v * lootMul));
  }
  for (const [itemId, chance] of Object.entries(mstDef?.chanceGet ?? {})) {
    const effChance = Math.min(0.95, chance * (mutMods.combatLootMul > 1 ? 1.25 : 1));
    if (rng.next() < effChance) loot[itemId] = (loot[itemId] ?? 0) + 1;
  }

  const ret = cur.battle.returnScene ?? { current: 'home' as const, placeId: null };
  let postLootState = cur;
  let lootEvents: DomainEvent[] = [];
  if (ret.current === 'place' && Object.keys(loot).length > 0) {
    const looted = addItemsToBagWithOverflow(cur, loot, catalog);
    postLootState = looted.nextState;
    lootEvents = looted.events;
  } else {
    const added = addItemsToBox(cur, 'bag', loot);
    postLootState = added.nextState;
    lootEvents = added.events;
  }

  let nextVitals = postLootState.player.vitals;
  const maxHp = getMaxState(cur, 'hp', catalog);
  const maxSan = getMaxState(cur, 'san', catalog);
  const victoryVitalEvents: DomainEvent[] = [];
  if (cur.player.skills.blood) {
    const bloodBuff = catalog.getSkill?.('blood')?.buff ?? 0.2;
    nextVitals = { ...nextVitals, hp: clampVital(nextVitals.hp + maxHp * bloodBuff, maxHp) };
  }
  if (eqAffixes.victoryHealMaxHpRatio > 0) {
    const prevHp = nextVitals.hp;
    const healedHp = clampVital(prevHp + Math.round(maxHp * eqAffixes.victoryHealMaxHpRatio * 100) / 100, maxHp);
    if (healedHp > prevHp) {
      nextVitals = { ...nextVitals, hp: healedHp };
      victoryVitalEvents.push({
        type: 'VITALS_CHANGED',
        delta: { hp: Math.round((healedHp - prevHp) * 100) / 100 },
        reason: 'affix_bloodthirst',
      });
    }
  }
  if (cur.player.skills.absorb) {
    const absorbBuff = catalog.getSkill?.('absorb')?.buff ?? 0.2;
    nextVitals = { ...nextVitals, san: clampVital(nextVitals.san + maxSan * absorbBuff, maxSan) };
  }

  const bossVictory = Boolean(cur.battle.isBoss);
  const nextMaouLevel = bossVictory ? cur.maouLevel + 1 : cur.maouLevel;
  const bossEvents: DomainEvent[] = bossVictory
    ? [{ type: 'BOSS_DEFEATED', maouLevel: nextMaouLevel, monsterName: cur.battle.monsterName ?? mstId }]
    : [];

  const finalState: WorldState = {
    ...postLootState,
    rngState: rng.getState(),
    maouLevel: nextMaouLevel,
    player: { ...postLootState.player, vitals: nextVitals },
    scene: { current: ret.current, placeId: ret.placeId, activeEventId: null },
    battle: { ...cur.battle, active: false },
  };

  return {
    ok: true,
    nextState: finalState,
    events: [
      ...events,
      ...lootEvents,
      ...victoryVitalEvents,
      ...bossEvents,
      { type: 'COMBAT_ENDED', outcome: 'victory', loot },
      { type: 'SCENE_CHANGED', from: 'battle', to: ret.current, placeId: ret.placeId },
    ],
  };
}

export const settleCombatVictory = finalizeVictory;

export function setQuickWeapons(
  state: WorldState,
  weaponIds: readonly string[],
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const unique: string[] = [];
  for (const wid of weaponIds) {
    if (unique.includes(wid)) continue;
    const def = catalog.getItem(wid);
    if (!def || def.type !== 'weapon') {
      return { ok: false, errorCode: 'INVALID_WEAPON', nextState: state, events: [] };
    }
    unique.push(wid);
    if (unique.length >= 3) break;
  }
  return {
    ok: true,
    nextState: {
      ...state,
      player: { ...state.player, quickWeapons: unique },
    },
    events: [{ type: 'QUICK_WEAPONS_UPDATED', weaponIds: unique }],
  };
}

export function resolveCombatAction(
  state: WorldState,
  action: 'attack' | 'flee' | 'use_item',
  catalog: DomainCatalogView,
  rng: RandomPort,
  itemId?: string,
  weaponIdOverride?: string
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (!state.battle.active || !state.battle.monsterId) {
    return { ok: false, errorCode: 'NOT_IN_COMBAT', nextState: state, events: [] };
  }

  if (action === 'flee') {
    const chase = state.battle.chaseChance ?? 0;
    const fleeChaseCap = catalog.balance.FLEE_CHASE_CAP ?? 0.75;
    const fleeBlocked = chase > 0 && rng.next() < Math.min(fleeChaseCap, chase);
    if (fleeBlocked) {
      const chaseDmg = computeEffectiveMonsterAttackDamage(state, catalog);
      const nextHp = clampVital(state.player.vitals.hp - chaseDmg, getMaxState(state, 'hp', catalog));
      const dead = nextHp <= 0;
      const failEvents: DomainEvent[] = [
        { type: 'COMBAT_FLEE_FAILED', monsterName: state.battle.monsterName ?? state.battle.monsterId, chaseDamage: chaseDmg },
        { type: 'COMBAT_HIT', actor: 'monster', damage: chaseDmg, remainingHp: nextHp },
      ];
      if (dead) {
        failEvents.push(
          { type: 'COMBAT_ENDED', outcome: 'defeat' },
          { type: 'PLAYER_DIED', cause: `combat:${state.battle.monsterId}`, day: state.time.day }
        );
      }
      return {
        ok: true,
        nextState: {
          ...state,
          rngState: rng.getState(),
          dead,
          deathCause: dead ? `combat:${state.battle.monsterId}` : state.deathCause,
          battle: dead ? { ...state.battle, active: false } : state.battle,
          player: { ...state.player, vitals: { ...state.player.vitals, hp: nextHp } },
        },
        events: failEvents,
      };
    }

    const ret = state.battle.returnScene ?? { current: 'home' as const, placeId: null };
    const timed = advanceTime(
      {
        ...state,
        rngState: rng.getState(),
        scene: { current: ret.current, placeId: ret.placeId, activeEventId: null },
        battle: { ...state.battle, active: false },
      },
      1,
      catalog
    );
    return {
      ok: true,
      nextState: timed.nextState,
      events: [
        { type: 'COMBAT_ENDED', outcome: 'fled' },
        { type: 'SCENE_CHANGED', from: 'battle', to: ret.current, placeId: ret.placeId },
        ...timed.events,
      ],
    };
  }

  const events: DomainEvent[] = [];
  let cur: WorldState = { ...state, rngState: rng.getState() };
  let nextMstHp = cur.battle.monsterHp;
  let nextDist = cur.battle.distance ?? cur.battle.monsterRange ?? 10;
  let poisonTurns = cur.battle.monsterPoisonTurns ?? 0;
  let poisonDmg = cur.battle.monsterPoisonDmg ?? 0;

  if (action === 'use_item') {
    if (!itemId) return { ok: false, errorCode: 'MISSING_ITEM_ID', nextState: state, events: [] };
    const realItemId = resolveRemixItemToken(cur, itemId, catalog);
    const itemDef = catalog.getItem(realItemId);
    if (!itemDef) return { ok: false, errorCode: 'UNKNOWN_ITEM', nextState: state, events: [] };
    if (getTotalItemCount(cur, realItemId) < 1) {
      return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state, events: [] };
    }

    if (itemDef.type === 'poizon' && (itemDef.effect?.hp ?? 0) < 0) {
      // Apply poison DoT to monster (and reveal if unidentified in Remix!)
      const wasUnidentified = isItemUnidentified(cur, realItemId);
      const disguise = wasUnidentified ? getPotionDisguiseForItem(cur, realItemId, catalog) : undefined;
      const consumed = consumeRequiredItems(cur, { [realItemId]: 1 });
      if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state, events: [] };
      cur = consumed.nextState;
      if (wasUnidentified && disguise) {
        cur = {
          ...cur,
          identifiedItems: { ...(cur.identifiedItems ?? {}), [realItemId]: true },
        };
      }
      events.push(...consumed.events);
      if (wasUnidentified && disguise) {
        events.push({
          type: 'ITEM_IDENTIFIED',
          itemId: realItemId,
          realName: itemDef.name,
          disguiseName: disguise.name,
          method: 'drink',
        });
      }
      poisonTurns = 3;
      poisonDmg = Math.max(5, Math.abs(itemDef.effect!.hp!));
    } else if (itemDef.type === 'weapon' && itemDef.durable === 1) {
      // Throwable combat item (e.g. flying knife / bomb)
      const consumed = consumeRequiredItems(cur, { [realItemId]: 1 });
      if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state, events: [] };
      cur = consumed.nextState;
      events.push(...consumed.events);
      const throwDmg = Math.max(1, itemDef.damage ?? catalog.balance.DEFAULT_THROW_DAMAGE ?? 20);
      nextMstHp = Math.max(0, nextMstHp - throwDmg);
      events.push({ type: 'COMBAT_HIT', actor: 'player', damage: throwDmg, remainingHp: nextMstHp });
    } else {
      // Healing / recovery potion in combat
      const used = useConsumableItem(cur, realItemId, catalog);
      if (!used.ok) return { ok: false, errorCode: used.errorCode ?? 'USE_FAILED', nextState: state, events: [] };
      cur = used.nextState;
      events.push(...used.events);
    }
  } else {
    // Standard weapon attack with range, ammo, magic cost, academy skills, affixes, and ecology
    let weaponId = cur.player.equip.weapon;
    if (weaponIdOverride) {
      const overrideDef = catalog.getItem(weaponIdOverride);
      if (!overrideDef || overrideDef.type !== 'weapon') {
        return { ok: false, errorCode: 'INVALID_WEAPON', nextState: state, events: [] };
      }
      if (getTotalItemCount(cur, weaponIdOverride) < 1 && cur.player.equip.weapon !== weaponIdOverride) {
        return { ok: false, errorCode: 'WEAPON_NOT_OWNED', nextState: state, events: [] };
      }
      weaponId = weaponIdOverride;
      if (cur.player.equip.weapon !== weaponIdOverride) {
        const nextDurable = { ...cur.player.durable };
        if (overrideDef.durable && nextDurable[weaponIdOverride] === undefined) {
          nextDurable[weaponIdOverride] = overrideDef.durable;
        }
        cur = {
          ...cur,
          player: {
            ...cur.player,
            equip: { ...cur.player.equip, weapon: weaponIdOverride },
            durable: nextDurable,
          },
        };
      }
    }
    const unarmedDef = catalog.initialLoadout.unarmedWeaponId
      ? catalog.getItem(catalog.initialLoadout.unarmedWeaponId)
      : undefined;
    const weaponDef = (weaponId ? catalog.getItem(weaponId) : undefined) ?? unarmedDef;
    const wType = weaponDef?.weaponType ?? 'melee';
    const baseRange = weaponDef?.range ?? unarmedDef?.range ?? catalog.balance.DEFAULT_UNARMED_RANGE ?? 0;
    const effectiveRange = Math.max(0, baseRange + computeRangeBonus(cur, catalog));

    // Ammo check & consumption for ranged weapons
    if (weaponDef?.bullet) {
      const ammoConsumed = consumeRequiredItems(cur, { [weaponDef.bullet]: 1 });
      if (!ammoConsumed.ok) {
        return { ok: false, errorCode: 'OUT_OF_AMMO', nextState: state, events: [] };
      }
      cur = ammoConsumed.nextState;
      events.push(...ammoConsumed.events);
    }

    // Magic sanity cost
    if (wType === 'magic' && weaponDef?.require?.san) {
      const sanCost = weaponDef.require.san;
      if (cur.player.vitals.san < sanCost) {
        return { ok: false, errorCode: 'INSUFFICIENT_SANITY', nextState: state, events: [] };
      }
      cur = {
        ...cur,
        player: {
          ...cur.player,
          vitals: { ...cur.player.vitals, san: clampVital(cur.player.vitals.san - sanCost, getMaxState(cur, 'san', catalog)) },
        },
      };
    }

    // Close distance automatically if out of weapon range
    if (nextDist > effectiveRange) {
      nextDist = Math.max(0, nextDist - 12);
      events.push({ type: 'COMBAT_MOVED', actor: 'player', distance: nextDist });
    }

    if (nextDist <= effectiveRange) {
      const dmgCalc = computeSingleWeaponDamage(cur, weaponId ?? null, catalog);
      const playerDmg = dmgCalc.damage;

      if (dmgCalc.ecologyId && dmgCalc.ecologyName && dmgCalc.ecologyRelation && dmgCalc.ecologyRelation !== 'neutral') {
        events.push({
          type: 'COMBAT_ECOLOGY_MODIFIED',
          ecologyId: dmgCalc.ecologyId,
          ecologyName: dmgCalc.ecologyName,
          relation: dmgCalc.ecologyRelation,
          multiplier: dmgCalc.ecologyMultiplier ?? 1,
        });
      }

      nextMstHp = Math.max(0, nextMstHp - playerDmg);
      events.push({ type: 'COMBAT_HIT', actor: 'player', damage: playerDmg, remainingHp: nextMstHp });

      const eqAffixes = aggregateEquippedAffixes(cur, catalog, weaponId ?? null);
      if (eqAffixes.onHitPoisonTurns > 0 && nextMstHp > 0) {
        poisonTurns = Math.max(poisonTurns, eqAffixes.onHitPoisonTurns);
        poisonDmg = Math.max(poisonDmg, Math.max(4, Math.round(playerDmg * eqAffixes.onHitPoisonRatio)));
      }

      if (weaponId) {
        const worn = consumeItemDurability(cur, weaponId, 1, catalog);
        cur = worn.nextState;
        events.push(...worn.events);
      }
    }
  }

  // Apply active poison DoT tick on monster
  if (nextMstHp > 0 && poisonTurns > 0) {
    nextMstHp = Math.max(0, nextMstHp - poisonDmg);
    poisonTurns -= 1;
    events.push({
      type: 'COMBAT_STATUS_TICK',
      target: 'monster',
      status: 'poison',
      damage: poisonDmg,
      remainingHp: nextMstHp,
      turnsLeft: poisonTurns,
    });
  }

  cur = {
    ...cur,
    rngState: rng.getState(),
    battle: {
      ...cur.battle,
      monsterHp: nextMstHp,
      distance: nextDist,
      monsterPoisonTurns: poisonTurns,
      monsterPoisonDmg: poisonDmg,
    },
  };

  if (nextMstHp <= 0) {
    return finalizeVictory(cur, catalog, rng, events);
  }

  // Monster counter-attack (if within monster range; otherwise monster closes in)
  const mstRange = cur.battle.monsterRange ?? 10;
  if (nextDist > mstRange) {
    nextDist = Math.max(0, nextDist - 8);
    cur = { ...cur, battle: { ...cur.battle, distance: nextDist } };
    events.push({ type: 'COMBAT_MOVED', actor: 'monster', distance: nextDist });
    return { ok: true, nextState: cur, events };
  }

  const mstDmg = computeEffectiveMonsterAttackDamage(cur, catalog);
  const nextPlayerHp = clampVital(cur.player.vitals.hp - mstDmg, getMaxState(cur, 'hp', catalog));
  const activeEco = isRemixMode(cur) ? getActiveRegionEcology(cur, catalog) : undefined;
  const nextPlayerTemp = activeEco?.onHitChillTempDelta
    ? Math.max(-45, Math.round((cur.player.vitals.temp + activeEco.onHitChillTempDelta) * 100) / 100)
    : cur.player.vitals.temp;
  events.push({ type: 'COMBAT_HIT', actor: 'monster', damage: mstDmg, remainingHp: nextPlayerHp });

  for (const armorSlot of ['head', 'body', 'foot'] as const) {
    const armorId = cur.player.equip[armorSlot];
    if (armorId) {
      const wornArmor = consumeItemDurability(cur, armorId, 1, catalog);
      cur = wornArmor.nextState;
      events.push(...wornArmor.events);
    }
  }

  const dead = nextPlayerHp <= 0;
  if (dead) {
    events.push({ type: 'COMBAT_ENDED', outcome: 'defeat' });
    events.push({ type: 'PLAYER_DIED', cause: `combat:${cur.battle.monsterId}`, day: cur.time.day });
  }

  return {
    ok: true,
    nextState: {
      ...cur,
      dead,
      deathCause: dead ? `combat:${cur.battle.monsterId}` : cur.deathCause,
      battle: dead ? { ...cur.battle, active: false } : cur.battle,
      player: {
        ...cur.player,
        vitals: { ...cur.player.vitals, hp: nextPlayerHp, temp: nextPlayerTemp },
      },
    },
    events,
  };
}

export function reincarnateWorld(
  state: WorldState,
  catalog: DomainCatalogView,
  legacy?: { readonly keepItemIds?: readonly string[]; readonly keepSkillIds?: readonly string[] }
): { readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const nextGen = state.generation + 1;
  const fresh = createInitialWorldState(state.seed + nextGen, catalog, {
    generation: nextGen,
    startSeason: state.startSeason,
    worldMode: state.worldMode ?? 'classic',
  });

  const keepLimit = catalog.initialLoadout.reincarnationKeepLimit ?? 3;
  const keptItems: Record<string, number> = { ...(fresh.containers.bag?.items ?? {}) };
  const keptItemIds: string[] = [];

  for (const itemId of (legacy?.keepItemIds ?? []).slice(0, keepLimit)) {
    const ownedCount = getTotalItemCount(state, itemId);
    if (ownedCount > 0) {
      keptItems[itemId] = (keptItems[itemId] ?? 0) + ownedCount;
      keptItemIds.push(itemId);
    }
  }

  // Always preserve talent skills + explicitly requested legacy skills
  const keptSkills: Record<string, number> = {};
  const keptSkillIds: string[] = [];
  const requestedSkills = new Set(legacy?.keepSkillIds ?? []);
  for (const [skillId, lvl] of Object.entries(state.player.skills)) {
    if (lvl <= 0) continue;
    const sdef = catalog.getSkill?.(skillId);
    if (sdef?.isTalent || requestedSkills.has(skillId)) {
      keptSkills[skillId] = lvl;
      keptSkillIds.push(skillId);
    }
  }

  const record: ReincarnationRecord = {
    generation: state.generation,
    daysSurvived: state.time.day,
    deepestDungeon: state.dungeon.deepest,
    maouDefeated: state.maouLevel,
  };

  const nextState: WorldState = {
    ...fresh,
    maouLevel: state.maouLevel,
    reincarnationHistory: [...(state.reincarnationHistory ?? []), record],
    player: {
      ...fresh.player,
      skills: keptSkills,
    },
    containers: {
      ...fresh.containers,
      bag: { ...(fresh.containers.bag ?? { items: {}, capacity: 12 }), items: keptItems },
    },
  };

  return {
    nextState,
    events: [{ type: 'REINCARNATED', generation: nextGen, keptItems: keptItemIds, keptSkills: keptSkillIds }],
  };
}

export function computeRangeBonus(state: WorldState, catalog: DomainCatalogView): number {
  const agileBuff = catalog.getSkill?.('agile')?.buff ?? 1;
  let bonus = (state.player.skills.agile ?? 0) * agileBuff;
  for (const eqId of Object.values(state.player.equip)) {
    if (!eqId) continue;
    const eqDef = catalog.getItem(eqId);
    if (typeof eqDef?.agileInc === 'number' && eqDef.agileInc !== 0) {
      bonus += eqDef.agileInc;
    }
  }
  return bonus;
}

export function computeSingleWeaponDamage(
  state: WorldState,
  weaponId: string | null,
  catalog: DomainCatalogView
): {
  readonly damage: number;
  readonly range: number;
  readonly canAttack: boolean;
  readonly disabledReason?: string;
  readonly ecologyId?: string;
  readonly ecologyName?: string;
  readonly ecologyRelation?: 'weakness' | 'resistance' | 'neutral';
  readonly ecologyMultiplier?: number;
} {
  const unarmedDef = catalog.initialLoadout.unarmedWeaponId
    ? catalog.getItem(catalog.initialLoadout.unarmedWeaponId)
    : undefined;
  const weaponDef = (weaponId ? catalog.getItem(weaponId) : undefined) ?? unarmedDef;
  const wType = weaponDef?.weaponType ?? 'melee';
  const baseRange = weaponDef?.range ?? unarmedDef?.range ?? catalog.balance.DEFAULT_UNARMED_RANGE ?? 0;
  const effectiveRange = Math.max(0, baseRange + computeRangeBonus(state, catalog));
  if (weaponDef?.bullet && getTotalItemCount(state, weaponDef.bullet) < 1) {
    return { damage: 0, range: effectiveRange, canAttack: false, disabledReason: '弹药不足' };
  }
  if (wType === 'magic' && weaponDef?.require?.san && state.player.vitals.san < weaponDef.require.san) {
    return { damage: 0, range: effectiveRange, canAttack: false, disabledReason: '精神不足' };
  }
  const maxHp = getMaxState(state, 'hp', catalog);
  const generation = state.generation ?? 0;
  let equipBuff = 0;
  for (const eqId of Object.values(state.player.equip)) {
    if (!eqId) continue;
    const eqDef = catalog.getItem(eqId);
    if (!eqDef) continue;
    if (wType === 'melee' && typeof eqDef.meleeMul === 'number') equipBuff += eqDef.meleeMul;
    if (wType === 'shoot' && typeof eqDef.shootMul === 'number') equipBuff += eqDef.shootMul;
    if (wType === 'magic' && typeof eqDef.magicMul === 'number') equipBuff += eqDef.magicMul;
    const hpToKey = wType === 'shoot' ? 'hpTo_shoot' : wType === 'magic' ? 'hpTo_magic' : 'hpTo_melee';
    const hpToCoef = eqDef[hpToKey];
    if (typeof hpToCoef === 'number' && hpToCoef !== 0) {
      equipBuff += hpToCoef * (1 - state.player.vitals.hp / maxHp);
    }
    if (typeof eqDef.reiToAtk === 'number' && eqDef.reiToAtk !== 0) {
      equipBuff += eqDef.reiToAtk * generation;
    }
  }

  let basePlayerDmg = weaponDef?.damage ?? unarmedDef?.damage ?? catalog.balance.DEFAULT_UNARMED_DAMAGE ?? 4;
  if (typeof weaponDef?.curse === 'number' && weaponDef.curse !== 0) {
    basePlayerDmg += (state.battle.monsterMaxHp ?? 0) * weaponDef.curse;
  }
  if (typeof weaponDef?.reiToDmg === 'number' && weaponDef.reiToDmg !== 0) {
    basePlayerDmg += weaponDef.reiToDmg * generation;
  }

  const skillMul =
    (wType === 'shoot'
      ? 1 + (state.player.skills.shoot ?? 0) * 0.15
      : wType === 'magic'
        ? 1 + (state.player.skills.magic ?? 0) * 0.15
        : 1 + (state.player.skills.melee ?? 0) * 0.15) *
    (1 + (state.player.skills.fighter ?? 0));
  const prefixMul =
    state.battle.prefixId === 'def' && wType === 'melee'
      ? 0.8
      : state.battle.prefixId === 'magic' && wType === 'magic'
        ? 0.5
        : 1.0;

  if (!isRemixMode(state)) {
    const finalDmg = Math.max(1, Math.round(basePlayerDmg * (1 + equipBuff) * skillMul * prefixMul));
    return {
      damage: finalDmg,
      range: effectiveRange,
      canAttack: true,
    };
  }

  const eqAffixes = aggregateEquippedAffixes(state, catalog, weaponId);
  const ecoEval = evaluateEcologyDamageRelation(
    state,
    weaponId,
    effectiveRange,
    state.battle.monsterRange ?? 10,
    catalog
  );
  const finalDmg = Math.max(
    1,
    Math.round(
      basePlayerDmg *
        (1 + equipBuff) *
        skillMul *
        prefixMul *
        eqAffixes.weaponDamageMul *
        ecoEval.multiplier
    )
  );
  return {
    damage: finalDmg,
    range: effectiveRange,
    canAttack: true,
    ...(ecoEval.ecology
      ? {
          ecologyId: ecoEval.ecology.id,
          ecologyName: ecoEval.ecology.name,
          ecologyRelation: ecoEval.relation,
          ecologyMultiplier: ecoEval.multiplier,
        }
      : {}),
  };
}

export function getCombatActionPreview(
  state: WorldState,
  catalog: DomainCatalogView,
  weaponIds?: readonly (string | null)[]
): CombatPreview {
  const monsterDmg = computeEffectiveMonsterAttackDamage(state, catalog);
  const monsterRange = Math.max(1, state.battle.monsterRange ?? 10);
  const chase = state.battle.chaseChance ?? 0;
  const fleeChaseCap = catalog.balance.FLEE_CHASE_CAP ?? 0.75;
  const fleeSuccessPct = Math.round((1 - Math.min(fleeChaseCap, Math.max(0, chase))) * 100);

  const slots: Array<string | null> =
    weaponIds && weaponIds.length > 0
      ? [...weaponIds]
      : [
          state.player.quickWeapons?.[0] ?? state.player.equip.weapon ?? null,
          state.player.quickWeapons?.[1] ?? null,
        ];

  const weapons: CombatWeaponPreview[] = slots.map((wid) => {
    const def = wid ? catalog.getItem(wid) : undefined;
    const calc = computeSingleWeaponDamage(state, wid, catalog);
    const rangeAdvantagePct = Math.round(((calc.range - monsterRange) / monsterRange) * 100);
    const bulletId = def?.bullet;
    const ammoLabel = bulletId ? (catalog.getItem(bulletId)?.name ?? bulletId) : undefined;
    const ammoHave = bulletId ? (state.containers.bag?.items[bulletId] ?? 0) : undefined;
    const sanCost = def?.weaponType === 'magic' && def.require?.san ? def.require.san : undefined;
    const sanHave = sanCost !== undefined ? Math.floor(state.player.vitals.san) : undefined;
    return {
      weaponId: wid,
      name: def?.name ?? '赤手空拳',
      range: calc.range,
      rangeAdvantagePct,
      playerDamage: calc.damage,
      monsterDamage: monsterDmg,
      ...(calc.ecologyRelation ? { ecologyRelation: calc.ecologyRelation } : {}),
      ...(calc.ecologyMultiplier !== undefined ? { ecologyMultiplier: calc.ecologyMultiplier } : {}),
      ...(ammoLabel !== undefined ? { ammoLabel, ammoNeed: 1, ammoHave } : {}),
      ...(sanCost !== undefined ? { sanCost, sanHave } : {}),
      canAttack: calc.canAttack,
      ...(calc.disabledReason ? { disabledReason: calc.disabledReason } : {}),
    };
  });

  return {
    weapons,
    fleeSuccessPct,
    fleeChaseDamage: monsterDmg,
  };
}
