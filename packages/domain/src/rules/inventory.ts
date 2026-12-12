import { ALL_EQUIP_SLOTS, type DomainCatalogView, type DomainEvent, type EquipSlot, type PassiveBonuses, type WorldState } from '../state/world-state.js';
import {
  computeEffectiveMutatorModifiers,
  getPotionDisguiseForItem,
  hasRemixItemTag,
  isItemUnidentified,
  isRemixMode,
  MIN_SPEED_OR_COST_MULTIPLIER,
  resolveRemixItemToken,
} from './remix.js';
import { clampVital, getMaxState } from './time.js';

export function getAccessibleBoxIds(state: WorldState): readonly string[] {
  const atHome =
    state.scene.current === 'home' ||
    (state.battle.active && state.battle.returnScene?.current === 'home');
  if (atHome) {
    return Object.keys(state.containers);
  }
  return state.containers.bag ? ['bag'] : [];
}

export function getTotalItemCount(state: WorldState, itemId: string): number {
  let total = 0;
  for (const boxId of getAccessibleBoxIds(state)) {
    const box = state.containers[boxId];
    if (box) total += box.items[itemId] ?? 0;
  }
  return total;
}

export function hasRequiredItems(state: WorldState, require: Readonly<Record<string, number>>): boolean {
  for (const [id, need] of Object.entries(require)) {
    if (getTotalItemCount(state, id) < need) return false;
  }
  return true;
}

export function computePassiveBonuses(state: WorldState, catalog: DomainCatalogView): PassiveBonuses {
  const ownedIds = new Set<string>();
  for (const box of Object.values(state.containers)) {
    for (const [id, count] of Object.entries(box.items)) {
      if (count > 0) ownedIds.add(id);
    }
  }
  for (const [skillId, lvl] of Object.entries(state.player.skills)) {
    if (lvl > 0) ownedIds.add(skillId);
  }
  for (const list of Object.values(state.buildingUpgrades ?? {})) {
    for (const uid of list) ownedIds.add(uid);
  }

  let bagBonus = 0;
  let bigBoxBonus = 0;
  let collectDecCount = 0;
  let makeSpeedCount = 0;
  let lockBonusDays = 0;
  let securityBoxLevel = 0;
  let durableBonus = 0;
  let farmSlotBonus = 0;
  let trapSlotBonus = 0;
  let alcoSlotBonus = 0;
  let trapGetBonus = 0;
  let trapChanceBonus = 0;
  let wellBonus = 0;
  let beaconMaxCount = 0;
  let mapBonusCount = 0;

  for (const id of ownedIds) {
    const def = catalog.getItem(id);
    if (!def) continue;
    if (def.type === 'bagSizeBonus') bagBonus += 1;
    else if (def.type === 'bigBoxSizeBonus') bigBoxBonus += 4;
    else if (def.type === 'collectDec') collectDecCount += 1;
    else if (def.type === 'makeSpeed') makeSpeedCount += 1;
    else if (def.type === 'lockUpdate') lockBonusDays += 1;
    else if (def.type === 'securityBox') securityBoxLevel += 1;
    else if (def.type === 'durableUpdate') durableBonus += 5;
    else if (def.type === 'farmSizeBonus') farmSlotBonus += 1;
    else if (def.type === 'trapSizeBonus') trapSlotBonus += 1;
    else if (def.type === 'alcoSizeBonus') alcoSlotBonus += 1;
    else if (def.type === 'trapGet') trapGetBonus += 1;
    else if (def.type === 'trapChance') trapChanceBonus += 0.1;
    else if (def.type === 'wellBonus') wellBonus += 1;
    else if (def.type === 'beaconMax') beaconMaxCount += 1;
    else if (def.type === 'mapBonus') mapBonusCount += 1;
  }

  const upgrades = state.buildingUpgrades ?? {};
  const cookerLvl = upgrades.cookerUpdate?.length ?? 0;
  const wellLvl = upgrades.wellUpdate?.length ?? 0;
  const toiletLvl = upgrades.toiletUpdate?.length ?? 0;
  const sleepLvl = upgrades.sleepPlaceUpdate?.length ?? 0;
  const bigBoxUpLvl = upgrades.bigBoxUpdate?.length ?? 0;

  // Avoid double-counting bigBoxUpdate if already counted via bigBoxSizeBonus item type
  const bigBoxUpgradeExtra = bigBoxUpLvl > 0 && bigBoxBonus < bigBoxUpLvl * 4 ? bigBoxUpLvl * 4 - bigBoxBonus : 0;

  const baseBag = catalog.balance.BAG_BASE_SIZE ?? catalog.initialLoadout.bagCapacity;
  const baseBigBox = catalog.balance.BIG_BOX_BASE_SIZE ?? catalog.initialLoadout.bigBoxCapacity;
  const makeMulBase = catalog.balance.MAKE_SPEED_MUL ?? 0.8;
  const cookMulBase = catalog.balance.COOK_SPEED_MUL ?? 0.8;
  const speedFloor = isRemixMode(state) ? MIN_SPEED_OR_COST_MULTIPLIER : 0.25;

  return {
    bagCapacity: baseBag + bagBonus,
    bigBoxCapacity: baseBigBox + bigBoxBonus + bigBoxUpgradeExtra,
    collectCostMul: Math.max(speedFloor, Math.round(Math.pow(0.8, collectDecCount) * 1000) / 1000),
    makeSpeedMul: Math.max(speedFloor, Math.round(Math.pow(makeMulBase, makeSpeedCount) * 1000) / 1000),
    cookSpeedMul: Math.max(speedFloor, Math.round(Math.pow(cookMulBase, cookerLvl) * 1000) / 1000),
    lockBonusDays,
    securityBoxLevel,
    durableBonus,
    farmSlotCap: 2 + farmSlotBonus,
    trapSlotCap: 2 + trapSlotBonus,
    alcoSlotCap: 2 + alcoSlotBonus,
    trapGetBonus,
    trapChanceBonus: Math.round(trapChanceBonus * 100) / 100,
    wellBonus: wellBonus + wellLvl,
    sleepBonusMul: Math.round((1 + sleepLvl * 0.25) * 100) / 100,
    toiletHasShower: toiletLvl >= 1,
    beaconMaxCount,
    tradeMaxMul: Math.round((1 + beaconMaxCount * 0.5) * 100) / 100,
    travelSpeedMul: Math.max(0.5, Math.round(Math.pow(0.92, mapBonusCount) * 1000) / 1000),
  };
}

