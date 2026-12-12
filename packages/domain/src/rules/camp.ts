import type { RandomPort } from '../prng.js';
import {
  isBuildingUnlocked,
  type DomainCatalogView,
  type DomainEvent,
  type WorldState,
} from '../state/world-state.js';
import { startCombat } from './combat.js';
import { addItemsToBagWithOverflow, addItemsToBox, computePassiveBonuses, consumeItemDurability, consumeRequiredItems, getTotalItemCount } from './inventory.js';
import {
  aggregateEquippedAffixes,
  buildForgedItemId,
  computeEffectiveMutatorModifiers,
  findAffixForCatalyst,
  hasRemixItemTag,
  isForgeableEquipmentDef,
  isItemUnidentified,
  isRemixMode,
  MIN_SPEED_OR_COST_MULTIPLIER,
  resolveRemixItemToken,
} from './remix.js';
import { advanceTime, clampVital, getMaxState } from './time.js';

export function collectResource(
  state: WorldState,
  placeId: string,
  resourceId: string,
  times: number,
  catalog: DomainCatalogView,
  rng?: RandomPort
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'place' || state.scene.placeId !== placeId) {
    return { ok: false, errorCode: 'NOT_AT_PLACE', nextState: state, events: [] };
  }
  const placeDef = catalog.getPlace(placeId);
  const resDef = placeDef?.resource?.[resourceId];
  if (!placeDef || !resDef) {
    return { ok: false, errorCode: 'UNKNOWN_RESOURCE', nextState: state, events: [] };
  }
  if (resDef.event && !state.events[resDef.event]?.experienced) {
    return { ok: false, errorCode: 'RESOURCE_EVENT_LOCKED', nextState: state, events: [] };
  }
  const count = Math.max(1, Math.floor(times));
  const placeState = state.places[placeId];
  const remain = placeState?.remainingResources[resourceId] ?? resDef.initAmount ?? 15;
  if (remain < count) {
    return { ok: false, errorCode: 'RESOURCE_DEPLETED', nextState: state, events: [] };
  }

  const passives = computePassiveBonuses(state, catalog);
  const mutMods = computeEffectiveMutatorModifiers(state, catalog);
  const eqAffixes = aggregateEquippedAffixes(state, catalog);
  const psMul = isRemixMode(state)
    ? Math.max(MIN_SPEED_OR_COST_MULTIPLIER, passives.collectCostMul * eqAffixes.staminaAndTravelMul)
    : passives.collectCostMul;
  const timeMul = isRemixMode(state)
    ? Math.max(
        MIN_SPEED_OR_COST_MULTIPLIER,
        passives.collectCostMul * eqAffixes.staminaAndTravelMul * eqAffixes.actionTimeMul
      )
    : passives.collectCostMul;

  const psCost = Math.round((resDef.require?.ps ?? 0) * count * psMul * 100) / 100;
  if (state.player.vitals.ps < psCost) {
    return { ok: false, errorCode: 'INSUFFICIENT_STAMINA', nextState: state, events: [] };
  }
  const requiredTools: string[] = [];
  for (const [reqKey, reqVal] of Object.entries(resDef.require ?? {})) {
    if (reqKey === 'ps' || !reqVal) continue;
    const toolDef = catalog.getItem(reqKey);
    if (toolDef) {
      if (getTotalItemCount(state, reqKey) < 1) {
        return { ok: false, errorCode: 'MISSING_TOOL', nextState: state, events: [] };
      }
      if (toolDef.durable && toolDef.durable > 0) {
        requiredTools.push(reqKey);
      }
    }
  }

  const greedyMul = 1 + (state.player.skills.greedy ?? 0) * (catalog.getSkill?.('greedy')?.buff ?? 1);
  const gained: Record<string, number> = {};
  for (const [itemId, amt] of Object.entries(resDef.things)) {
    let itemMul = 1;
    if (isRemixMode(state)) {
      if (hasRemixItemTag(itemId, 'wood_material', catalog)) itemMul *= mutMods.woodGatherMul;
      if (hasRemixItemTag(itemId, 'herb_material', catalog)) itemMul *= mutMods.scavengeAndHerbMul;
      if (hasRemixItemTag(itemId, 'ore_material', catalog)) itemMul *= mutMods.oreGatherMul;
    }
    gained[itemId] = Math.max(1, Math.round(amt * count * greedyMul * itemMul));
  }

  let cur: WorldState = {
    ...state,
    player: {
      ...state.player,
      vitals: { ...state.player.vitals, ps: clampVital(state.player.vitals.ps - psCost, getMaxState(state, 'ps', catalog)) },
    },
    places: {
      ...state.places,
      [placeId]: {
        visited: true,
        remainingResources: {
          ...(placeState?.remainingResources ?? {}),
          [resourceId]: remain - count,
        },
      },
    },
  };

  const toolEvents: DomainEvent[] = [];
  for (const toolId of requiredTools) {
    const worn = consumeItemDurability(cur, toolId, count, catalog);
    cur = worn.nextState;
    toolEvents.push(...worn.events);
  }
  const looted = addItemsToBagWithOverflow(cur, gained, catalog);
  cur = looted.nextState;
  const timeSpent = Math.max(0.1, Math.round(resDef.timeNeed * count * timeMul * 100) / 100);
  const timed = advanceTime(cur, timeSpent, catalog);
  let nextState = timed.nextState;
  const events: DomainEvent[] = [...looted.events, ...toolEvents, ...timed.events];

  // Organic wild encounter roll based on place's monster pool
  if (rng && !nextState.dead && !nextState.battle.active && placeDef.mst) {
    const validMonsters = Object.keys(placeDef.mst).filter((id) => Boolean(catalog.getMonster(id)));
    if (validMonsters.length > 0) {
      const encounterChance = Math.min(0.85, 0.25 + mutMods.wildEncounterBonus);
      const roll = rng.next();
      if (roll < encounterChance) {
        const picked = validMonsters[Math.floor(rng.next() * validMonsters.length)]!;
        const combat = startCombat(nextState, picked, catalog, rng);
        if (combat.ok) {
          nextState = combat.nextState;
          events.push(...combat.events);
        }
      } else {
        nextState = { ...nextState, rngState: rng.getState() };
      }
    }
  }

  return {
    ok: true,
    nextState,
    events,
  };
}

