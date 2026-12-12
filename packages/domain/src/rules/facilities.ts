import type { RandomPort } from '../prng.js';
import { startCombat } from './combat.js';
import {
  ALL_EQUIP_SLOTS,
  type AlcoSlotState,
  type DomainCatalogView,
  type DomainEvent,
  type EquipSlot,
  type FarmPlotState,
  type TrapSlotState,
  type WorldState,
} from '../state/world-state.js';
import { addItemsToBagWithOverflow, addItemsToBox, computePassiveBonuses, consumeRequiredItems, hasRequiredItems, getTotalItemCount } from './inventory.js';
import {
  computeEffectiveMutatorModifiers,
  hasRemixItemTag,
  isRemixMode,
  parseForgedItemId,
  rollInitialRemixWorldFields,
} from './remix.js';
import { advanceTime, clampVital, getMaxState, TRAP_CYCLE_HOURS } from './time.js';

function getFacilities(state: WorldState) {
  return state.facilities ?? { farm: [], traps: [], alco: [], wellWater: 10 };
}

function getTownProgress(state: WorldState) {
  return state.townProgress ?? { trampFoodCount: 0, townEventLevel: 0 };
}

function baseBuildingForChain(chainId: string): string {
  return chainId.replace(/Update$/, '');
}

function resolveTradeOfferUnitBaseValue(
  state: WorldState,
  itemId: string,
  catalog: DomainCatalogView
): number {
  const itemDef = catalog.getItem(itemId);
  if (!isRemixMode(state)) {
    return itemDef?.value ?? 0;
  }
  const { baseItemId } = parseForgedItemId(itemId);
  const remixFallback = catalog.remix?.remixBaseTradeValues?.[baseItemId];
  let baseVal = itemDef?.value ?? remixFallback ?? 0;
  if (baseVal > 0 && hasRemixItemTag(itemId, 'metal_trade', catalog)) {
    const mutMods = computeEffectiveMutatorModifiers(state, catalog);
    baseVal *= mutMods.metalTradeValueMul;
  }
  return baseVal;
}

export function upgradeBuildingChain(
  state: WorldState,
  chainId: string,
  upgradeId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const chain = catalog.getBuildingUpgradeChain?.(chainId);
  const def = chain?.[upgradeId];
  if (!chain || !def) return { ok: false, errorCode: 'UNKNOWN_UPGRADE', nextState: state, events: [] };

  const baseBld = baseBuildingForChain(chainId);
  if (!state.buildings[baseBld]?.owned) {
    return { ok: false, errorCode: 'BASE_BUILDING_NOT_OWNED', nextState: state, events: [] };
  }

  const prevList = state.buildingUpgrades?.[chainId] ?? [];
  if (prevList.includes(upgradeId)) {
    return { ok: false, errorCode: 'UPGRADE_ALREADY_OWNED', nextState: state, events: [] };
  }
  if (def.science && !prevList.includes(def.science) && !state.player.skills[def.science]) {
    return { ok: false, errorCode: 'PREREQUISITE_UPGRADE_LOCKED', nextState: state, events: [] };
  }

  const consumed = consumeRequiredItems(state, def.require ?? {});
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_MATERIALS', nextState: state, events: [] };

  const nextList = [...prevList, upgradeId];
  const newLevel = nextList.length;
  const cur: WorldState = {
    ...consumed.nextState,
    buildingUpgrades: {
      ...(consumed.nextState.buildingUpgrades ?? {}),
      [chainId]: nextList,
    },
    player: {
      ...consumed.nextState.player,
      skills: { ...consumed.nextState.player.skills, [upgradeId]: 1 },
    },
  };

  const timed = advanceTime(cur, def.timeNeed ?? catalog.balance.DEFAULT_BUILD_TIME ?? 4, catalog);
  return {
    ok: true,
    nextState: timed.nextState,
    events: [
      ...consumed.events,
      { type: 'BUILDING_UPGRADED', chainId, upgradeId, level: newLevel },
      ...timed.events,
    ],
  };
}