export function isItemStackable(
  def: { readonly stackable?: boolean; readonly maxStack?: number; readonly affixId?: string } | undefined
): boolean {
  if (!def) return true;
  if (def.affixId) return false;
  if (def.stackable === false) return false;
  if (typeof def.maxStack === 'number' && def.maxStack <= 1) return false;
  return true;
}

export function countContainerUsedSlots(
  items: Readonly<Record<string, number>>,
  catalog?: DomainCatalogView
): number {
  let slots = 0;
  for (const [id, count] of Object.entries(items)) {
    if (count <= 0) continue;
    const def = catalog?.getItem(id);
    if (!isItemStackable(def)) {
      slots += Math.floor(count);
    } else {
      slots += 1;
    }
  }
  return slots;
}

/**
 * Unified wilderness & reward item acquisition:
 * 1) Merges stackable items into existing bag stacks first (even when bag slots are full).
 * 2) Places new stackable items or unit-by-unit non-stackable items into remaining free bag slots.
 * 3) Spills ONLY genuinely un-fittable items into `groundLoot` and emits `GROUND_LOOT_ADDED`.
 */
export function addItemsToBagWithOverflow(
  state: WorldState,
  items: Readonly<Record<string, number>>,
  catalog: DomainCatalogView
): {
  readonly nextState: WorldState;
  readonly events: DomainEvent[];
  readonly addedToBag: Record<string, number>;
  readonly overflowToGround: Record<string, number>;
} {
  const bag = state.containers.bag;
  if (!bag) {
    return { nextState: state, events: [], addedToBag: {}, overflowToGround: {} };
  }
  const passives = computePassiveBonuses(state, catalog);
  const bagCap = passives.bagCapacity;
  const nextBagItems: Record<string, number> = { ...bag.items };
  const addedToBag: Record<string, number> = {};
  const overflowToGround: Record<string, number> = {};
  const events: DomainEvent[] = [];

  let usedSlots = countContainerUsedSlots(nextBagItems, catalog);

  // Pass 1: Merge stackable items that already have an existing stack in bag (0 extra slots needed)
  for (const [itemId, rawAmt] of Object.entries(items)) {
    const amt = Math.floor(rawAmt);
    if (amt <= 0) continue;
    const def = catalog.getItem(itemId);
    if (isItemStackable(def) && (nextBagItems[itemId] ?? 0) > 0) {
      nextBagItems[itemId] = (nextBagItems[itemId] ?? 0) + amt;
      addedToBag[itemId] = (addedToBag[itemId] ?? 0) + amt;
      events.push({ type: 'ITEM_GAINED', boxId: 'bag', itemId, count: amt });
    }
  }

  // Pass 2: Allocate remaining items into free bag slots; overflow excess to groundLoot
  for (const [itemId, rawAmt] of Object.entries(items)) {
    const amt = Math.floor(rawAmt);
    if (amt <= 0) continue;
    const def = catalog.getItem(itemId);
    const stackable = isItemStackable(def);
    if (stackable && (addedToBag[itemId] ?? 0) > 0) {
      continue; // Already merged in Pass 1
    }

    if (stackable) {
      if (usedSlots < bagCap) {
        nextBagItems[itemId] = (nextBagItems[itemId] ?? 0) + amt;
        addedToBag[itemId] = (addedToBag[itemId] ?? 0) + amt;
        usedSlots += 1;
        events.push({ type: 'ITEM_GAINED', boxId: 'bag', itemId, count: amt });
      } else {
        overflowToGround[itemId] = (overflowToGround[itemId] ?? 0) + amt;
      }
    } else {
      // Non-stackable equipment / independent-slot items: check slot-by-slot per unit
      const freeSlots = Math.max(0, bagCap - usedSlots);
      const fitCount = Math.min(amt, freeSlots);
      const spillCount = amt - fitCount;
      if (fitCount > 0) {
        nextBagItems[itemId] = (nextBagItems[itemId] ?? 0) + fitCount;
        addedToBag[itemId] = (addedToBag[itemId] ?? 0) + fitCount;
        usedSlots += fitCount;
        events.push({ type: 'ITEM_GAINED', boxId: 'bag', itemId, count: fitCount });
      }
      if (spillCount > 0) {
        overflowToGround[itemId] = (overflowToGround[itemId] ?? 0) + spillCount;
      }
    }
  }

  let nextGroundLoot = state.groundLoot ?? {};
  if (Object.keys(overflowToGround).length > 0) {
    const mergedGround: Record<string, number> = { ...nextGroundLoot };
    for (const [itemId, count] of Object.entries(overflowToGround)) {
      mergedGround[itemId] = (mergedGround[itemId] ?? 0) + count;
    }
    nextGroundLoot = mergedGround;
    events.push({ type: 'GROUND_LOOT_ADDED', items: overflowToGround });
  }

  return {
    nextState: {
      ...state,
      groundLoot: nextGroundLoot,
      containers: {
        ...state.containers,
        bag: { ...bag, items: nextBagItems },
      },
    },
    events,
    addedToBag,
    overflowToGround,
  };
}

