import { createSeededRng } from '../prng.js';
import type {
  CatalogEquipmentAffixDef,
  CatalogMonsterEcologyDef,
  CatalogPotionDisguiseDef,
  CatalogRemixMutatorDef,
  CatalogRemixMutatorEffects,
  DomainCatalogView,
  DomainEvent,
  RemixItemTag,
  WorldMode,
  WorldState,
} from '../state/world-state.js';
import { consumeRequiredItems, getTotalItemCount } from './inventory.js';
import { advanceTime } from './time.js';

export const MAX_PLAYER_DAMAGE_REDUCTION = 0.85;
export const MIN_PLAYER_DAMAGE_TAKEN_MUL = 1 - MAX_PLAYER_DAMAGE_REDUCTION; // 0.15
export const MIN_SPEED_OR_COST_MULTIPLIER = 0.3;
export const REMIX_DUNGEON_ECOLOGY_KEY = '__dungeon__';

export function mixRemixSeed(seed: number, salt: number): number {
  let h = ((seed >>> 0) ^ (salt >>> 0)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) || 1;
}

export function parseForgedItemId(itemId: string): {
  readonly baseItemId: string;
  readonly affixId: string | null;
} {
  const hashIdx = itemId.indexOf('#');
  if (hashIdx <= 0 || hashIdx >= itemId.length - 1) {
    return { baseItemId: itemId, affixId: null };
  }
  return {
    baseItemId: itemId.slice(0, hashIdx),
    affixId: itemId.slice(hashIdx + 1),
  };
}

export function buildForgedItemId(baseItemId: string, affixId: string): string {
  const { baseItemId: cleanBase } = parseForgedItemId(baseItemId);
  return `${cleanBase}#${affixId}`;
}

export function isRemixMode(state: Pick<WorldState, 'worldMode'>): boolean {
  return state.worldMode === 'remix';
}

export function getRemixProtectionDays(catalog: DomainCatalogView): number {
  return Math.max(1, catalog.remix?.protectionDays ?? 7);
}

export function isRemixGracePeriod(
  state: Pick<WorldState, 'worldMode' | 'time'>,
  catalog: DomainCatalogView
): boolean {
  if (!isRemixMode(state)) return false;
  return state.time.day <= getRemixProtectionDays(catalog);
}

export function isRemixMutatorPenaltyActive(
  state: Pick<WorldState, 'worldMode' | 'time'>,
  catalog: DomainCatalogView
): boolean {
  if (!isRemixMode(state)) return false;
  return state.time.day > getRemixProtectionDays(catalog);
}

export interface InitialRemixWorldFields {
  readonly worldMode: WorldMode;
  readonly activeMutators: readonly string[];
  readonly mutatorsActivatedAlerted: boolean;
  readonly potionDisguises: Readonly<Record<string, string>>;
  readonly identifiedItems: Readonly<Record<string, boolean>>;
  readonly regionEcologies: Readonly<Record<string, string>>;
}

/**
 * Deterministically initializes all Remix mode world parameters from `seed`:
 * 1) Picks `mutatorPickCount` (default 2) world cataclysm mutators with strictly distinct `mutexGroup`s.
 * 2) Builds a 1:1 bijective permutation between `potionItemIds` and `potionDisguises` (strict conservation).
 * 3) Assigns deterministic monster ecology traits to hunting places and the dungeon.
 */