export function buildOrUpgrade(
  state: WorldState,
  buildingId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const def = catalog.getBuilding(buildingId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_BUILDING', nextState: state, events: [] };
  if (state.buildings[buildingId]?.owned) {
    return { ok: false, errorCode: 'BUILDING_ALREADY_BUILT', nextState: state, events: [] };
  }
  if (!isBuildingUnlocked(state, def)) {
    return { ok: false, errorCode: 'BUILDING_PREREQUISITE_LOCKED', nextState: state, events: [] };
  }
  const consumed = consumeRequiredItems(state, def.require ?? {});
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_MATERIALS', nextState: state, events: [] };

  const prev = consumed.nextState.buildings[buildingId] ?? { owned: false, level: 0 };
  const nextLevel = prev.level + 1;
  const cur: WorldState = {
    ...consumed.nextState,
    buildings: {
      ...consumed.nextState.buildings,
      [buildingId]: { owned: true, level: nextLevel },
    },
  };
  const events: DomainEvent[] = [
    ...consumed.events,
    { type: 'BUILDING_CHANGED', buildingId, newLevel: nextLevel },
  ];

  const timed = advanceTime(cur, def.timeNeed ?? catalog.balance.DEFAULT_BUILD_TIME ?? 4, catalog);
  return { ok: true, nextState: timed.nextState, events: [...events, ...timed.events] };
}

export function craftItem(
  state: WorldState,
  station: 'make' | 'alchemy' | 'magic',
  recipeId: string,
  count: number,
  catalog: DomainCatalogView,
  catalystItemId?: string
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const def = catalog.getRecipe(station, recipeId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_RECIPE', nextState: state, events: [] };
  if (def.science && !state.player.skills[def.science]) {
    return { ok: false, errorCode: 'SCIENCE_LOCKED', nextState: state, events: [] };
  }
  if (def.event && !state.events[def.event]?.experienced) {
    return { ok: false, errorCode: 'EVENT_LOCKED', nextState: state, events: [] };
  }
  if (!Number.isFinite(count) || Math.floor(count) < 1) {
    return { ok: false, errorCode: 'INVALID_COUNT', nextState: state, events: [] };
  }
  const n = Math.floor(count);
  const totalReq: Record<string, number> = {};
  for (const [k, v] of Object.entries(def.require ?? {})) totalReq[k] = v * n;

  let outputItemId = recipeId;
  let forgeEvent: DomainEvent | null = null;

  if (catalystItemId && catalystItemId.trim()) {
    if (!isRemixMode(state) || !catalog.remix) {
      return { ok: false, errorCode: 'NOT_REMIX_MODE', nextState: state, events: [] };
    }
    const baseOutDef = catalog.getItem(recipeId);
    if (!isForgeableEquipmentDef(baseOutDef)) {
      return { ok: false, errorCode: 'RECIPE_NOT_FORGEABLE', nextState: state, events: [] };
    }
    const realCatalystId = resolveRemixItemToken(state, catalystItemId, catalog);
    if (!catalog.getItem(realCatalystId)) {
      return { ok: false, errorCode: 'INVALID_CATALYST', nextState: state, events: [] };
    }
    if (isItemUnidentified(state, realCatalystId)) {
      return { ok: false, errorCode: 'CATALYST_UNIDENTIFIED', nextState: state, events: [] };
    }
    const affix = findAffixForCatalyst(realCatalystId, catalog);
    if (!affix) {
      return { ok: false, errorCode: 'INVALID_CATALYST', nextState: state, events: [] };
    }
    totalReq[realCatalystId] = (totalReq[realCatalystId] ?? 0) + n;
    outputItemId = buildForgedItemId(recipeId, affix.id);
    forgeEvent = {
      type: 'ITEM_FORGED_WITH_AFFIX',
      outputItemId,
      baseItemId: recipeId,
      affixId: affix.id,
      affixName: affix.name,
      catalystItemId: realCatalystId,
      count: (def.amount ?? 1) * n,
    };
  }

  const consumed = consumeRequiredItems(state, totalReq);
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_MATERIALS', nextState: state, events: [] };

  const passives = computePassiveBonuses(consumed.nextState, catalog);
  const yieldCount = (def.amount ?? 1) * n;
  const added = addItemsToBox(consumed.nextState, 'bag', { [outputItemId]: yieldCount });
  const craftHours = Math.max(0.1, Math.round((def.timeNeed ?? catalog.balance.DEFAULT_CRAFT_TIME ?? 1) * n * passives.makeSpeedMul * 100) / 100);
  const timed = advanceTime(added.nextState, craftHours, catalog);
  return {
    ok: true,
    nextState: timed.nextState,
    events: [
      ...consumed.events,
      ...added.events,
      ...(forgeEvent ? [forgeEvent] : []),
      ...timed.events,
    ],
  };
}

export function cookRecipe(
  state: WorldState,
  outputItemId: string,
  catalog: DomainCatalogView,
  count = 1,
  recipeIndex?: number
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const allCook = catalog.getCookRecipes();
  const recipe =
    recipeIndex !== undefined && allCook[recipeIndex]?.name === outputItemId
      ? allCook[recipeIndex]
      : allCook.find((r) => r.name === outputItemId);
  if (!recipe) return { ok: false, errorCode: 'UNKNOWN_COOK_RECIPE', nextState: state, events: [] };
  if (!Number.isFinite(count) || Math.floor(count) < 1) {
    return { ok: false, errorCode: 'INVALID_COUNT', nextState: state, events: [] };
  }
  const n = Math.floor(count);

  const req: Record<string, number> = {};
  for (const ing of recipe.require) req[ing] = (req[ing] ?? 0) + n;

  const consumed = consumeRequiredItems(state, req);
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_MATERIALS', nextState: state, events: [] };

  const added = addItemsToBox(consumed.nextState, 'bag', { [outputItemId]: n });
  const passives = computePassiveBonuses(added.nextState, catalog);
  const mutMods = computeEffectiveMutatorModifiers(added.nextState, catalog);
  const effCookSpeedMul = isRemixMode(added.nextState)
    ? Math.max(MIN_SPEED_OR_COST_MULTIPLIER, passives.cookSpeedMul * mutMods.cookTimeMul)
    : passives.cookSpeedMul;
  const cookHours = Math.max(0.1, Math.round(catalog.balance.COOK_TIME_NEED * n * effCookSpeedMul * 100) / 100);
  const timed = advanceTime(added.nextState, cookHours, catalog);
  return {
    ok: true,
    nextState: timed.nextState,
    events: [...consumed.events, ...added.events, ...timed.events],
  };
}

export function researchScience(
  state: WorldState,
  scienceId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const def = catalog.getScience(scienceId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_SCIENCE', nextState: state, events: [] };
  if (state.player.skills[scienceId]) {
    return { ok: false, errorCode: 'SCIENCE_ALREADY_COMPLETED', nextState: state, events: [] };
  }
  if (def.science && !state.player.skills[def.science]) {
    return { ok: false, errorCode: 'PREREQUISITE_SCIENCE_LOCKED', nextState: state, events: [] };
  }
  if (def.building && !state.buildings[def.building]?.owned) {
    return { ok: false, errorCode: 'BUILDING_LOCKED', nextState: state, events: [] };
  }
  const consumed = consumeRequiredItems(state, def.require ?? {});
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_MATERIALS', nextState: state, events: [] };

  const nextState: WorldState = {
    ...consumed.nextState,
    player: {
      ...consumed.nextState.player,
      skills: { ...consumed.nextState.player.skills, [scienceId]: 1 },
    },
  };
  const timed = advanceTime(nextState, def.timeNeed ?? catalog.balance.DEFAULT_SCIENCE_TIME ?? 2, catalog);
  return {
    ok: true,
    nextState: timed.nextState,
    events: [...consumed.events, { type: 'SCIENCE_UNLOCKED', scienceId }, ...timed.events],
  };
}

export function previewSleepRecovery(
  state: WorldState,
  hours: number,
  catalog: DomainCatalogView
): {
  readonly hours: number;
  readonly ps: number;
  readonly hp: number;
  readonly san: number;
  readonly sleepBonus: number;
  readonly tierLevel: number;
  readonly tierLabel: string;
  readonly isWinter: boolean;
  readonly hasHeatedBed: boolean;
  readonly fuelItemId?: string;
  readonly fuelNeed: number;
  readonly fuelHave: number;
  readonly canSleep: boolean;
  readonly disabledReason?: string;
} {
  const h = Math.max(1, Math.min(12, Math.floor(hours)));
  const sleepChain = catalog.getBuildingUpgradeChain?.('sleepPlaceUpdate') ?? {};
  const chainIds = Object.keys(sleepChain);
  const maxTier = chainIds.length > 0 ? chainIds.length : 4;
  const ownedUpgrades = state.buildingUpgrades?.sleepPlaceUpdate ?? [];
  const tierLevel = Math.min(maxTier, ownedUpgrades.length);
  const sleepBonus = 1 + tierLevel * 0.5;
  const eqAffixes = aggregateEquippedAffixes(state, catalog);
  const activeUpgradeId = tierLevel > 0 ? (chainIds[tierLevel - 1] ?? ownedUpgrades[tierLevel - 1]) : undefined;
  const tierLabel =
    tierLevel === 0
      ? '地板'
      : (activeUpgradeId ? catalog.getItem(activeUpgradeId)?.name : undefined) ?? '地板';
  const isWinter = state.season === 'winter';
  const heatedBedId = catalog.initialLoadout.heatedBedScienceId;
  const fuelItemId = catalog.initialLoadout.fuelItemId;
  const hasHeatedBed = Boolean(heatedBedId && state.player.skills[heatedBedId]);
  const fuelNeed = isWinter && hasHeatedBed && fuelItemId ? h : 0;
  const fuelHave = fuelItemId ? getTotalItemCount(state, fuelItemId) : 0;
  const canSleep =
    state.scene.current === 'home' &&
    (!isWinter || (hasHeatedBed && fuelHave >= fuelNeed));
  const disabledReason =
    state.scene.current !== 'home'
      ? '需返回营地'
      : isWinter && !hasHeatedBed
        ? '冬季睡觉需要先研发 [火炕]'
        : isWinter && fuelHave < fuelNeed
          ? `冬季生火燃料不足（需要 ${catalog.getItem(fuelItemId ?? '')?.name ?? '木头'} ${fuelHave}/${fuelNeed}）`
          : undefined;
  return {
    hours: h,
    ps: Math.floor(h * 10 * sleepBonus),
    hp: Math.floor(h * 0.5 * sleepBonus),
    san: Math.floor(h * 0.5 * sleepBonus * eqAffixes.sleepSanMul),
    sleepBonus,
    tierLevel,
    tierLabel,
    isWinter,
    hasHeatedBed,
    ...(fuelItemId ? { fuelItemId } : {}),
    fuelNeed,
    fuelHave,
    canSleep,
    ...(disabledReason ? { disabledReason } : {}),
  };
}

export function sleepAtCamp(
  state: WorldState,
  hours: number,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const h = Math.max(1, Math.min(12, Math.floor(hours)));
  const preview = previewSleepRecovery(state, h, catalog);
  if (preview.isWinter && !preview.hasHeatedBed) {
    return { ok: false, errorCode: 'WINTER_REQUIRES_HEATED_BED', nextState: state, events: [] };
  }

  let cur = state;
  const fuelEvents: DomainEvent[] = [];
  if (preview.isWinter && preview.fuelNeed > 0 && preview.fuelItemId) {
    const consumed = consumeRequiredItems(cur, { [preview.fuelItemId]: preview.fuelNeed });
    if (!consumed.ok) {
      return { ok: false, errorCode: 'INSUFFICIENT_FUEL', nextState: state, events: [] };
    }
    cur = consumed.nextState;
    fuelEvents.push(...consumed.events);
  }

  const timed = advanceTime(cur, h, catalog);
  if (timed.nextState.dead) {
    return { ok: true, nextState: timed.nextState, events: [...fuelEvents, ...timed.events] };
  }
  const mutMods = computeEffectiveMutatorModifiers(timed.nextState, catalog);
  const prev = timed.nextState.player.vitals;
  const tempGain = preview.isWinter && preview.hasHeatedBed ? Math.round(10 * mutMods.warmthRecoveryMul) : 0;
  const nextVitals = {
    ...prev,
    ps: clampVital(prev.ps + preview.ps, getMaxState(timed.nextState, 'ps', catalog)),
    hp: clampVital(prev.hp + preview.hp, getMaxState(timed.nextState, 'hp', catalog)),
    san: clampVital(prev.san + preview.san, getMaxState(timed.nextState, 'san', catalog)),
    temp: tempGain > 0 ? Math.min(40, prev.temp + tempGain) : prev.temp,
  };
  return {
    ok: true,
    nextState: {
      ...timed.nextState,
      player: { ...timed.nextState.player, vitals: nextVitals },
    },
    events: [
      ...fuelEvents,
      ...timed.events,
      {
        type: 'VITALS_CHANGED',
        delta: {
          ps: nextVitals.ps - prev.ps,
          hp: nextVitals.hp - prev.hp,
          san: nextVitals.san - prev.san,
          ...(tempGain > 0 ? { temp: nextVitals.temp - prev.temp } : {}),
        },
        reason: 'sleep',
        meta: {
          hours: h,
          label: preview.tierLabel,
          heated: preview.isWinter && preview.hasHeatedBed,
        },
      },
    ],
  };
}

export function scavengeAtPlace(
  state: WorldState,
  placeId: string,
  catalog: DomainCatalogView,
  rng: RandomPort
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'place' || state.scene.placeId !== placeId) {
    return { ok: false, errorCode: 'NOT_AT_PLACE', nextState: state, events: [] };
  }
  const placeDef = catalog.getPlace(placeId);
  const poolEntries = Object.entries(placeDef?.things ?? {}).filter(([, w]) => w > 0);
  if (!placeDef || poolEntries.length === 0) {
    return { ok: false, errorCode: 'NOTHING_TO_SCAVENGE', nextState: state, events: [] };
  }

  const passives = computePassiveBonuses(state, catalog);
  const mutMods = computeEffectiveMutatorModifiers(state, catalog);
  const eqAffixes = aggregateEquippedAffixes(state, catalog);
  const psMul = isRemixMode(state)
    ? Math.max(MIN_SPEED_OR_COST_MULTIPLIER, passives.collectCostMul * eqAffixes.staminaAndTravelMul)
    : passives.collectCostMul;
  const timeMul = isRemixMode(state)
    ? Math.max(
        MIN_SPEED_OR_COST_MULTIPLIER,
        passives.collectCostMul * eqAffixes.staminaAndTravelMul * eqAffixes.actionTimeMul
      )
    : passives.collectCostMul;

  const psCost = Math.max(2, Math.round(10 * psMul));
  if (state.player.vitals.ps < psCost) {
    return { ok: false, errorCode: 'INSUFFICIENT_STAMINA', nextState: state, events: [] };
  }

  const totalWeight = poolEntries.reduce((acc, [, w]) => acc + w, 0);
  const picks = 1 + (rng.next() < 0.65 ? 1 : 0);
  const gained: Record<string, number> = {};
  for (let p = 0; p < picks; p++) {
    let roll = rng.next() * totalWeight;
    let chosenId = poolEntries[0]![0];
    for (const [itemId, weight] of poolEntries) {
      roll -= weight;
      if (roll <= 0) {
        chosenId = itemId;
        break;
      }
    }
    const greedyMul = 1 + (state.player.skills.greedy ?? 0) * (catalog.getSkill?.('greedy')?.buff ?? 1);
    const qty = Math.max(1, Math.round((1 + (rng.next() < 0.45 ? 1 : 0)) * greedyMul * mutMods.scavengeAndHerbMul));
    gained[chosenId] = (gained[chosenId] ?? 0) + qty;
  }

  const preLoot: WorldState = {
    ...state,
    rngState: rng.getState(),
    player: {
      ...state.player,
      vitals: { ...state.player.vitals, ps: clampVital(state.player.vitals.ps - psCost, getMaxState(state, 'ps', catalog)) },
    },
  };
  const looted = addItemsToBagWithOverflow(preLoot, gained, catalog);
  const timeSpent = Math.max(0.5, Math.round(1.5 * timeMul * 100) / 100);
  const timed = advanceTime(looted.nextState, timeSpent, catalog);
  let nextState = timed.nextState;
  const events: DomainEvent[] = [
    { type: 'SCAVENGE_COMPLETED', placeId, items: gained },
    ...looted.events,
    ...timed.events,
  ];

  // Organic 20% wild encounter roll while scavenging
  if (!nextState.dead && !nextState.battle.active && placeDef.mst) {
    const validMonsters = Object.keys(placeDef.mst).filter((id) => Boolean(catalog.getMonster(id)));
    const encounterChance = Math.min(0.85, 0.2 + mutMods.wildEncounterBonus);
    if (validMonsters.length > 0 && rng.next() < encounterChance) {
      const pickedMst = validMonsters[Math.floor(rng.next() * validMonsters.length)]!;
      const combat = startCombat(nextState, pickedMst, catalog, rng);
      if (combat.ok) {
        nextState = combat.nextState;
        events.push(...combat.events);
      }
    } else {
      nextState = { ...nextState, rngState: rng.getState() };
    }
  }

  return { ok: true, nextState, events };
}

export function huntAtPlace(
  state: WorldState,
  placeId: string,
  catalog: DomainCatalogView,
  rng: RandomPort
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'place' || state.scene.placeId !== placeId) {
    return { ok: false, errorCode: 'NOT_AT_PLACE', nextState: state, events: [] };
  }
  const placeDef = catalog.getPlace(placeId);
  const validMonsters = Object.keys(placeDef?.mst ?? {}).filter((id) => Boolean(catalog.getMonster(id)));
  if (!placeDef || validMonsters.length === 0) {
    return { ok: false, errorCode: 'NO_MONSTERS_HERE', nextState: state, events: [] };
  }

  const psCost = 8;
  if (state.player.vitals.ps < psCost) {
    return { ok: false, errorCode: 'INSUFFICIENT_STAMINA', nextState: state, events: [] };
  }

  const picked = validMonsters[Math.floor(rng.next() * validMonsters.length)]!;
  const cur: WorldState = {
    ...state,
    rngState: rng.getState(),
    player: {
      ...state.player,
      vitals: { ...state.player.vitals, ps: clampVital(state.player.vitals.ps - psCost, getMaxState(state, 'ps', catalog)) },
    },
  };
  const timed = advanceTime(cur, 0.5, catalog);
  if (timed.nextState.dead) {
    return { ok: true, nextState: timed.nextState, events: timed.events };
  }
  const combat = startCombat(timed.nextState, picked, catalog, rng);
  if (!combat.ok) {
    return { ok: false, errorCode: combat.errorCode ?? 'HUNT_FAILED', nextState: state, events: [] };
  }
  return {
    ok: true,
    nextState: combat.nextState,
    events: [...timed.events, ...combat.events],
  };
}