export function addItemsToBox(
  state: WorldState,
  boxId: string,
  items: Readonly<Record<string, number>>
): { readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const box = state.containers[boxId];
  if (!box) return { nextState: state, events: [] };
  const nextItems = { ...box.items };
  const events: DomainEvent[] = [];
  for (const [itemId, count] of Object.entries(items)) {
    if (count <= 0) continue;
    nextItems[itemId] = (nextItems[itemId] ?? 0) + count;
    events.push({ type: 'ITEM_GAINED', boxId, itemId, count });
  }
  return {
    nextState: {
      ...state,
      containers: {
        ...state.containers,
        [boxId]: { ...box, items: nextItems },
      },
    },
    events,
  };
}

export function transferItem(
  state: WorldState,
  fromBox: 'bag' | 'bigBox',
  toBox: 'bag' | 'bigBox',
  itemId: string,
  count: number | 'all',
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') {
    return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  }
  if (fromBox === toBox) {
    return { ok: false, errorCode: 'SAME_CONTAINER', nextState: state, events: [] };
  }
  const bigBoxBld = catalog.initialLoadout.bigBoxBuildingId;
  if ((fromBox === 'bigBox' || toBox === 'bigBox') && bigBoxBld && !state.buildings[bigBoxBld]?.owned) {
    return { ok: false, errorCode: 'BIG_BOX_NOT_BUILT', nextState: state, events: [] };
  }
  const src = state.containers[fromBox];
  const dst = state.containers[toBox];
  if (!src || !dst) {
    return { ok: false, errorCode: 'UNKNOWN_CONTAINER', nextState: state, events: [] };
  }
  const realId = resolveRemixItemToken(state, itemId, catalog);
  const avail = src.items[realId] ?? 0;
  if (avail <= 0) {
    return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state, events: [] };
  }
  const moveCount = count === 'all' ? avail : Math.min(avail, Math.max(1, Math.floor(count)));
  const passives = computePassiveBonuses(state, catalog);
  const dstCapacity = toBox === 'bag' ? passives.bagCapacity : passives.bigBoxCapacity;
  const itemDef = catalog.getItem(realId);
  const stackable = isItemStackable(itemDef);
  const dstSlotCount = countContainerUsedSlots(dst.items, catalog);
  const dstAlreadyHas = stackable && (dst.items[realId] ?? 0) > 0;
  const slotsNeeded = dstAlreadyHas ? 0 : stackable ? 1 : moveCount;
  if (dstSlotCount + slotsNeeded > dstCapacity) {
    return { ok: false, errorCode: 'TARGET_CONTAINER_FULL', nextState: state, events: [] };
  }

  const nextSrcItems = { ...src.items };
  const left = avail - moveCount;
  if (left <= 0) delete nextSrcItems[realId];
  else nextSrcItems[realId] = left;

  const nextDstItems = { ...dst.items, [realId]: (dst.items[realId] ?? 0) + moveCount };

  return {
    ok: true,
    nextState: {
      ...state,
      containers: {
        ...state.containers,
        [fromBox]: { ...src, items: nextSrcItems },
        [toBox]: { ...dst, items: nextDstItems },
      },
    },
    events: [{ type: 'ITEMS_TRANSFERRED', fromBox, toBox, itemId: realId, count: moveCount }],
  };
}