export function rollInitialRemixWorldFields(
  seed: number,
  catalog: DomainCatalogView
): InitialRemixWorldFields {
  const remix = catalog.remix;
  if (!remix) {
    return {
      worldMode: 'remix',
      activeMutators: [],
      mutatorsActivatedAlerted: false,
      potionDisguises: {},
      identifiedItems: {},
      regionEcologies: {},
    };
  }

  // 1. Pick mutators with distinct mutexGroup
  const mutRng = createSeededRng(mixRemixSeed(seed, 0x6501));
  const pool = [...remix.mutators];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = mutRng.int(0, i);
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }
  const targetCount = Math.max(1, remix.mutatorPickCount || 2);
  const pickedMutators: string[] = [];
  const usedMutexGroups = new Set<string>();
  for (const m of pool) {
    if (pickedMutators.length >= targetCount) break;
    if (usedMutexGroups.has(m.mutexGroup)) continue;
    usedMutexGroups.add(m.mutexGroup);
    pickedMutators.push(m.id);
  }

  // 2. 1:1 Bijective Fisher-Yates shuffle of potionItemIds <-> potionDisguises[0..K-1]
  const potRng = createSeededRng(mixRemixSeed(seed, 0x6502));
  const validPotions = remix.potionItemIds.filter((id) => Boolean(catalog.getItem(id)));
  const disguiseSlice = remix.potionDisguises.slice(0, validPotions.length);
  const perm = [...disguiseSlice];
  for (let i = perm.length - 1; i > 0; i--) {
    const j = potRng.int(0, i);
    const tmp = perm[i]!;
    perm[i] = perm[j]!;
    perm[j] = tmp;
  }
  const potionDisguises: Record<string, string> = {};
  for (let i = 0; i < perm.length; i++) {
    const realId = validPotions[i]!;
    const dis = perm[i]!;
    potionDisguises[realId] = dis.id;
  }

  // 3. Regional & Dungeon Monster Ecology assignment
  const ecoRng = createSeededRng(mixRemixSeed(seed, 0x6601));
  const regionEcologies: Record<string, string> = {};
  if (remix.ecologies.length > 0) {
    for (const placeId of catalog.listPlaceIds()) {
      const pDef = catalog.getPlace(placeId);
      const hasMonsters = pDef?.mst && Object.keys(pDef.mst).length > 0;
      if (!hasMonsters && !pDef?.entry) continue;
      const chosen = remix.ecologies[ecoRng.int(0, remix.ecologies.length - 1)]!;
      regionEcologies[placeId] = chosen.id;
    }
    const dungeonEco = remix.ecologies[ecoRng.int(0, remix.ecologies.length - 1)]!;
    regionEcologies[REMIX_DUNGEON_ECOLOGY_KEY] = dungeonEco.id;
  }

  return {
    worldMode: 'remix',
    activeMutators: pickedMutators,
    mutatorsActivatedAlerted: false,
    potionDisguises,
    identifiedItems: {},
    regionEcologies,
  };
}

export function getActiveMutatorDefs(
  state: Pick<WorldState, 'worldMode' | 'activeMutators'>,
  catalog: DomainCatalogView
): readonly CatalogRemixMutatorDef[] {
  if (!isRemixMode(state) || !catalog.remix) return [];
  const ids = state.activeMutators ?? [];
  const out: CatalogRemixMutatorDef[] = [];
  for (const id of ids) {
    const found = catalog.remix.mutators.find((m) => m.id === id);
    if (found) out.push(found);
  }
  return out;
}

export interface EffectiveMutatorModifiers {
  readonly alcoSpeedMul: number;
  readonly dailyCookedSpoilRate: number;
  readonly cookTimeMul: number;
  readonly cookedFullBonusMul: number;
  readonly warmthRecoveryMul: number;
  readonly woodGatherMul: number;
  readonly envTempDelta: number;
  readonly metalTradeValueMul: number;
  readonly oreGatherMul: number;
  readonly combatLootMul: number;
  readonly nightMonsterDmgMul: number;
  readonly wildEncounterBonus: number;
  readonly robberIntervalDelta: number;
  readonly drinkMoistBonusMul: number;
  readonly wellRegenMul: number;
  readonly scavengeAndHerbMul: number;
  readonly wildernessSanDrainPerHour: number;
}

const NEUTRAL_MUTATOR_MODIFIERS: EffectiveMutatorModifiers = {
  alcoSpeedMul: 1,
  dailyCookedSpoilRate: 0,
  cookTimeMul: 1,
  cookedFullBonusMul: 1,
  warmthRecoveryMul: 1,
  woodGatherMul: 1,
  envTempDelta: 0,
  metalTradeValueMul: 1,
  oreGatherMul: 1,
  combatLootMul: 1,
  nightMonsterDmgMul: 1,
  wildEncounterBonus: 0,
  robberIntervalDelta: 0,
  drinkMoistBonusMul: 1,
  wellRegenMul: 1,
  scavengeAndHerbMul: 1,
  wildernessSanDrainPerHour: 0,
};

/**
 * Computes active Remix mutator multipliers:
 * - Positive bonuses apply in Remix mode from Day 1 so players can prepare infrastructure.
 * - Negative penalties are STRICTLY gated behind `day > protectionDays` (Days 1..7 trigger 0 penalties).
 */