export function plantCrop(
  state: WorldState,
  cropId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const farmBld = catalog.initialLoadout.farmBuildingId;
  if (farmBld && !state.buildings[farmBld]?.owned) {
    return { ok: false, errorCode: 'FARM_NOT_BUILT', nextState: state, events: [] };
  }
  if (state.season === 'winter') {
    return { ok: false, errorCode: 'WINTER_FARM_FROZEN', nextState: state, events: [] };
  }
  const def = catalog.getCrop?.(cropId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_CROP', nextState: state, events: [] };

  const fac = getFacilities(state);
  const passives = computePassiveBonuses(state, catalog);
  if (fac.farm.length >= passives.farmSlotCap) {
    return { ok: false, errorCode: 'FARM_SLOTS_FULL', nextState: state, events: [] };
  }

  const consumed = consumeRequiredItems(state, def.require ?? {});
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_MATERIALS', nextState: state, events: [] };

  const slotId = `farm-${state.time.day}-${Math.round(state.time.hour * 10)}-${fac.farm.length + 1}`;
  const plot: FarmPlotState = {
    id: slotId,
    cropId,
    elapsedHours: 0,
    timeMax: def.timeMax,
    ready: false,
  };

  const cur: WorldState = {
    ...consumed.nextState,
    facilities: { ...getFacilities(consumed.nextState), farm: [...fac.farm, plot] },
  };
  const timed = advanceTime(cur, def.timeNeed ?? catalog.balance.DEFAULT_CRAFT_TIME ?? 1, catalog);
  return {
    ok: true,
    nextState: timed.nextState,
    events: [...consumed.events, { type: 'FARM_PLANTED', slotId, cropId }, ...timed.events],
  };
}

export function harvestCrop(
  state: WorldState,
  slotId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const fac = getFacilities(state);
  const plot = fac.farm.find((p) => p.id === slotId);
  if (!plot) return { ok: false, errorCode: 'UNKNOWN_FARM_SLOT', nextState: state, events: [] };
  if (!plot.ready) return { ok: false, errorCode: 'CROP_NOT_READY', nextState: state, events: [] };

  const def = catalog.getCrop?.(plot.cropId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_CROP', nextState: state, events: [] };

  const farmMul = 1 + (state.player.skills.farm ?? 0) * (catalog.getSkill?.('farm')?.buff ?? 0.1);
  const harvestAmount = Math.max(1, Math.round(def.itemAmount * farmMul));
  const nextFarm = fac.farm.filter((p) => p.id !== slotId);
  const base: WorldState = { ...state, facilities: { ...fac, farm: nextFarm } };
  const added = addItemsToBox(base, 'bag', { [def.itemGet]: harvestAmount });
  return {
    ok: true,
    nextState: added.nextState,
    events: [
      ...added.events,
      { type: 'FARM_HARVESTED', slotId, cropId: plot.cropId, itemId: def.itemGet, amount: harvestAmount },
    ],
  };
}

export function setTrap(
  state: WorldState,
  trapId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const trapBld = catalog.initialLoadout.campTrapBuildingId;
  if (trapBld && !state.buildings[trapBld]?.owned) {
    return { ok: false, errorCode: 'TRAP_NOT_BUILT', nextState: state, events: [] };
  }
  const def = catalog.getTrap?.(trapId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_TRAP', nextState: state, events: [] };
  if (def.science && !state.player.skills[def.science]) {
    return { ok: false, errorCode: 'SCIENCE_LOCKED', nextState: state, events: [] };
  }

  const fac = getFacilities(state);
  const passives = computePassiveBonuses(state, catalog);
  if (fac.traps.length >= passives.trapSlotCap) {
    return { ok: false, errorCode: 'TRAP_SLOTS_FULL', nextState: state, events: [] };
  }

  const consumed = consumeRequiredItems(state, def.require ?? {});
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_MATERIALS', nextState: state, events: [] };

  const slotId = `trap-${state.time.day}-${Math.round(state.time.hour * 10)}-${fac.traps.length + 1}`;
  const reward: Record<string, number> = {};
  for (const [k, v] of Object.entries(def.itemGet)) {
    reward[k] = v + passives.trapGetBonus;
  }
  const slot: TrapSlotState = {
    id: slotId,
    trapId,
    elapsedHours: 0,
    triggered: false,
    reward,
  };

  const cur: WorldState = {
    ...consumed.nextState,
    facilities: { ...getFacilities(consumed.nextState), traps: [...fac.traps, slot] },
  };
  const timed = advanceTime(cur, 0.5, catalog);
  return {
    ok: true,
    nextState: timed.nextState,
    events: [...consumed.events, { type: 'TRAP_SET', slotId, trapId }, ...timed.events],
  };
}

export function harvestTrap(
  state: WorldState,
  slotId: string
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const fac = getFacilities(state);
  const slot = fac.traps.find((t) => t.id === slotId);
  if (!slot) return { ok: false, errorCode: 'UNKNOWN_TRAP_SLOT', nextState: state, events: [] };
  if (!slot.triggered) return { ok: false, errorCode: 'TRAP_NOT_TRIGGERED', nextState: state, events: [] };

  const nextTraps = fac.traps.filter((t) => t.id !== slotId);
  const base: WorldState = { ...state, facilities: { ...fac, traps: nextTraps } };
  const added = addItemsToBox(base, 'bag', slot.reward);
  return {
    ok: true,
    nextState: added.nextState,
    events: [...added.events, { type: 'TRAP_HARVESTED', slotId, trapId: slot.trapId, reward: slot.reward }],
  };
}

export function removeTrap(
  state: WorldState,
  slotId: string
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const fac = getFacilities(state);
  const slot = fac.traps.find((t) => t.id === slotId);
  if (!slot) return { ok: false, errorCode: 'UNKNOWN_TRAP_SLOT', nextState: state, events: [] };

  const nextTraps = fac.traps.filter((t) => t.id !== slotId);
  return {
    ok: true,
    nextState: { ...state, facilities: { ...fac, traps: nextTraps } },
    events: [{ type: 'TRAP_REMOVED', slotId, trapId: slot.trapId }],
  };
}

export function startBrewing(
  state: WorldState,
  recipeId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const alcoBld = catalog.initialLoadout.alcoBuildingId;
  if (alcoBld && !state.buildings[alcoBld]?.owned) {
    return { ok: false, errorCode: 'ALCO_NOT_BUILT', nextState: state, events: [] };
  }
  if (state.season === 'winter') {
    return { ok: false, errorCode: 'WINTER_ALCO_FROZEN', nextState: state, events: [] };
  }
  const def = catalog.getAlcoRecipe?.(recipeId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_ALCO_RECIPE', nextState: state, events: [] };

  const fac = getFacilities(state);
  const passives = computePassiveBonuses(state, catalog);
  if (fac.alco.length >= passives.alcoSlotCap) {
    return { ok: false, errorCode: 'ALCO_SLOTS_FULL', nextState: state, events: [] };
  }

  const consumed = consumeRequiredItems(state, def.require ?? {});
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_MATERIALS', nextState: state, events: [] };

  const slotId = `alco-${state.time.day}-${Math.round(state.time.hour * 10)}-${fac.alco.length + 1}`;
  const slot: AlcoSlotState = {
    id: slotId,
    recipeId,
    elapsedHours: 0,
    timeMax: def.timeMax,
    ready: false,
  };

  const cur: WorldState = {
    ...consumed.nextState,
    facilities: { ...getFacilities(consumed.nextState), alco: [...fac.alco, slot] },
  };
  const timed = advanceTime(cur, def.timeNeed ?? catalog.balance.DEFAULT_CRAFT_TIME ?? 1, catalog);
  return {
    ok: true,
    nextState: timed.nextState,
    events: [...consumed.events, { type: 'ALCO_STARTED', slotId, recipeId }, ...timed.events],
  };
}

export function harvestBrewing(
  state: WorldState,
  slotId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const fac = getFacilities(state);
  const slot = fac.alco.find((a) => a.id === slotId);
  if (!slot) return { ok: false, errorCode: 'UNKNOWN_ALCO_SLOT', nextState: state, events: [] };
  if (!slot.ready) return { ok: false, errorCode: 'ALCO_NOT_READY', nextState: state, events: [] };

  const def = catalog.getAlcoRecipe?.(slot.recipeId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_ALCO_RECIPE', nextState: state, events: [] };

  const alcoMul = 1 + (state.player.skills.alco ?? 0) * (catalog.getSkill?.('alco')?.buff ?? 0.15);
  const harvestAmount = Math.max(1, Math.round(def.itemAmount * alcoMul));
  const nextAlco = fac.alco.filter((a) => a.id !== slotId);
  const base: WorldState = { ...state, facilities: { ...fac, alco: nextAlco } };
  const added = addItemsToBox(base, 'bag', { [def.itemGet]: harvestAmount });
  return {
    ok: true,
    nextState: added.nextState,
    events: [
      ...added.events,
      { type: 'ALCO_HARVESTED', slotId, recipeId: slot.recipeId, itemId: def.itemGet, amount: harvestAmount },
    ],
  };
}

export function drawWellWater(
  state: WorldState,
  amount: number,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const wellBld = catalog.initialLoadout.wellBuildingId;
  const waterItem = catalog.initialLoadout.wellWaterItemId;
  if (wellBld && !state.buildings[wellBld]?.owned) {
    return { ok: false, errorCode: 'WELL_NOT_BUILT', nextState: state, events: [] };
  }
  if (!waterItem) return { ok: false, errorCode: 'NO_WATER_ITEM', nextState: state, events: [] };

  const fac = getFacilities(state);
  const want = Math.max(1, Math.floor(amount));
  if (fac.wellWater < want) {
    return { ok: false, errorCode: 'WELL_EMPTY', nextState: state, events: [] };
  }
  const psCost = want;
  if (state.player.vitals.ps < psCost) {
    return { ok: false, errorCode: 'INSUFFICIENT_STAMINA', nextState: state, events: [] };
  }

  const remaining = Math.round((fac.wellWater - want) * 100) / 100;
  const base: WorldState = {
    ...state,
    facilities: { ...fac, wellWater: remaining },
    player: {
      ...state.player,
      vitals: { ...state.player.vitals, ps: clampVital(state.player.vitals.ps - psCost, getMaxState(state, 'ps', catalog)) },
    },
  };
  const added = addItemsToBox(base, 'bag', { [waterItem]: want });
  const timed = advanceTime(added.nextState, 0.5, catalog);
  return {
    ok: true,
    nextState: timed.nextState,
    events: [...added.events, { type: 'WELL_DRAWN', amount: want, remaining }, ...timed.events],
  };
}

export function useToilet(
  state: WorldState,
  action: 'excrete' | 'shower',
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  const toiletBld = catalog.initialLoadout.toiletBuildingId;
  if (toiletBld && !state.buildings[toiletBld]?.owned) {
    return { ok: false, errorCode: 'TOILET_NOT_BUILT', nextState: state, events: [] };
  }
  const passives = computePassiveBonuses(state, catalog);
  if (action === 'shower' && !passives.toiletHasShower) {
    return { ok: false, errorCode: 'SHOWER_NOT_UPGRADED', nextState: state, events: [] };
  }
  const cd = state.player.cooldowns[action] ?? 0;
  if (cd > 0) {
    return { ok: false, errorCode: 'COOLDOWN_ACTIVE', nextState: state, events: [] };
  }

  let cur: WorldState = {
    ...state,
    player: {
      ...state.player,
      cooldowns: { ...state.player.cooldowns, [action]: 24 },
    },
  };
  const events: DomainEvent[] = [];

  if (action === 'excrete') {
    const outItem = catalog.initialLoadout.toiletOutputItemId;
    if (outItem) {
      const added = addItemsToBox(cur, 'bag', { [outItem]: 2 });
      cur = added.nextState;
      events.push(...added.events);
    }
    const timed = advanceTime(cur, 0.5, catalog);
    return { ok: true, nextState: timed.nextState, events: [...events, { type: 'TOILET_USED', action }, ...timed.events] };
  }

  // shower restores sanity & stamina
  const timed = advanceTime(cur, 1, catalog);
  const prev = timed.nextState.player.vitals;
  const nextVitals = {
    ...prev,
    san: clampVital(prev.san + 25, getMaxState(timed.nextState, 'san', catalog)),
    ps: clampVital(prev.ps + 15, getMaxState(timed.nextState, 'ps', catalog)),
  };
  return {
    ok: true,
    nextState: { ...timed.nextState, player: { ...timed.nextState.player, vitals: nextVitals } },
    events: [
      { type: 'TOILET_USED', action },
      ...timed.events,
      { type: 'VITALS_CHANGED', delta: { san: nextVitals.san - prev.san, ps: nextVitals.ps - prev.ps }, reason: 'shower' },
    ],
  };
}

export function executeTrade(
  state: WorldState,
  tradeId: string,
  count: number,
  payItemId: string | undefined,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const tradePlace = catalog.initialLoadout.tradePlaceId;
  if (tradePlace && (state.scene.current !== 'place' || state.scene.placeId !== tradePlace)) {
    return { ok: false, errorCode: 'NOT_AT_TRADE_PLACE', nextState: state, events: [] };
  }
  const def = catalog.getTrade?.(tradeId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_TRADE', nextState: state, events: [] };
  if (def.day && state.time.day < def.day) {
    return { ok: false, errorCode: 'TRADE_DAY_LOCKED', nextState: state, events: [] };
  }
  if (def.season && state.season !== def.season) {
    return { ok: false, errorCode: 'TRADE_SEASON_LOCKED', nextState: state, events: [] };
  }

  const maxStock = computeTradeMaxStock(def.max, state, catalog);
  const tState = state.trades?.[tradeId] ?? { stock: maxStock, refreshRemainingHours: def.time };
  const qty = Math.max(1, Math.floor(count));
  if (tState.stock < qty) {
    return { ok: false, errorCode: 'TRADE_OUT_OF_STOCK', nextState: state, events: [] };
  }

  const currencyId = payItemId ?? catalog.initialLoadout.tradeCurrencyItemId ?? '';
  const giveDef = catalog.getItem(def.give);
  const payDef = catalog.getItem(currencyId);
  if (!giveDef || !payDef) {
    return { ok: false, errorCode: 'UNKNOWN_ITEM', nextState: state, events: [] };
  }

  const isCoupon = currencyId === catalog.initialLoadout.tradeCouponItemId;
  const discount = isCoupon ? (catalog.balance.TRADE_MUL ?? 0.75) : 1;
  const giveVal = Math.max(1, giveDef.value ?? 5);
  const payVal = Math.max(1, resolveTradeOfferUnitBaseValue(state, currencyId, catalog) || (payDef.value ?? 30));
  const payCount = Math.max(1, Math.ceil((giveVal * qty * discount) / payVal));

  const consumed = consumeRequiredItems(state, { [currencyId]: payCount });
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_PAYMENT', nextState: state, events: [] };

  const added = addItemsToBox(consumed.nextState, 'bag', { [def.give]: qty });
  const nextState: WorldState = {
    ...added.nextState,
    trades: {
      ...(added.nextState.trades ?? {}),
      [tradeId]: { ...tState, stock: tState.stock - qty },
    },
  };
  return {
    ok: true,
    nextState,
    events: [
      ...consumed.events,
      ...added.events,
      { type: 'TRADE_EXECUTED', tradeId, giveItemId: def.give, giveCount: qty, payItemId: currencyId, payCount },
    ],
  };
}

export function describeTrampDialog(foodValue: number): string {
  if (foodValue >= 50) return '太感谢了，上帝保佑你...（他告诉你银溪镇的方位，银溪镇已解锁！）';
  if (foodValue >= 20) return '谢谢你...还有吗...';
  return '求你了，能不能给我一点食物。。。';
}

export function feedTramp(
  state: WorldState,
  foodItemId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const def = catalog.getItem(foodItemId);
  if (!def || (def.type !== 'food' && def.type !== 'cooked')) {
    return { ok: false, errorCode: 'TRAMP_WANTS_FOOD', nextState: state, events: [] };
  }
  const consumed = consumeRequiredItems(state, { [foodItemId]: 1 });
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state, events: [] };

  const effectSum = (def.effect?.full ?? 0) + (def.effect?.moist ?? 0) + (def.effect?.hp ?? 0);
  const baseVal =
    typeof def.value === 'number' && def.value > 0
      ? def.value
      : Math.max(5, effectSum > 0 ? effectSum : 15);
  const valueAdded = Math.round(baseVal * (def.isDrink ? 0.5 : 1) * 10) / 10;
  const sanGained = Math.round((valueAdded / 5) * 10) / 10;

  const tp = getTownProgress(consumed.nextState);
  const totalFed = tp.trampFoodCount + 1;
  const totalValue = Math.round(((tp.trampFoodValue ?? 0) + valueAdded) * 10) / 10;
  const trampEventId = catalog.initialLoadout.trampEventId;
  const unlockedTown = totalValue >= 50;
  const dialog = describeTrampDialog(totalValue);
  const nextEvents =
    unlockedTown && trampEventId
      ? { ...consumed.nextState.events, [trampEventId]: { experienced: true } }
      : consumed.nextState.events;

  const nextSan = clampVital(consumed.nextState.player.vitals.san + sanGained, getMaxState(consumed.nextState, 'san', catalog));
  return {
    ok: true,
    nextState: {
      ...consumed.nextState,
      player: {
        ...consumed.nextState.player,
        vitals: { ...consumed.nextState.player.vitals, san: nextSan },
      },
      townProgress: { ...tp, trampFoodCount: totalFed, trampFoodValue: totalValue },
      events: nextEvents,
    },
    events: [
      ...consumed.events,
      { type: 'VITALS_CHANGED', delta: { san: sanGained }, reason: 'tramp_charity' },
      { type: 'TRAMP_FED', totalFed, valueAdded, totalValue, sanGained, dialog, unlockedTown },
    ],
  };
}

export function triggerTownEvent(
  state: WorldState,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const tradePlace = catalog.initialLoadout.tradePlaceId;
  if (tradePlace && (state.scene.current !== 'place' || state.scene.placeId !== tradePlace)) {
    return { ok: false, errorCode: 'NOT_AT_TRADE_PLACE', nextState: state, events: [] };
  }
  const tp = getTownProgress(state);
  const nextLevel = tp.townEventLevel + 1;
  let cur: WorldState = {
    ...state,
    townProgress: { ...tp, townEventLevel: nextLevel },
  };
  const events: DomainEvent[] = [{ type: 'TOWN_EVENT_TRIGGERED', level: nextLevel }];
  const couponId = catalog.initialLoadout.tradeCouponItemId;
  if (couponId) {
    const added = addItemsToBox(cur, 'bag', { [couponId]: 1 });
    cur = added.nextState;
    events.push(...added.events);
  }
  const timed = advanceTime(cur, 1, catalog);
  return { ok: true, nextState: timed.nextState, events: [...events, ...timed.events] };
}

export function learnSkill(
  state: WorldState,
  skillId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const def = catalog.getSkill?.(skillId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_SKILL', nextState: state, events: [] };

  const curLevel = state.player.skills[skillId] ?? 0;
  if (def.one && curLevel >= 1) {
    return { ok: false, errorCode: 'SKILL_MAX_LEVEL', nextState: state, events: [] };
  }

  const costItemId = catalog.initialLoadout.skillCurrencyItemId ?? '';
  const costCount = (def.cost ?? 2) + curLevel * (def.costInc ?? 2);
  if (costItemId && costCount > 0) {
    const consumed = consumeRequiredItems(state, { [costItemId]: costCount });
    if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_MATERIALS', nextState: state, events: [] };
    const nextLevel = curLevel + 1;
    const nextState: WorldState = {
      ...consumed.nextState,
      player: {
        ...consumed.nextState.player,
        skills: { ...consumed.nextState.player.skills, [skillId]: nextLevel },
      },
    };
    return {
      ok: true,
      nextState,
      events: [
        ...consumed.events,
        { type: 'SKILL_LEARNED', skillId, name: def.name, level: nextLevel, costItemId, costCount },
      ],
    };
  }

  const nextLevel = curLevel + 1;
  return {
    ok: true,
    nextState: {
      ...state,
      player: { ...state.player, skills: { ...state.player.skills, [skillId]: nextLevel } },
    },
    events: [{ type: 'SKILL_LEARNED', skillId, name: def.name, level: nextLevel, costItemId, costCount: 0 }],
  };
}

export function chooseFaction(
  state: WorldState,
  factionId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const factions = catalog.initialLoadout.factions ?? [];
  const def = factions.find((f) => f.id === factionId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_FACTION', nextState: state, events: [] };
  if (state.faction?.choice) {
    return { ok: false, errorCode: 'FACTION_ALREADY_CHOSEN', nextState: state, events: [] };
  }

  const nextSkills = {
    ...state.player.skills,
    [def.skillId]: Math.max(1, state.player.skills[def.skillId] ?? 0),
  };
  const nextEvents = def.oppositeEventId
    ? { ...state.events, [def.oppositeEventId]: { experienced: true } }
    : state.events;

  const base: WorldState = {
    ...state,
    faction: { choice: def.id, suppliesClaimed: true },
    events: nextEvents,
    player: { ...state.player, skills: nextSkills },
  };
  const added = addItemsToBox(base, 'bag', def.supplyItems);
  const timed = advanceTime(added.nextState, 4, catalog);
  return {
    ok: true,
    nextState: timed.nextState,
    events: [
      ...added.events,
      {
        type: 'FACTION_CHOSEN',
        factionId: def.id,
        name: def.name,
        lockedFactionId: def.oppositeId,
        skillId: def.skillId,
        supplyItems: def.supplyItems,
      },
      ...timed.events,
    ],
  };
}

export function attemptTheft(
  state: WorldState,
  catalog: DomainCatalogView,
  rng: RandomPort
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const cfg = catalog.initialLoadout.thiefConfig;
  if (!cfg) return { ok: false, errorCode: 'THEFT_UNAVAILABLE', nextState: state, events: [] };
  if (state.scene.current !== 'place' || state.scene.placeId !== cfg.placeId) {
    return { ok: false, errorCode: 'NOT_AT_THEFT_PLACE', nextState: state, events: [] };
  }
  if (getTotalItemCount(state, cfg.requiredItemId) < 1) {
    return { ok: false, errorCode: 'THEFT_ITEM_REQUIRED', nextState: state, events: [] };
  }
  if ((state.player.cooldowns.thief ?? 0) > 0) {
    return { ok: false, errorCode: 'THEFT_ON_COOLDOWN', nextState: state, events: [] };
  }

  const bonus = ((state.player.skills.agile ?? 0) + (state.player.skills.lucky ?? 0)) * 0.04;
  const chance = Math.min(0.95, Math.max(0.15, cfg.baseSuccessChance + bonus));
  const roll = rng.next();
  const baseWithCd: WorldState = {
    ...state,
    rngState: rng.getState(),
    player: {
      ...state.player,
      cooldowns: { ...state.player.cooldowns, thief: cfg.cooldownHours },
    },
  };

  if (roll < chance) {
    const pick = cfg.lootPool[Math.floor(rng.next() * cfg.lootPool.length)] ?? cfg.lootPool[0]!;
    const loot: Record<string, number> = { [pick.itemId]: pick.count };
    const added = addItemsToBagWithOverflow({ ...baseWithCd, rngState: rng.getState() }, loot, catalog);
    const timed = advanceTime(added.nextState, 1, catalog);
    return {
      ok: true,
      nextState: timed.nextState,
      events: [
        ...added.events,
        { type: 'THEFT_RESOLVED', success: true, loot },
        ...timed.events,
      ],
    };
  }

  const penaltyHp = 15;
  const nextHp = clampVital(baseWithCd.player.vitals.hp - penaltyHp, getMaxState(baseWithCd, 'hp', catalog));
  const nextSan = clampVital(baseWithCd.player.vitals.san - 10, getMaxState(baseWithCd, 'san', catalog));
  const injured: WorldState = {
    ...baseWithCd,
    player: {
      ...baseWithCd.player,
      vitals: { ...baseWithCd.player.vitals, hp: nextHp, san: nextSan },
    },
  };
  const timed = advanceTime(injured, 1, catalog);
  const events: DomainEvent[] = [
    { type: 'THEFT_RESOLVED', success: false, penaltyHp, guardMonsterId: cfg.guardMonsterId },
    ...timed.events,
  ];
  if (!timed.nextState.dead && cfg.guardMonsterId && catalog.getMonster(cfg.guardMonsterId)) {
    const ambush = startCombat(timed.nextState, cfg.guardMonsterId, catalog, rng);
    if (ambush.ok) {
      return { ok: true, nextState: ambush.nextState, events: [...events, ...ambush.events] };
    }
  }
  return { ok: true, nextState: timed.nextState, events };
}

export function toggleSecurityItem(
  state: WorldState,
  itemId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  if (!catalog.getItem(itemId)) {
    return { ok: false, errorCode: 'UNKNOWN_ITEM', nextState: state, events: [] };
  }
  const secSciId = catalog.initialLoadout.securityBoxScienceId;
  const secLevel = secSciId ? (state.player.skills[secSciId] ?? 0) : 0;
  const capacity = 2 + secLevel * 2;
  const current = [...(state.protectedItems ?? [])];
  const idx = current.indexOf(itemId);
  if (idx >= 0) {
    current.splice(idx, 1);
  } else {
    if (current.length >= capacity) {
      return { ok: false, errorCode: 'SECURITY_BOX_FULL', nextState: state, events: [] };
    }
    current.push(itemId);
  }
  return {
    ok: true,
    nextState: { ...state, protectedItems: current },
    events: [{ type: 'SECURITY_BOX_UPDATED', protectedItems: current, capacity }],
  };
}

export function normalizeWorldState(state: WorldState, catalog: DomainCatalogView): WorldState {
  let cur = state;

  // -1. Self-heal worldMode (legacy saves default cleanly to 'classic' with 0 Remix leakage)
  if (cur.worldMode !== 'classic' && cur.worldMode !== 'remix') {
    cur = { ...cur, worldMode: 'classic' };
  } else if (
    cur.worldMode === 'remix' &&
    (!cur.activeMutators || !cur.potionDisguises || !cur.regionEcologies)
  ) {
    const rolled = rollInitialRemixWorldFields(cur.seed, catalog);
    cur = {
      ...cur,
      activeMutators: cur.activeMutators ?? rolled.activeMutators,
      mutatorsActivatedAlerted: cur.mutatorsActivatedAlerted ?? false,
      potionDisguises: cur.potionDisguises ?? rolled.potionDisguises,
      identifiedItems: cur.identifiedItems ?? {},
      regionEcologies: cur.regionEcologies ?? rolled.regionEcologies,
    };
  }

  // 0. Self-heal legacy 4-slot saves into 6 independent EquipSlots (weapon/head/body/hand/foot/neck)
  const rawEquip = (cur.player.equip ?? {}) as Partial<Record<EquipSlot, string | null>>;
  const nextEquipMigrated: Record<EquipSlot, string | null> = {
    weapon: rawEquip.weapon ?? null,
    head: rawEquip.head ?? null,
    body: rawEquip.body ?? null,
    hand: rawEquip.hand ?? null,
    foot: rawEquip.foot ?? null,
    neck: rawEquip.neck ?? null,
  };
  let equipChanged = rawEquip.weapon === undefined || rawEquip.neck === undefined;
  if (nextEquipMigrated.hand) {
    const handDef = catalog.getItem(nextEquipMigrated.hand);
    if (handDef && handDef.equipType !== 'hand') {
      if (handDef.equipType === 'neck') {
        if (!nextEquipMigrated.neck) nextEquipMigrated.neck = nextEquipMigrated.hand;
        nextEquipMigrated.hand = null;
        equipChanged = true;
      } else if (handDef.type === 'weapon' || handDef.type === 'tool') {
        if (!nextEquipMigrated.weapon) nextEquipMigrated.weapon = nextEquipMigrated.hand;
        nextEquipMigrated.hand = null;
        equipChanged = true;
      }
    }
  }
  if (equipChanged) {
    cur = {
      ...cur,
      player: {
        ...cur.player,
        equip: nextEquipMigrated,
      },
    };
  }

  // 1. Self-heal Tramp legacy save divergence
  const trampEvId = catalog.initialLoadout.trampEventId;
  const tradePlaceId = catalog.initialLoadout.tradePlaceId;
  const tp = cur.townProgress ?? { trampFoodCount: 0, trampFoodValue: 0, townEventLevel: 0 };
  const trampDone = Boolean(
    (trampEvId && cur.events[trampEvId]?.experienced) ||
    (tp.trampFoodValue ?? 0) >= 50 ||
    (tradePlaceId && cur.places[tradePlaceId]?.visited)
  );
  if (trampDone) {
    const nextEvents =
      trampEvId && !cur.events[trampEvId]?.experienced
        ? { ...cur.events, [trampEvId]: { experienced: true } }
        : cur.events;
    const nextFoodValue = Math.max(50, tp.trampFoodValue ?? 0);
    if (nextEvents !== cur.events || nextFoodValue !== tp.trampFoodValue) {
      cur = {
        ...cur,
        events: nextEvents,
        townProgress: { ...tp, trampFoodValue: nextFoodValue },
      };
    }
  }

  // 2. Self-heal legacy saves with broken/zero-durability residual items (durable <= 0)
  const brokenEntries = Object.entries(cur.player.durable).filter(([, v]) => v <= 0);
  if (brokenEntries.length > 0) {
    const nextDurable: Record<string, number> = { ...cur.player.durable };
    const nextEquip = { ...cur.player.equip };
    const containers: Record<string, { items: Record<string, number>; capacity: number; isDone?: boolean }> = {};
    for (const [k, v] of Object.entries(cur.containers)) {
      containers[k] = { ...v, items: { ...v.items } };
    }
    const passives = computePassiveBonuses(cur, catalog);

    for (const [itemId] of brokenEntries) {
      for (const boxId of ['bag', 'bigBox'] as const) {
        const box = containers[boxId];
        if (!box) continue;
        const have = box.items[itemId] ?? 0;
        if (have > 0) {
          if (have <= 1) delete box.items[itemId];
          else box.items[itemId] = have - 1;
          break;
        }
      }
      const remaining = Object.values(containers).reduce((sum, b) => sum + (b.items[itemId] ?? 0), 0);
      const def = catalog.getItem(itemId);
      if (remaining > 0 && def?.durable && def.durable > 0) {
        nextDurable[itemId] = def.durable + passives.durableBonus;
      } else {
        delete nextDurable[itemId];
        for (const slot of ALL_EQUIP_SLOTS) {
          if (nextEquip[slot] === itemId) nextEquip[slot] = null;
        }
      }
    }

    cur = {
      ...cur,
      containers,
      player: {
        ...cur.player,
        equip: nextEquip,
        durable: nextDurable,
      },
    };
  }

  // 3. Self-heal legacy saves with stuck/overflowed waiting traps (elapsedHours >= TRAP_CYCLE_HOURS or invalid)
  const fac = cur.facilities;
  if (fac && fac.traps.length > 0) {
    const passives = computePassiveBonuses(cur, catalog);
    let trapsChanged = false;
    const healedTraps = fac.traps.map((t) => {
      if (t.triggered) return t;
      const def = catalog.getTrap?.(t.trapId);
      const baseChance = def?.chance ?? catalog.balance.DEFAULT_TRAP_CHANCE ?? 0.2;
      if (!Number.isFinite(t.elapsedHours) || t.elapsedHours < 0) {
        trapsChanged = true;
        return { ...t, elapsedHours: 0 };
      }
      if (baseChance > 0 && t.elapsedHours >= TRAP_CYCLE_HOURS) {
        trapsChanged = true;
        const effChance = Math.min(1, Math.max(0.05, baseChance + passives.trapChanceBonus));
        const maxHours = Math.max(1, Math.ceil(1 / effChance)) * TRAP_CYCLE_HOURS;
        if (t.elapsedHours >= maxHours) {
          return { ...t, elapsedHours: 0, triggered: true };
        }
        const rem = Math.round((t.elapsedHours % TRAP_CYCLE_HOURS) * 100) / 100;
        return { ...t, elapsedHours: rem };
      }
      return t;
    });
    if (trapsChanged) {
      cur = { ...cur, facilities: { ...fac, traps: healedTraps } };
    }
  }

  return cur;
}

export function computeTradeMaxStock(
  baseMax: number | undefined,
  state: WorldState,
  catalog: DomainCatalogView
): number {
  const passives = computePassiveBonuses(state, catalog);
  const sellerBuff = catalog.getSkill?.('seller')?.buff ?? 1;
  const sellerLevel = (state.player.skills.seller ?? 0) * sellerBuff;
  return Math.round((baseMax || 100) * (0.5 * passives.beaconMaxCount + 1) * (1 + sellerLevel));
}

export function ensureActiveMarketQueue(
  state: WorldState,
  catalog: DomainCatalogView
): readonly { readonly tradeId: string; readonly remainingHours: number }[] {
  const tradeEvId = catalog.initialLoadout.tradeEventId;
  const unlocked = !tradeEvId || Boolean(state.events[tradeEvId]?.experienced);
  if (!unlocked) return [];
  if (state.activeMarketMerchants !== undefined) {
    return state.activeMarketMerchants;
  }
  const eligible = (catalog.listTradeIds?.() ?? []).filter((tid) => {
    const def = catalog.getTrade?.(tid);
    if (!def) return false;
    if (def.day && state.time.day < def.day) return false;
    if (def.season && state.season !== def.season) return false;
    return true;
  });
  if (eligible.length === 0) return [];
  // Deterministic initial 2-4 visiting merchants (3 by default if >= 3 eligible)
  const targetCount = Math.min(eligible.length, 3);
  const picked: Array<{ readonly tradeId: string; readonly remainingHours: number }> = [];
  const usedNames = new Set<string>();
  const startOffset = Math.abs((state.seed + state.time.day * 7) % eligible.length);
  for (let i = 0; i < eligible.length && picked.length < targetCount; i++) {
    const tid = eligible[(startOffset + i * 3) % eligible.length]!;
    const def = catalog.getTrade?.(tid);
    if (!def || usedNames.has(def.name)) continue;
    usedNames.add(def.name);
    picked.push({ tradeId: tid, remainingHours: def.time || 24 });
  }
  return picked;
}

export function evaluateBarterOffer(
  state: WorldState,
  tradeId: string,
  count: number,
  offerItems: Readonly<Record<string, number>>,
  catalog: DomainCatalogView
): {
  readonly wantValue: number;
  readonly offerValue: number;
  readonly canExecute: boolean;
  readonly disabledReason?: string;
} {
  const tradeEvId = catalog.initialLoadout.tradeEventId;
  const marketUnlocked = !tradeEvId || Boolean(state.events[tradeEvId]?.experienced);
  if (!marketUnlocked) {
    return { wantValue: 0, offerValue: 0, canExecute: false, disabledReason: '尚未解锁集市' };
  }
  const def = catalog.getTrade?.(tradeId);
  if (!def) {
    return { wantValue: 0, offerValue: 0, canExecute: false, disabledReason: '未知交易项' };
  }
  if (def.day && state.time.day < def.day) {
    return { wantValue: 0, offerValue: 0, canExecute: false, disabledReason: `第 ${def.day} 日后开放` };
  }
  if (def.season && state.season !== def.season) {
    return { wantValue: 0, offerValue: 0, canExecute: false, disabledReason: '当前季节未开放' };
  }
  const qty = Math.floor(count);
  if (!Number.isFinite(qty) || qty < 1) {
    return { wantValue: 0, offerValue: 0, canExecute: false, disabledReason: '购买数量需至少为 1' };
  }
  const tState = state.trades?.[tradeId] ?? { stock: def.max, refreshRemainingHours: def.time };
  const giveDef = catalog.getItem(def.give);
  const wantValue = Math.round((giveDef?.value ?? 10) * qty * 100) / 100;

  const couponId = catalog.initialLoadout.tradeCouponItemId;
  const tradeMul = catalog.balance.TRADE_MUL ?? 0.75;
  let rawOffer = 0;
  const cleanOffer: Record<string, number> = {};
  for (const [itemId, amt] of Object.entries(offerItems)) {
    const n = Math.floor(amt);
    if (n <= 0) continue;
    cleanOffer[itemId] = n;
    const baseVal = resolveTradeOfferUnitBaseValue(state, itemId, catalog);
    const unitVal = itemId === couponId ? (baseVal || 30) : baseVal * tradeMul;
    rawOffer += unitVal * n;
  }
  const offerValue = Math.round(rawOffer * 100) / 100;

  if (tState.stock < qty) {
    return { wantValue, offerValue, canExecute: false, disabledReason: '商人库存不足' };
  }
  if (!hasRequiredItems(state, cleanOffer)) {
    return { wantValue, offerValue, canExecute: false, disabledReason: '出价物品不足' };
  }
  if (offerValue < wantValue) {
    return { wantValue, offerValue, canExecute: false, disabledReason: '出价总值不足' };
  }
  return { wantValue, offerValue, canExecute: true };
}

export function executeBarterTrade(
  state: WorldState,
  tradeId: string,
  count: number,
  offerItems: Readonly<Record<string, number>>,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const evalRes = evaluateBarterOffer(state, tradeId, count, offerItems, catalog);
  if (!evalRes.canExecute) {
    return { ok: false, errorCode: 'BARTER_REJECTED', nextState: state, events: [] };
  }
  const def = catalog.getTrade!(tradeId)!;
  const qty = Math.floor(count);
  const cleanOffer: Record<string, number> = {};
  for (const [k, v] of Object.entries(offerItems)) {
    const n = Math.floor(v);
    if (n > 0) cleanOffer[k] = n;
  }

  const consumed = consumeRequiredItems(state, cleanOffer);
  if (!consumed.ok) {
    return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state, events: [] };
  }

  const added = addItemsToBox(consumed.nextState, 'bag', { [def.give]: qty });
  const maxStock = computeTradeMaxStock(def.max, state, catalog);
  const tState = added.nextState.trades?.[tradeId] ?? { stock: maxStock, refreshRemainingHours: def.time };
  const nextTrades = {
    ...(added.nextState.trades ?? {}),
    [tradeId]: { ...tState, stock: Math.max(0, tState.stock - qty) },
  };
  const currentQueue = ensureActiveMarketQueue(added.nextState, catalog);
  const nextQueue = currentQueue.filter((m) => m.tradeId !== tradeId);
  const firstOfferId = Object.keys(cleanOffer)[0] ?? '';
  const totalOfferCount = Object.values(cleanOffer).reduce((a, b) => a + b, 0);

  return {
    ok: true,
    nextState: {
      ...added.nextState,
      trades: nextTrades,
      activeMarketMerchants: nextQueue,
    },
    events: [
      ...consumed.events,
      ...added.events,
      {
        type: 'TRADE_EXECUTED',
        tradeId,
        giveItemId: def.give,
        giveCount: qty,
        payItemId: firstOfferId,
        payCount: totalOfferCount,
      },
    ],
  };
}