function batchTransferToBigBox(
  state: WorldState,
  catalog: DomainCatalogView,
  mode: 'materials' | 'all_unequipped'
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (state.scene.current !== 'home') {
    return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  }
  const bigBoxBld = catalog.initialLoadout.bigBoxBuildingId;
  if (bigBoxBld && !state.buildings[bigBoxBld]?.owned) {
    return { ok: false, errorCode: 'BIG_BOX_NOT_BUILT', nextState: state, events: [] };
  }
  const bag = state.containers.bag;
  const bigBox = state.containers.bigBox;
  if (!bag || !bigBox) return { ok: false, errorCode: 'UNKNOWN_CONTAINER', nextState: state, events: [] };

  const equippedIds = new Set(Object.values(state.player.equip).filter((id): id is string => Boolean(id)));
  let cur = state;
  const events: DomainEvent[] = [];
  let movedCount = 0;
  let mergedCount = 0;
  let skippedFullCount = 0;

  // Pass 1: Prioritize merging ALL unequipped bag items that already exist in bigBox (works even when bigBox is full)
  for (const [itemId, count] of Object.entries(bag.items)) {
    if (count <= 0 || equippedIds.has(itemId)) continue;
    const alreadyInBox = (cur.containers.bigBox?.items[itemId] ?? 0) > 0;
    if (!alreadyInBox) continue;
    const res = transferItem(cur, 'bag', 'bigBox', itemId, 'all', catalog);
    if (!res.ok) continue;
    cur = res.nextState;
    events.push(...res.events);
    movedCount += 1;
    mergedCount += 1;
  }

  // Pass 2: Store remaining eligible unequipped items if bigBox has empty slots; skip on full without breaking
  const remainingBag = cur.containers.bag?.items ?? {};
  for (const [itemId, count] of Object.entries(remainingBag)) {
    if (count <= 0 || equippedIds.has(itemId)) continue;
    if (mode === 'materials') {
      const def = catalog.getItem(itemId);
      if (def?.type !== 'met') continue;
    }
    const res = transferItem(cur, 'bag', 'bigBox', itemId, 'all', catalog);
    if (!res.ok) {
      if (res.errorCode === 'TARGET_CONTAINER_FULL') {
        skippedFullCount += 1;
      }
      continue;
    }
    cur = res.nextState;
    events.push(...res.events);
    movedCount += 1;
  }

  events.push({ type: 'BATCH_TRANSFERRED_TO_BOX', movedCount, mergedCount, skippedFullCount });
  return { ok: true, nextState: cur, events };
}

