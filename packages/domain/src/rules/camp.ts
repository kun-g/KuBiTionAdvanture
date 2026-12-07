import type { RandomPort } from '../prng.js';
import {
  isBuildingUnlocked,
  type DomainCatalogView,
  type DomainEvent,
  type WorldState,
} from '../state/world-state.js';
import { startCombat } from './combat.js';
import { addItemsToBox, computePassiveBonuses, consumeRequiredItems } from './inventory.js';
import { advanceTime, clampVital } from './time.js';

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
  const count = Math.max(1, Math.floor(times));
  const placeState = state.places[placeId];
  const remain = placeState?.remainingResources[resourceId] ?? resDef.initAmount ?? 15;
  if (remain < count) {
    return { ok: false, errorCode: 'RESOURCE_DEPLETED', nextState: state, events: [] };
  }

  const passives = computePassiveBonuses(state, catalog);
  const psCost = Math.round((resDef.require?.ps ?? 0) * count * passives.collectCostMul * 100) / 100;
  if (state.player.vitals.ps < psCost) {
    return { ok: false, errorCode: 'INSUFFICIENT_STAMINA', nextState: state, events: [] };
  }

  const gained: Record<string, number> = {};
  for (const [itemId, amt] of Object.entries(resDef.things)) {
    gained[itemId] = amt * count;
  }

  let cur: WorldState = {
    ...state,
    player: {
      ...state.player,
      vitals: { ...state.player.vitals, ps: clampVital(state.player.vitals.ps - psCost, catalog.balance.MAX_STATE) },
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

  const nextGroundLoot: Record<string, number> = { ...(cur.groundLoot ?? {}) };
  for (const [itemId, amt] of Object.entries(gained)) {
    nextGroundLoot[itemId] = (nextGroundLoot[itemId] ?? 0) + amt;
  }
  cur = { ...cur, groundLoot: nextGroundLoot };
  const timeSpent = Math.max(0.1, Math.round(resDef.timeNeed * count * passives.collectCostMul * 100) / 100);
  const timed = advanceTime(cur, timeSpent, catalog);
  let nextState = timed.nextState;
  const events: DomainEvent[] = [{ type: 'GROUND_LOOT_ADDED', items: gained }, ...timed.events];

  // Organic wild encounter roll based on place's monster pool
  if (rng && !nextState.dead && !nextState.battle.active && placeDef.mst) {
    const validMonsters = Object.keys(placeDef.mst).filter((id) => Boolean(catalog.getMonster(id)));
    if (validMonsters.length > 0) {
      const roll = rng.next();
      if (roll < 0.25) {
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

  const timed = advanceTime(cur, def.timeNeed ?? 4, catalog);
  return { ok: true, nextState: timed.nextState, events: [...events, ...timed.events] };
}

export function craftItem(
  state: WorldState,
  station: 'make' | 'alchemy' | 'magic',
  recipeId: string,
  count: number,
  catalog: DomainCatalogView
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
  const n = Math.max(1, Math.floor(count));
  const totalReq: Record<string, number> = {};
  for (const [k, v] of Object.entries(def.require ?? {})) totalReq[k] = v * n;

  const consumed = consumeRequiredItems(state, totalReq);
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_MATERIALS', nextState: state, events: [] };

  const passives = computePassiveBonuses(consumed.nextState, catalog);
  const yieldCount = (def.amount ?? 1) * n;
  const added = addItemsToBox(consumed.nextState, 'bag', { [recipeId]: yieldCount });
  const craftHours = Math.max(0.1, Math.round((def.timeNeed ?? 1) * n * passives.makeSpeedMul * 100) / 100);
  const timed = advanceTime(added.nextState, craftHours, catalog);
  return {
    ok: true,
    nextState: timed.nextState,
    events: [...consumed.events, ...added.events, ...timed.events],
  };
}

export function cookRecipe(
  state: WorldState,
  outputItemId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const recipe = catalog.getCookRecipes().find((r) => r.name === outputItemId);
  if (!recipe) return { ok: false, errorCode: 'UNKNOWN_COOK_RECIPE', nextState: state, events: [] };

  const req: Record<string, number> = {};
  for (const ing of recipe.require) req[ing] = (req[ing] ?? 0) + 1;

  const consumed = consumeRequiredItems(state, req);
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_MATERIALS', nextState: state, events: [] };

  const added = addItemsToBox(consumed.nextState, 'bag', { [outputItemId]: 1 });
  const passives = computePassiveBonuses(added.nextState, catalog);
  const cookHours = Math.max(0.1, Math.round(catalog.balance.COOK_TIME_NEED * passives.cookSpeedMul * 100) / 100);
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
  const timed = advanceTime(nextState, def.timeNeed ?? 2, catalog);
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
): { readonly hours: number; readonly ps: number; readonly hp: number; readonly san: number; readonly sleepBonus: number; readonly tierLabel: string } {
  const h = Math.max(1, Math.min(12, Math.floor(hours)));
  const passives = computePassiveBonuses(state, catalog);
  const ownedUpgrades = state.buildingUpgrades?.sleepPlaceUpdate ?? [];
  const sleepOwned = Object.entries(state.buildings).some(
    ([bid, bst]) => bst.owned && bid.toLowerCase().includes('sleep')
  );
  const sleepBonus = Math.round((sleepOwned ? 1.3 : 1.0) * passives.sleepBonusMul * 100) / 100;
  const lastUpgradeId = ownedUpgrades[ownedUpgrades.length - 1];
  const tierLabel = lastUpgradeId
    ? (catalog.getItem(lastUpgradeId)?.name ?? lastUpgradeId)
    : sleepOwned
      ? '简易床铺'
      : '地板';
  return {
    hours: h,
    ps: Math.round(h * 10 * sleepBonus),
    hp: Math.round(h * 3 * sleepBonus),
    san: Math.round(h * 4 * sleepBonus),
    sleepBonus,
    tierLabel,
  };
}

export function sleepAtCamp(
  state: WorldState,
  hours: number,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const h = Math.max(1, Math.min(12, Math.floor(hours)));
  const max = catalog.balance.MAX_STATE;
  const timed = advanceTime(state, h, catalog);
  if (timed.nextState.dead) {
    return { ok: true, nextState: timed.nextState, events: timed.events };
  }
  const passives = computePassiveBonuses(state, catalog);
  const sleepBonus = (state.buildings.sleepPlace?.owned ? 1.3 : 1.0) * passives.sleepBonusMul;
  const prev = timed.nextState.player.vitals;
  const nextVitals = {
    ...prev,
    ps: clampVital(prev.ps + h * 10 * sleepBonus, max),
    hp: clampVital(prev.hp + h * 3 * sleepBonus, max),
    san: clampVital(prev.san + h * 4 * sleepBonus, max),
  };
  return {
    ok: true,
    nextState: {
      ...timed.nextState,
      player: { ...timed.nextState.player, vitals: nextVitals },
    },
    events: [
      ...timed.events,
      {
        type: 'VITALS_CHANGED',
        delta: {
          ps: nextVitals.ps - prev.ps,
          hp: nextVitals.hp - prev.hp,
          san: nextVitals.san - prev.san,
        },
        reason: 'sleep',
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
  const psCost = Math.max(2, Math.round(10 * passives.collectCostMul));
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
    const qty = 1 + (rng.next() < 0.45 ? 1 : 0);
    gained[chosenId] = (gained[chosenId] ?? 0) + qty;
  }

  const nextGroundLoot: Record<string, number> = { ...(state.groundLoot ?? {}) };
  for (const [itemId, amt] of Object.entries(gained)) {
    nextGroundLoot[itemId] = (nextGroundLoot[itemId] ?? 0) + amt;
  }

  const cur: WorldState = {
    ...state,
    rngState: rng.getState(),
    groundLoot: nextGroundLoot,
    player: {
      ...state.player,
      vitals: { ...state.player.vitals, ps: clampVital(state.player.vitals.ps - psCost, catalog.balance.MAX_STATE) },
    },
  };
  const timeSpent = Math.max(0.5, Math.round(1.5 * passives.collectCostMul * 100) / 100);
  const timed = advanceTime(cur, timeSpent, catalog);
  let nextState = timed.nextState;
  const events: DomainEvent[] = [
    { type: 'SCAVENGE_COMPLETED', placeId, items: gained },
    { type: 'GROUND_LOOT_ADDED', items: gained },
    ...timed.events,
  ];

  // Organic 20% wild encounter roll while scavenging
  if (!nextState.dead && !nextState.battle.active && placeDef.mst) {
    const validMonsters = Object.keys(placeDef.mst).filter((id) => Boolean(catalog.getMonster(id)));
    if (validMonsters.length > 0 && rng.next() < 0.2) {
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
      vitals: { ...state.player.vitals, ps: clampVital(state.player.vitals.ps - psCost, catalog.balance.MAX_STATE) },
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