export function computeEffectiveMutatorModifiers(
  state: Pick<WorldState, 'worldMode' | 'time' | 'activeMutators'>,
  catalog: DomainCatalogView,
  dayOverride?: number
): EffectiveMutatorModifiers {
  if (!isRemixMode(state) || !catalog.remix) return NEUTRAL_MUTATOR_MODIFIERS;
  const defs = getActiveMutatorDefs(state, catalog);
  if (defs.length === 0) return NEUTRAL_MUTATOR_MODIFIERS;

  const effectiveDay = dayOverride ?? state.time.day;
  const penaltiesActive = effectiveDay > getRemixProtectionDays(catalog);

  let alcoSpeedMul = 1;
  let dailyCookedSpoilRate = 0;
  let cookTimeMul = 1;
  let cookedFullBonusMul = 1;
  let warmthRecoveryMul = 1;
  let woodGatherMul = 1;
  let envTempDelta = 0;
  let metalTradeValueMul = 1;
  let oreGatherMul = 1;
  let combatLootMul = 1;
  let nightMonsterDmgMul = 1;
  let wildEncounterBonus = 0;
  let robberIntervalDelta = 0;
  let drinkMoistBonusMul = 1;
  let wellRegenMul = 1;
  let scavengeAndHerbMul = 1;
  let wildernessSanDrainPerHour = 0;

  for (const d of defs) {
    const e: CatalogRemixMutatorEffects = d.effects;
    // Positive bonuses
    if (e.alcoSpeedMul) alcoSpeedMul *= e.alcoSpeedMul;
    if (e.cookTimeMul) cookTimeMul *= e.cookTimeMul;
    if (e.cookedFullBonusMul) cookedFullBonusMul *= e.cookedFullBonusMul;
    if (e.warmthRecoveryMul) warmthRecoveryMul *= e.warmthRecoveryMul;
    if (e.woodGatherMul) woodGatherMul *= e.woodGatherMul;
    if (e.metalTradeValueMul) metalTradeValueMul *= e.metalTradeValueMul;
    if (e.combatLootMul) combatLootMul *= e.combatLootMul;
    if (e.drinkMoistBonusMul) drinkMoistBonusMul *= e.drinkMoistBonusMul;
    if (e.scavengeAndHerbMul) scavengeAndHerbMul *= e.scavengeAndHerbMul;

    // Negative pressures (active ONLY after protectionDays, i.e., Day 8+)
    if (penaltiesActive) {
      if (e.alcoSpeedPenaltyMul) alcoSpeedMul *= e.alcoSpeedPenaltyMul;
      if (e.dailyCookedSpoilRate) dailyCookedSpoilRate += e.dailyCookedSpoilRate;
      if (e.envTempPenaltyDelta) envTempDelta += e.envTempPenaltyDelta;
      if (e.oreGatherPenaltyMul) oreGatherMul *= e.oreGatherPenaltyMul;
      if (e.nightMonsterDmgPenaltyMul) nightMonsterDmgMul *= e.nightMonsterDmgPenaltyMul;
      if (e.wildEncounterPenaltyBonus) wildEncounterBonus += e.wildEncounterPenaltyBonus;
      if (e.robberIntervalPenaltyDelta) robberIntervalDelta += e.robberIntervalPenaltyDelta;
      if (e.wellRegenPenaltyMul) wellRegenMul *= e.wellRegenPenaltyMul;
      if (e.wildernessSanPenaltyPerHour) wildernessSanDrainPerHour += e.wildernessSanPenaltyPerHour;
    }
  }

  return {
    alcoSpeedMul: Math.max(0.25, alcoSpeedMul),
    dailyCookedSpoilRate: Math.max(0, Math.min(0.6, dailyCookedSpoilRate)),
    cookTimeMul: Math.max(MIN_SPEED_OR_COST_MULTIPLIER, cookTimeMul),
    cookedFullBonusMul,
    warmthRecoveryMul,
    woodGatherMul,
    envTempDelta,
    metalTradeValueMul,
    oreGatherMul: Math.max(0.2, oreGatherMul),
    combatLootMul,
    nightMonsterDmgMul,
    wildEncounterBonus,
    robberIntervalDelta,
    drinkMoistBonusMul,
    wellRegenMul: Math.max(0.2, wellRegenMul),
    scavengeAndHerbMul,
    wildernessSanDrainPerHour: Math.max(0, wildernessSanDrainPerHour),
  };
}