export function transferMaterialsToBigBox(
  state: WorldState,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  return batchTransferToBigBox(state, catalog, 'materials');
}

export function transferAllUnequippedToBigBox(
  state: WorldState,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  return batchTransferToBigBox(state, catalog, 'all_unequipped');
}

export function sortContainer(
  state: WorldState,
  boxId: 'bag' | 'bigBox',
  catalog: DomainCatalogView
): WorldState {
  const box = state.containers[boxId];
  if (!box) return state;
  const typeRank: Record<string, number> = {
    weapon: 1,
    equip: 2,
    tool: 3,
    cooked: 4,
    food: 5,
    poizon: 6,
    met: 7,
    quest: 8,
  };
  const sortedEntries = Object.entries(box.items)
    .filter(([, c]) => c > 0)
    .sort(([aId], [bId]) => {
      const aDef = catalog.getItem(aId);
      const bDef = catalog.getItem(bId);
      const rA = typeRank[aDef?.type ?? ''] ?? 99;
      const rB = typeRank[bDef?.type ?? ''] ?? 99;
      if (rA !== rB) return rA - rB;
      return (aDef?.name ?? aId).localeCompare(bDef?.name ?? bId, 'zh-Hans-CN');
    });

  const nextItems: Record<string, number> = {};
  for (const [k, v] of sortedEntries) nextItems[k] = v;
  return {
    ...state,
    containers: {
      ...state.containers,
      [boxId]: { ...box, items: nextItems },
    },
  };
}

export function consumeRequiredItems(
  state: WorldState,
  require: Readonly<Record<string, number>>
): { readonly ok: boolean; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (!hasRequiredItems(state, require)) {
    return { ok: false, nextState: state, events: [] };
  }
  const containers: Record<string, { items: Record<string, number>; capacity: number; isDone?: boolean }> = {};
  for (const [k, v] of Object.entries(state.containers)) {
    containers[k] = { ...v, items: { ...v.items } };
  }
  const events: DomainEvent[] = [];

  const allowedBoxes = getAccessibleBoxIds(state);
  for (const [itemId, need] of Object.entries(require)) {
    let remaining = need;
    for (const boxId of allowedBoxes) {
      const box = containers[boxId];
      if (!box) continue;
      if (remaining <= 0) break;
      const avail = box.items[itemId] ?? 0;
      if (avail <= 0) continue;
      const take = Math.min(avail, remaining);
      const left = avail - take;
      if (left <= 0) delete box.items[itemId];
      else box.items[itemId] = left;
      remaining -= take;
      events.push({ type: 'ITEM_CONSUMED', boxId, itemId, count: take });
    }
  }

  return {
    ok: true,
    nextState: { ...state, containers },
    events,
  };
}