export function hasRemixItemTag(
  itemId: string,
  tag: RemixItemTag,
  catalog: DomainCatalogView
): boolean {
  const { baseItemId } = parseForgedItemId(itemId);
  const explicit = catalog.remix?.itemTags[baseItemId];
  if (explicit && explicit.includes(tag)) return true;
  const def = catalog.getItem(baseItemId);
  if (!def) return false;
  if (tag === 'cooked_food' && def.type === 'cooked' && !def.isDrink) return true;
  if (tag === 'soup_drink' && def.type === 'cooked' && Boolean(def.isDrink)) return true;
  return false;
}

export function getPotionDisguiseForItem(
  state: Pick<WorldState, 'worldMode' | 'potionDisguises'>,
  itemId: string,
  catalog: DomainCatalogView
): CatalogPotionDisguiseDef | undefined {
  if (!isRemixMode(state) || !catalog.remix) return undefined;
  const { baseItemId } = parseForgedItemId(itemId);
  const disId = state.potionDisguises?.[baseItemId];
  if (!disId) return undefined;
  return catalog.remix.potionDisguises.find((d) => d.id === disId);
}

export function isItemUnidentified(
  state: Pick<WorldState, 'worldMode' | 'potionDisguises' | 'identifiedItems'>,
  itemId: string
): boolean {
  if (!isRemixMode(state)) return false;
  const { baseItemId } = parseForgedItemId(itemId);
  if (!state.potionDisguises?.[baseItemId]) return false;
  return !state.identifiedItems?.[baseItemId];
}

/**
 * Resolves a public disguise token (e.g. `mystery_elixir_03`) or disguise name (e.g. `冒泡的灰绿药剂`)
 * back to the underlying real catalog itemId in Remix mode so Agents and UI commands can operate on
 * masked items without ever knowing the underlying real itemId beforehand.
 */
export function resolveRemixItemToken(
  state: Pick<WorldState, 'worldMode' | 'potionDisguises'>,
  rawTokenOrId: string,
  catalog: DomainCatalogView
): string {
  const trimmed = rawTokenOrId.trim();
  if (!trimmed || !isRemixMode(state) || !catalog.remix || !state.potionDisguises) {
    return trimmed;
  }
  if (catalog.getItem(trimmed)) return trimmed;
  for (const [realId, disId] of Object.entries(state.potionDisguises)) {
    const disDef = catalog.remix.potionDisguises.find((d) => d.id === disId);
    if (!disDef) continue;
    if (trimmed === disDef.token || trimmed === disDef.id || trimmed === disDef.name) {
      return realId;
    }
  }
  return trimmed;
}

/**
 * Safe Science Table Assay (`IDENTIFY_ITEM`):
 * Identifies an owned unidentified potion at camp using low-cost reagents (e.g., water x1 + part x1, 1h)
 * without drinking or consuming the potion itself.
 */
export function identifyItemAtScienceTable(
  state: WorldState,
  rawItemIdOrToken: string,
  catalog: DomainCatalogView
): {
  readonly ok: boolean;
  readonly errorCode?: string;
  readonly nextState: WorldState;
  readonly events: DomainEvent[];
} {
  if (!isRemixMode(state) || !catalog.remix) {
    return { ok: false, errorCode: 'NOT_REMIX_MODE', nextState: state, events: [] };
  }
  if (state.scene.current !== 'home') {
    return { ok: false, errorCode: 'MUST_BE_AT_HOME', nextState: state, events: [] };
  }
  const assayCfg = catalog.remix.assay;
  if (assayCfg.requiredBuildingId && !state.buildings[assayCfg.requiredBuildingId]?.owned) {
    return { ok: false, errorCode: 'BUILDING_LOCKED', nextState: state, events: [] };
  }

  const realId = resolveRemixItemToken(state, rawItemIdOrToken, catalog);
  const itemDef = catalog.getItem(realId);
  if (!itemDef) {
    return { ok: false, errorCode: 'UNKNOWN_ITEM', nextState: state, events: [] };
  }
  const disguise = getPotionDisguiseForItem(state, realId, catalog);
  if (!disguise) {
    return { ok: false, errorCode: 'NOT_UNIDENTIFIED_POTION', nextState: state, events: [] };
  }
  if (state.identifiedItems?.[realId]) {
    return { ok: false, errorCode: 'ALREADY_IDENTIFIED', nextState: state, events: [] };
  }
  if (getTotalItemCount(state, realId) < 1) {
    return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state, events: [] };
  }

  const consumed = consumeRequiredItems(state, assayCfg.cost);
  if (!consumed.ok) {
    return { ok: false, errorCode: 'INSUFFICIENT_MATERIALS', nextState: state, events: [] };
  }

  const nextIdentified: Record<string, boolean> = {
    ...(consumed.nextState.identifiedItems ?? {}),
    [realId]: true,
  };
  const updated: WorldState = {
    ...consumed.nextState,
    identifiedItems: nextIdentified,
  };
  const timed = advanceTime(updated, assayCfg.timeHours, catalog);

  return {
    ok: true,
    nextState: timed.nextState,
    events: [
      ...consumed.events,
      {
        type: 'ITEM_IDENTIFIED',
        itemId: realId,
        realName: itemDef.name,
        disguiseName: disguise.name,
        method: 'assay',
      },
      ...timed.events,
    ],
  };
}