export function useConsumableItem(
  state: WorldState,
  itemId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const realId = resolveRemixItemToken(state, itemId, catalog);
  const def = catalog.getItem(realId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_ITEM', nextState: state, events: [] };
  const consumed = consumeRequiredItems(state, { [realId]: 1 });
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state, events: [] };

  const wasUnidentified = isItemUnidentified(state, realId);
  const disguise = wasUnidentified ? getPotionDisguiseForItem(state, realId, catalog) : undefined;
  const mutMods = computeEffectiveMutatorModifiers(state, catalog);

  const eff = def.effect ?? {};
  let fullGain = eff.full ?? 0;
  let moistGain = eff.moist ?? 0;
  const hpGain = eff.hp ?? 0;
  const psGain = eff.ps ?? 0;
  const sanGain = eff.san ?? 0;
  let tempDelta = eff.temp ?? 0;

  if (isRemixMode(state)) {
    if (fullGain > 0 && hasRemixItemTag(realId, 'cooked_food', catalog)) {
      fullGain = Math.round(fullGain * mutMods.cookedFullBonusMul * 100) / 100;
    }
    if (moistGain > 0 && hasRemixItemTag(realId, 'soup_drink', catalog)) {
      moistGain = Math.round(moistGain * mutMods.drinkMoistBonusMul * 100) / 100;
    }
    if (tempDelta > 0 && (hasRemixItemTag(realId, 'warm_drink', catalog) || hasRemixItemTag(realId, 'soup_drink', catalog))) {
      tempDelta = Math.round(tempDelta * mutMods.warmthRecoveryMul * 100) / 100;
    }
  }

  const prev = consumed.nextState.player.vitals;
  const nextVitals = {
    ...prev,
    hp: clampVital(prev.hp + hpGain, getMaxState(consumed.nextState, 'hp', catalog)),
    full: clampVital(prev.full + fullGain, getMaxState(consumed.nextState, 'full', catalog)),
    moist: clampVital(prev.moist + moistGain, getMaxState(consumed.nextState, 'moist', catalog)),
    ps: clampVital(prev.ps + psGain, getMaxState(consumed.nextState, 'ps', catalog)),
    san: clampVital(prev.san + sanGain, getMaxState(consumed.nextState, 'san', catalog)),
    temp: Math.round((prev.temp + tempDelta) * 100) / 100,
  };

  const events: DomainEvent[] = [...consumed.events];
  if (wasUnidentified && disguise) {
    events.push({
      type: 'ITEM_IDENTIFIED',
      itemId: realId,
      realName: def.name,
      disguiseName: disguise.name,
      method: 'drink',
    });
  }

  let nextSkills = consumed.nextState.player.skills;
  if (def.upgrade) {
    const skillId = def.upgrade;
    const prevLvl = nextSkills[skillId] ?? 0;
    const nextLvl = prevLvl + 1;
    nextSkills = { ...nextSkills, [skillId]: nextLvl };
    const skillName = catalog.getSkill?.(skillId)?.name ?? skillId;
    events.push({
      type: 'SKILL_LEARNED',
      skillId,
      name: skillName,
      level: nextLvl,
      costItemId: realId,
      costCount: 1,
    });
  }

  const hasVitalChange =
    nextVitals.hp !== prev.hp ||
    nextVitals.full !== prev.full ||
    nextVitals.moist !== prev.moist ||
    nextVitals.ps !== prev.ps ||
    nextVitals.san !== prev.san ||
    tempDelta !== 0;

  if (hasVitalChange || !def.upgrade) {
    events.push({
      type: 'VITALS_CHANGED',
      delta: {
        hp: nextVitals.hp - prev.hp,
        full: nextVitals.full - prev.full,
        moist: nextVitals.moist - prev.moist,
        ps: nextVitals.ps - prev.ps,
        san: nextVitals.san - prev.san,
        ...(tempDelta !== 0 ? { temp: tempDelta } : {}),
      },
      reason: `use:${realId}`,
    });
  }

  const nextIdentified =
    wasUnidentified && disguise
      ? { ...(consumed.nextState.identifiedItems ?? {}), [realId]: true }
      : consumed.nextState.identifiedItems;

  return {
    ok: true,
    nextState: {
      ...consumed.nextState,
      ...(nextIdentified !== undefined ? { identifiedItems: nextIdentified } : {}),
      player: { ...consumed.nextState.player, vitals: nextVitals, skills: nextSkills },
    },
    events,
  };
}

export function resolveEquipSlot(def: { readonly type?: string; readonly equipType?: string } | undefined): EquipSlot | null {
  if (!def) return null;
  if (
    def.equipType === 'head' ||
    def.equipType === 'body' ||
    def.equipType === 'hand' ||
    def.equipType === 'foot' ||
    def.equipType === 'neck'
  ) {
    return def.equipType;
  }
  if (def.type === 'weapon' || def.type === 'tool') return 'weapon';
  if (def.type === 'equip') return 'body';
  return null;
}

export function equipItem(
  state: WorldState,
  itemId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState } {
  if (getTotalItemCount(state, itemId) < 1) {
    return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state };
  }
  const def = catalog.getItem(itemId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_ITEM', nextState: state };
  const slot = resolveEquipSlot(def);
  if (!slot) return { ok: false, errorCode: 'NOT_EQUIPPABLE', nextState: state };
  const passives = computePassiveBonuses(state, catalog);
  const nextDurable = { ...state.player.durable };
  if (nextDurable[itemId] === undefined) {
    nextDurable[itemId] = (def.durable ?? catalog.balance.DEFAULT_EQUIP_DURABLE ?? 30) + passives.durableBonus;
  }
  return {
    ok: true,
    nextState: {
      ...state,
      player: {
        ...state.player,
        equip: { ...state.player.equip, [slot]: itemId },
        durable: nextDurable,
      },
    },
  };
}

export function unequipSlot(state: WorldState, slot: EquipSlot): WorldState {
  return {
    ...state,
    player: {
      ...state.player,
      equip: { ...state.player.equip, [slot]: null },
    },
  };
}

export function takeGroundLoot(
  state: WorldState,
  itemId: string | 'all',
  count: number | 'all',
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const loot = state.groundLoot ?? {};
  const bag = state.containers.bag;
  if (!bag) return { ok: false, errorCode: 'INVALID_CONTAINER', nextState: state, events: [] };

  const passives = computePassiveBonuses(state, catalog);
  const nextBagItems: Record<string, number> = { ...bag.items };
  const nextLoot: Record<string, number> = { ...loot };
  const events: DomainEvent[] = [];

  const resolvedItemId = itemId === 'all' ? 'all' : resolveRemixItemToken(state, itemId, catalog);
  const targetIds = resolvedItemId === 'all' ? Object.keys(loot) : [resolvedItemId];
  if (targetIds.length === 0) {
    return { ok: false, errorCode: 'NO_GROUND_LOOT', nextState: state, events: [] };
  }

  let movedAny = false;
  for (const id of targetIds) {
    const avail = nextLoot[id] ?? 0;
    if (avail <= 0) continue;
    const def = catalog.getItem(id);
    const stackable = isItemStackable(def);
    const usedSlots = countContainerUsedSlots(nextBagItems, catalog);
    const hasExistingStack = stackable && (nextBagItems[id] ?? 0) > 0;
    const requested = count === 'all' ? avail : Math.min(avail, Math.max(1, Math.floor(count)));
    let take = requested;
    if (!hasExistingStack) {
      const freeSlots = Math.max(0, passives.bagCapacity - usedSlots);
      if (freeSlots <= 0) {
        if (resolvedItemId !== 'all') {
          return { ok: false, errorCode: 'BAG_FULL', nextState: state, events: [] };
        }
        continue;
      }
      if (!stackable) {
        take = Math.min(requested, freeSlots);
      }
    }
    nextBagItems[id] = (nextBagItems[id] ?? 0) + take;
    const rem = avail - take;
    if (rem <= 0) delete nextLoot[id];
    else nextLoot[id] = rem;
    movedAny = true;
    events.push({ type: 'GROUND_LOOT_TAKEN', itemId: id, count: take });
    events.push({ type: 'ITEM_GAINED', boxId: 'bag', itemId: id, count: take });
  }

  if (!movedAny) {
    return { ok: false, errorCode: resolvedItemId === 'all' ? 'BAG_FULL' : 'NO_GROUND_LOOT', nextState: state, events: [] };
  }

  return {
    ok: true,
    nextState: {
      ...state,
      groundLoot: nextLoot,
      containers: {
        ...state.containers,
        bag: { ...bag, items: nextBagItems },
      },
    },
    events,
  };
}