export function getAffixDef(
  affixId: string | null | undefined,
  catalog: DomainCatalogView
): CatalogEquipmentAffixDef | undefined {
  if (!affixId || !catalog.remix) return undefined;
  return catalog.remix.affixes.find((a) => a.id === affixId);
}

export function findAffixForCatalyst(
  catalystItemId: string,
  catalog: DomainCatalogView
): CatalogEquipmentAffixDef | undefined {
  if (!catalog.remix) return undefined;
  const { baseItemId } = parseForgedItemId(catalystItemId);
  return catalog.remix.affixes.find((a) => a.catalystItemIds.includes(baseItemId));
}

export function isForgeableEquipmentDef(
  def: ReturnType<DomainCatalogView['getItem']>
): boolean {
  if (!def) return false;
  if (def.durable === 1 && def.type === 'weapon') return false; // skip single-use throwables
  return def.type === 'weapon' || def.type === 'equip' || Boolean(def.equipType);
}

export interface EquippedAffixAggregate {
  readonly affixIds: readonly string[];
  readonly extraMoistDrainPerHour: number;
  readonly weaponDamageMul: number;
  readonly ignoresCarapace: boolean;
  readonly onHitPoisonTurns: number;
  readonly onHitPoisonRatio: number;
  readonly actionTimeMul: number;
  readonly staminaAndTravelMul: number;
  readonly armorReductionPenaltyPct: number;
  readonly victoryHealMaxHpRatio: number;
  readonly sleepSanMul: number;
}

const NEUTRAL_EQUIPPED_AFFIXES: EquippedAffixAggregate = {
  affixIds: [],
  extraMoistDrainPerHour: 0,
  weaponDamageMul: 1,
  ignoresCarapace: false,
  onHitPoisonTurns: 0,
  onHitPoisonRatio: 0,
  actionTimeMul: 1,
  staminaAndTravelMul: 1,
  armorReductionPenaltyPct: 0,
  victoryHealMaxHpRatio: 0,
  sleepSanMul: 1,
};

export function aggregateEquippedAffixes(
  state: Pick<WorldState, 'worldMode' | 'player'>,
  catalog: DomainCatalogView,
  overrideWeaponId?: string | null
): EquippedAffixAggregate {
  if (!isRemixMode(state) || !catalog.remix) return NEUTRAL_EQUIPPED_AFFIXES;

  const affixIds: string[] = [];
  let extraMoistDrainPerHour = 0;
  let weaponDamageMul = 1;
  let ignoresCarapace = false;
  let onHitPoisonTurns = 0;
  let onHitPoisonRatio = 0;
  let actionTimeMul = 1;
  let staminaAndTravelMul = 1;
  let armorReductionPenaltyPct = 0;
  let victoryHealMaxHpRatio = 0;
  let sleepSanMul = 1;

  for (const [slot, eqId] of Object.entries(state.player.equip)) {
    const activeId = slot === 'weapon' && overrideWeaponId !== undefined ? overrideWeaponId : eqId;
    if (!activeId) continue;
    const { affixId } = parseForgedItemId(activeId);
    const affix = getAffixDef(affixId, catalog);
    if (!affix) continue;
    affixIds.push(affix.id);
    if (affix.extraMoistDrainPerHour) extraMoistDrainPerHour += affix.extraMoistDrainPerHour;
    if (affix.weaponDamageMul) weaponDamageMul *= affix.weaponDamageMul;
    if (affix.ignoresCarapace) ignoresCarapace = true;
    if (affix.onHitPoisonTurns && affix.onHitPoisonTurns > onHitPoisonTurns) {
      onHitPoisonTurns = affix.onHitPoisonTurns;
      onHitPoisonRatio = affix.onHitPoisonRatio ?? 0.1;
    }
    if (affix.actionTimeMul) actionTimeMul *= affix.actionTimeMul;
    if (affix.staminaAndTravelMul) staminaAndTravelMul *= affix.staminaAndTravelMul;
    if (affix.armorReductionPenaltyPct) armorReductionPenaltyPct += affix.armorReductionPenaltyPct;
    if (affix.victoryHealMaxHpRatio) victoryHealMaxHpRatio += affix.victoryHealMaxHpRatio;
    if (affix.sleepSanMul) sleepSanMul *= affix.sleepSanMul;
  }

  return {
    affixIds,
    extraMoistDrainPerHour: Math.max(0, Math.round(extraMoistDrainPerHour * 100) / 100),
    weaponDamageMul: Math.min(2.5, Math.max(0.5, weaponDamageMul)),
    ignoresCarapace,
    onHitPoisonTurns,
    onHitPoisonRatio,
    actionTimeMul: Math.max(MIN_SPEED_OR_COST_MULTIPLIER, actionTimeMul),
    staminaAndTravelMul: Math.max(MIN_SPEED_OR_COST_MULTIPLIER, staminaAndTravelMul),
    armorReductionPenaltyPct: Math.max(0, Math.min(40, armorReductionPenaltyPct)),
    victoryHealMaxHpRatio: Math.max(0, Math.min(0.35, victoryHealMaxHpRatio)),
    sleepSanMul: Math.max(MIN_SPEED_OR_COST_MULTIPLIER, sleepSanMul),
  };
}

export function getActiveRegionEcology(
  state: Pick<WorldState, 'worldMode' | 'scene' | 'battle' | 'regionEcologies'>,
  catalog: DomainCatalogView
): CatalogMonsterEcologyDef | undefined {
  if (!isRemixMode(state) || !catalog.remix) return undefined;
  const ecoId =
    state.battle.active && state.battle.ecologyId
      ? state.battle.ecologyId
      : state.scene.current === 'dungeon'
        ? state.regionEcologies?.[REMIX_DUNGEON_ECOLOGY_KEY]
        : state.scene.placeId
          ? state.regionEcologies?.[state.scene.placeId]
          : undefined;
  if (!ecoId) return undefined;
  return catalog.remix.ecologies.find((e) => e.id === ecoId);
}

export function evaluateEcologyDamageRelation(
  state: Pick<WorldState, 'worldMode' | 'scene' | 'battle' | 'regionEcologies' | 'player'>,
  weaponId: string | null,
  effectiveRange: number,
  monsterRange: number,
  catalog: DomainCatalogView
): {
  readonly ecology?: CatalogMonsterEcologyDef;
  readonly multiplier: number;
  readonly relation: 'weakness' | 'resistance' | 'neutral';
} {
  const ecology = getActiveRegionEcology(state, catalog);
  if (!ecology) {
    return { multiplier: 1, relation: 'neutral' };
  }

  const weaponDef = weaponId ? catalog.getItem(weaponId) : undefined;
  const wType = (weaponDef?.weaponType ?? 'melee') as 'melee' | 'shoot' | 'magic';
  const eqAffixes = aggregateEquippedAffixes(state, catalog, weaponId);

  const hitsWeakAffix = Boolean(
    ecology.weakToAffixIds?.some((aid) => eqAffixes.affixIds.includes(aid))
  );
  const hitsWeakTag = Boolean(
    weaponId && ecology.weakToItemTag && hasRemixItemTag(weaponId, ecology.weakToItemTag, catalog)
  );
  const hitsWeakWeaponType = Boolean(ecology.weakToWeaponType && ecology.weakToWeaponType === wType);
  const hitsRangeWeakness = Boolean(ecology.weakToRangeAdvantage && effectiveRange > monsterRange);

  if (hitsWeakAffix || hitsWeakTag || hitsWeakWeaponType || hitsRangeWeakness) {
    return {
      ecology,
      multiplier: ecology.weaknessDamageMul,
      relation: 'weakness',
    };
  }

  if (ecology.rangedResistMul && wType === 'shoot' && !eqAffixes.ignoresCarapace) {
    return {
      ecology,
      multiplier: ecology.rangedResistMul,
      relation: 'resistance',
    };
  }

  if (ecology.closeDodgeResistMul && effectiveRange <= monsterRange) {
    return {
      ecology,
      multiplier: ecology.closeDodgeResistMul,
      relation: 'resistance',
    };
  }

  return {
    ecology,
    multiplier: 1,
    relation: 'neutral',
  };
}