export function dropBagItem(
  state: WorldState,
  itemId: string,
  count: number | 'all',
  catalog?: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const bag = state.containers.bag;
  if (!bag) return { ok: false, errorCode: 'INVALID_CONTAINER', nextState: state, events: [] };
  const realId = catalog ? resolveRemixItemToken(state, itemId, catalog) : itemId;
  const have = bag.items[realId] ?? 0;
  if (have <= 0) return { ok: false, errorCode: 'ITEM_NOT_IN_BAG', nextState: state, events: [] };

  const dropQty = count === 'all' ? have : Math.min(have, Math.max(1, Math.floor(count)));
  const nextItems = { ...bag.items };
  const rem = have - dropQty;
  if (rem <= 0) delete nextItems[realId];
  else nextItems[realId] = rem;

  let nextEquip = state.player.equip;
  if (rem <= 0) {
    const updated = { ...state.player.equip };
    let changed = false;
    for (const slot of ['head', 'body', 'hand', 'foot'] as const) {
      if (updated[slot] === realId) {
        updated[slot] = null;
        changed = true;
      }
    }
    if (changed) nextEquip = updated;
  }

  return {
    ok: true,
    nextState: {
      ...state,
      player: { ...state.player, equip: nextEquip },
      containers: {
        ...state.containers,
        bag: { ...bag, items: nextItems },
      },
    },
    events: [{ type: 'ITEM_DROPPED', boxId: 'bag', itemId: realId, count: dropQty }],
  };
}

export function consumeItemDurability(
  state: WorldState,
  itemId: string,
  amount: number,
  catalog: DomainCatalogView
): { readonly nextState: WorldState; readonly events: DomainEvent[]; readonly broken: boolean } {
  const def = catalog.getItem(itemId);
  if (!def || !def.durable || def.durable <= 0 || amount <= 0) {
    return { nextState: state, events: [], broken: false };
  }
  const passives = computePassiveBonuses(state, catalog);
  const fullDurable = def.durable + passives.durableBonus;
  const current = state.player.durable[itemId] ?? fullDurable;
  const nextVal = current - amount;
  const events: DomainEvent[] = [
    { type: 'DURABILITY_CHANGED', itemId, remaining: Math.max(0, nextVal) },
  ];

  if (nextVal > 0) {
    return {
      nextState: {
        ...state,
        player: {
          ...state.player,
          durable: { ...state.player.durable, [itemId]: nextVal },
        },
      },
      events,
      broken: false,
    };
  }

  // Durability reached <= 0: deduct 1 unit from bag (fallback bigBox)
  const containers: Record<string, { items: Record<string, number>; capacity: number; isDone?: boolean }> = {};
  for (const [k, v] of Object.entries(state.containers)) {
    containers[k] = { ...v, items: { ...v.items } };
  }
  const deductOrder: Array<'bag' | 'bigBox'> = ['bag', 'bigBox'];
  for (const boxId of deductOrder) {
    const box = containers[boxId];
    if (!box) continue;
    const have = box.items[itemId] ?? 0;
    if (have > 0) {
      if (have <= 1) delete box.items[itemId];
      else box.items[itemId] = have - 1;
      events.push({ type: 'ITEM_CONSUMED', boxId, itemId, count: 1 });
      break;
    }
  }

  const remainingTotal = Object.values(containers).reduce((sum, b) => sum + (b.items[itemId] ?? 0), 0);
  const nextDurable: Record<string, number> = { ...state.player.durable };
  const nextEquip = { ...state.player.equip };
  let unequippedSlot: EquipSlot | undefined;

  if (remainingTotal > 0) {
    // Spare unit exists: reset to full durability (including durableUpdate bonus)
    nextDurable[itemId] = fullDurable;
  } else {
    delete nextDurable[itemId];
    for (const slot of ALL_EQUIP_SLOTS) {
      if (nextEquip[slot] === itemId) {
        nextEquip[slot] = null;
        unequippedSlot = slot;
      }
    }
  }

  events.push({
    type: 'ITEM_BROKEN',
    itemId,
    name: def.name,
    ...(unequippedSlot ? { slot: unequippedSlot } : {}),
    replacedWithSpare: remainingTotal > 0,
  });

  return {
    nextState: {
      ...state,
      containers,
      player: {
        ...state.player,
        equip: nextEquip,
        durable: nextDurable,
      },
    },
    events,
    broken: true,
  };
}
