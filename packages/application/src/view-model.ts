import { t, getResourceTierLabel } from './i18n.js';
import {
  computeBodyTemperature,
  computeEffectiveMutatorModifiers,
  computeEnvTemperature,
  computePlayerDamageTakenMul,
  computeRangeBonus,
  findAffixForCatalyst,
  getActiveMutatorDefs,
  getActiveRegionEcology,
  getAffixDef,
  getMaxState,
  getPotionDisguiseForItem,
  getRemixProtectionDays,
  computePassiveBonuses,
  countContainerUsedSlots,
  computeTradeMaxStock,
  TRAP_CYCLE_HOURS,
  ensureActiveMarketQueue,
  describeBodyTemperature,
  describeTimeOfDay,
  describeRegenSpeed,
  describeTrampDialog,
  isForgeableEquipmentDef,
  isItemUnidentified,
  isRemixGracePeriod,
  isRemixMode,
  isRemixMutatorPenaltyActive,
  parseForgedItemId,
  previewSleepRecovery,
  getCombatActionPreview,
  type CombatPreview,
  type EventInteractionType,
  computeTravelTime,
  type RegenSpeedInfo,
  getTotalItemCount,
  hasRequiredItems,
  isBuildingUnlocked,
  resolveEquipSlot,
  isNightHour,
  isPlaceUnlocked,
  type AlcoSlotState,
  type BattleState,
  type CatalogPlaceDef,
  type EquipSlot,
  type FarmPlotState,
  type PassiveBonuses,
  type PlayerVitals,
  type ReincarnationRecord,
  type SceneId,
  type Season,
  type TempStatus,
  type WeatherState,
  type TrapSlotState,
  type WorldMode,
  type WorldState,
} from '@kubition/domain';
import type { GameCommand } from './commands.js';
import type { ContentCatalogPort } from './ports/content-catalog.js';

export interface RequirementView {
  readonly itemId: string;
  readonly name: string;
  readonly need: number;
  readonly have: number;
}

export interface ActionView {
  readonly id: string;
  readonly label: string;
  readonly subLabel?: string;
  readonly badge?: string;
  readonly command: GameCommand;
  readonly enabled: boolean;
  readonly disabledReason?: string;
  readonly timeCostHours?: number;
}

export interface StatBadgeView {
  readonly label: string;
  readonly tone: 'pos' | 'neg' | 'neutral';
}

export interface StudioRecipeView {
  readonly id: string;
  readonly recipeKey: string;
  readonly recipeIndex?: number;
  readonly name: string;
  readonly desc: string;
  readonly iconKey?: string;
  readonly unidentified?: boolean;
  readonly canForgeAffix?: boolean;
  readonly outputBadges: readonly StatBadgeView[];
  readonly yieldAmount: number;
  readonly maxCraftable: number;
  readonly station: 'make' | 'alchemy' | 'magic' | 'science' | 'cook';
  readonly requirements: readonly RequirementView[];
  readonly timeCostHours: number;
  readonly unlocked: boolean;
  readonly completed?: boolean;
  readonly canExecute: boolean;
  readonly disabledReason?: string;
  readonly command: GameCommand;
}

export interface WorldEventView {
  readonly eventId: string;
  readonly name: string;
  readonly desc: string;
  readonly want: readonly RequirementView[];
  readonly experienced: boolean;
  readonly handlerType?: string;
  readonly interactionType: EventInteractionType;
  readonly forever: boolean;
  readonly giveDesc?: string;
  readonly d1: readonly string[];
  readonly d2: readonly string[];
  readonly placeUnlockLabel?: string;
  readonly gifts: ReadonlyArray<{ readonly itemId: string; readonly name: string; readonly count: number }>;
  readonly triggerMonsterId?: string;
  readonly npcPortraitId?: string;
  readonly unlocked: boolean;
  readonly canResolve: boolean;
}

export interface CampBuildingView {
  readonly buildingId: string;
  readonly name: string;
  readonly desc: string;
  readonly timeNeed: number;
  readonly requirements: readonly RequirementView[];
  readonly owned: boolean;
  readonly level: number;
  readonly hasUpgradeChain: boolean;
  readonly upgradeLevel: number;
  readonly displayLabel: string;
  readonly unlocked: boolean;
  readonly canBuild: boolean;
  readonly canExecute: boolean;
  readonly disabledReason?: string;
  readonly prereqLabel?: string;
  readonly role: 'sleep' | 'cooker' | 'well' | 'toilet' | 'storage' | 'farm' | 'trap' | 'alco' | 'make' | 'science' | 'alchemy' | 'magic' | 'build' | 'other';
}

export interface BuildingUpgradeChainView {
  readonly chainId: string;
  readonly baseBuildingId: string;
  readonly baseBuildingName: string;
  readonly baseOwned: boolean;
  readonly currentLevel: number;
  readonly maxLevel: number;
  readonly nextUpgrade?: {
    readonly upgradeId: string;
    readonly name: string;
    readonly desc: string;
    readonly timeNeed: number;
    readonly scienceReq?: string | null;
    readonly requirements: readonly RequirementView[];
    readonly canUpgrade: boolean;
    readonly canExecute: boolean;
    readonly disabledReason?: string;
  };
}

export interface TradeView {
  readonly tradeId: string;
  readonly merchantName: string;
  readonly giveItemId: string;
  readonly giveItemName: string;
  readonly stock: number;
  readonly maxStock: number;
  readonly refreshRemainingHours: number;
  readonly currencyItemId: string;
  readonly currencyName: string;
  readonly unitCost: number;
  readonly couponItemId: string | null;
  readonly couponCost: number | null;
  readonly canBuyWithCurrency: boolean;
  readonly canBuyWithCoupon: boolean;
}

export interface EcologyBadgeView {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly resistDesc: string;
  readonly weaknessDesc: string;
}

export interface PlaceView {
  readonly placeId: string;
  readonly name: string;
  readonly visited: boolean;
  readonly unlocked: boolean;
  readonly isNew: boolean;
  readonly timeNeed: number;
  readonly resourceSummary: string;
  readonly isDungeonEntry: boolean;
  readonly ecology?: EcologyBadgeView;
}

export interface BagItemView {
  readonly itemId: string;
  readonly iconKey?: string;
  readonly name: string;
  readonly desc: string;
  readonly type: string;
  readonly count: number;
  readonly canUse: boolean;
  readonly canEquip: boolean;
  readonly equipSlot?: EquipSlot;
  readonly equipType?: string;
  readonly equipped: boolean;
  readonly durable?: number;
  readonly maxDurable?: number;
  readonly unidentified?: boolean;
  readonly identifiedFromDisguise?: string;
  readonly affixId?: string;
  readonly affixBadge?: string;
  readonly affixPositiveDesc?: string;
  readonly affixNegativeDesc?: string;
  readonly restoreTags: readonly ('nutrition' | 'hydration' | 'hp' | 'san')[];
  readonly categoryLabel: string;
  readonly statPills: ReadonlyArray<{ readonly label: string; readonly tone: 'pos' | 'neg' | 'neutral' }>;
  readonly tradeValue: number;
}

export interface SkillView {
  readonly skillId: string;
  readonly name: string;
  readonly desc: string;
  readonly level: number;
  readonly isTalent: boolean;
  readonly maxed: boolean;
  readonly costItemName: string;
  readonly costCount: number;
  readonly costHave: number;
  readonly canLearn: boolean;
}

export interface RemixMutatorView {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly mutexGroup: string;
  readonly positiveLabel: string;
  readonly negativeLabel: string;
  readonly summary: string;
  readonly penaltyActive: boolean;
}

export interface RemixAssayCandidateView {
  readonly publicId: string;
  readonly iconKey: string;
  readonly disguiseName: string;
  readonly desc: string;
  readonly count: number;
  readonly canAssay: boolean;
  readonly disabledReason?: string;
}

export interface RemixCatalystOptionView {
  readonly catalystItemId: string;
  readonly catalystName: string;
  readonly haveCount: number;
  readonly affixId: string;
  readonly affixName: string;
  readonly badge: string;
  readonly positiveDesc: string;
  readonly negativeDesc: string;
}

export interface RemixViewModel {
  readonly gracePeriod: boolean;
  readonly protectionDays: number;
  readonly activationDay: number;
  readonly daysUntilActivation: number;
  readonly mutators: readonly RemixMutatorView[];
  readonly identifiedCount: number;
  readonly totalPotions: number;
  readonly assay: {
    readonly buildingOwned: boolean;
    readonly requiredBuildingName: string;
    readonly timeHours: number;
    readonly requirements: readonly RequirementView[];
    readonly materialsSatisfied: boolean;
    readonly candidates: readonly RemixAssayCandidateView[];
  };
  readonly forging: {
    readonly catalysts: readonly RemixCatalystOptionView[];
    readonly ownedUnidentifiedPotionCount: number;
  };
  readonly activeEcology: EcologyBadgeView | null;
  readonly equippedAffixes: ReadonlyArray<{
    readonly slot: EquipSlot;
    readonly itemName: string;
    readonly affixId: string;
    readonly affixName: string;
    readonly badge: string;
    readonly positiveDesc: string;
    readonly negativeDesc: string;
  }>;
}

export interface GameViewModel {
  readonly worldMode: WorldMode;
  readonly remix: RemixViewModel | null;
  readonly dead: boolean;
  readonly deathCause: string | null;
  readonly generation: number;
  readonly clock: {
    readonly day: number;
    readonly hour: number;
    readonly season: Season;
    readonly isNight: boolean;
    readonly envTemp: number;
    readonly bodyTemp: number;
    readonly tempStatus: TempStatus;
    readonly weather: WeatherState;
    readonly timeOfDayLabel: string;
  };
  readonly player: {
    readonly vitals: PlayerVitals;
    readonly maxVital: number;
    readonly maxVitals: {
      readonly hp: number;
      readonly full: number;
      readonly moist: number;
      readonly ps: number;
      readonly san: number;
    };
    readonly equip: Readonly<Record<EquipSlot, string | null>>;
    readonly durable: Readonly<Record<string, number>>;
  };
  readonly scene: {
    readonly current: SceneId;
    readonly placeId: string | null;
    readonly placeName: string;
    readonly returnHomeHours: number;
  };
  readonly camp: readonly CampBuildingView[];
  readonly upgrades: readonly BuildingUpgradeChainView[];
  readonly facilities: {
    readonly farm: {
      readonly owned: boolean;
      readonly slotCap: number;
      readonly slots: readonly (FarmPlotState & { readonly itemName: string; readonly remainingHours: number })[];
      readonly crops: readonly {
        readonly cropId: string;
        readonly outputItemId: string;
        readonly name: string;
        readonly yieldAmount: number;
        readonly timeMax: number;
        readonly requirements: readonly RequirementView[];
        readonly canPlant: boolean;
      }[];
    };
    readonly traps: {
      readonly owned: boolean;
      readonly slotCap: number;
      readonly slots: readonly (TrapSlotState & {
        readonly trapName: string;
        readonly desc: string;
        readonly remainingHours: number;
        readonly cycleHours: number;
        readonly isSentry: boolean;
        readonly rewardItems: readonly { readonly itemId: string; readonly name: string; readonly count: number }[];
      })[];
      readonly recipes: readonly {
        readonly trapId: string;
        readonly name: string;
        readonly isSentry: boolean;
        readonly chancePct: number;
        readonly cycleHours: number;
        readonly yields: readonly { readonly itemId: string; readonly name: string; readonly count: number }[];
        readonly requirements: readonly RequirementView[];
        readonly canSet: boolean;
      }[];
    };
    readonly alco: {
      readonly owned: boolean;
      readonly slotCap: number;
      readonly slots: readonly (AlcoSlotState & { readonly itemName: string; readonly remainingHours: number })[];
      readonly recipes: readonly {
        readonly recipeId: string;
        readonly outputItemId: string;
        readonly name: string;
        readonly yieldAmount: number;
        readonly timeMax: number;
        readonly requirements: readonly RequirementView[];
        readonly canStart: boolean;
      }[];
    };
    readonly well: {
      readonly owned: boolean;
      readonly water: number;
      readonly cap: number;
    };
    readonly toilet: {
      readonly owned: boolean;
      readonly hasShower: boolean;
      readonly excreteCooldown: number;
      readonly showerCooldown: number;
    };
  };
  readonly trades: readonly TradeView[];
  readonly townProgress: {
    readonly atTradePlace: boolean;
    readonly trampFoodCount: number;
    readonly townEventLevel: number;
  };
  readonly bag: {
    readonly used: number;
    readonly capacity: number;
    readonly items: readonly BagItemView[];
  };
  readonly bigBox: {
    readonly owned: boolean;
    readonly accessible: boolean;
    readonly used: number;
    readonly capacity: number;
    readonly items: readonly BagItemView[];
  };
  readonly passives: PassiveBonuses;
  readonly robber: {
    readonly cooldownDays: number;
  };
  readonly places: readonly PlaceView[];
  readonly dungeon: {
    readonly active: boolean;
    readonly unlocked: boolean;
    readonly stairCount: number;
    readonly roomCount: number;
    readonly deepest: number;
    readonly maxFloor: number;
  };
  readonly studio: {
    readonly make: readonly StudioRecipeView[];
    readonly alchemy: readonly StudioRecipeView[];
    readonly magic: readonly StudioRecipeView[];
    readonly science: readonly StudioRecipeView[];
    readonly cook: readonly StudioRecipeView[];
  };
  readonly events: readonly WorldEventView[];
  readonly eventStats: {
    readonly completed: number;
    readonly total: number;
  };
  readonly availableActions: readonly ActionView[];
  readonly skills: readonly SkillView[];
  readonly atAcademy: boolean;
  readonly reincarnation: {
    readonly canReincarnate: boolean;
    readonly maouLevel: number;
    readonly keepLimit: number;
    readonly history: readonly ReincarnationRecord[];
  };
  readonly faction: {
    readonly choice: string | null;
    readonly choiceName: string | null;
    readonly options: ReadonlyArray<{
      readonly id: string;
      readonly name: string;
      readonly placeId: string;
      readonly skillName: string;
      readonly desc: string;
      readonly locked: boolean;
      readonly chosen: boolean;
    }>;
  };
  readonly quickWeapons: ReadonlyArray<{
    readonly itemId: string;
    readonly name: string;
    readonly weaponType: string;
    readonly damage: number;
    readonly range: number;
    readonly bulletName: string | null;
    readonly hasAmmo: boolean;
    readonly pinned: boolean;
  }>;
  readonly thief: {
    readonly atTheftPlace: boolean;
    readonly unlocked: boolean;
    readonly requiredItemName: string;
    readonly successChancePct: number;
    readonly cooldownHours: number;
    readonly canAttempt: boolean;
  };
  readonly groundLoot: ReadonlyArray<{
    readonly itemId: string;
    readonly iconKey?: string;
    readonly unidentified?: boolean;
    readonly name: string;
    readonly count: number;
    readonly desc: string;
  }>;
  readonly placeExploration: {
    readonly canScavenge: boolean;
    readonly scavengeSummary: string;
    readonly scavengePsCost: number;
    readonly scavengeHours: number;
    readonly canHunt: boolean;
    readonly huntSummary: string;
    readonly huntPsCost: number;
    readonly ecology?: EcologyBadgeView;
    readonly hasTramp: boolean;
    readonly tramp: {
      readonly eventId: string | null;
      readonly npcPortraitId: string | null;
      readonly foodValue: number;
      readonly targetValue: number;
      readonly unlockedTown: boolean;
      readonly dialog: string;
    };
  };
  readonly placeResources: ReadonlyArray<{
    readonly resourceId: string;
    readonly name: string;
    readonly actionLabel: string;
    readonly remaining: number;
    readonly cap: number;
    readonly timeNeed: number;
    readonly psCost: number;
    readonly yields: ReadonlyArray<{ readonly itemId: string; readonly name: string; readonly count: number }>;
    readonly toolRequirements: ReadonlyArray<{ readonly label: string; readonly satisfied: boolean }>;
    readonly regen: RegenSpeedInfo;
    readonly canCollect: boolean;
    readonly canExecute: boolean;
    readonly disabledReason?: string;
  }>;
  readonly sleepSummary: {
    readonly tierLevel: number;
    readonly tierLabel: string;
    readonly sleepBonus: number;
    readonly perHourPs: number;
    readonly perHourHp: number;
    readonly perHourSan: number;
    readonly isWinter: boolean;
    readonly hasHeatedBed: boolean;
    readonly fuelItemName: string;
    readonly fuelHave: number;
    readonly canSleep: boolean;
    readonly disabledReason?: string;
  };
  readonly securityBox: {
    readonly protectedItems: readonly string[];
    readonly capacity: number;
  };
  readonly combatPreview: CombatPreview | null;
  readonly battle: BattleState | null;
  readonly nameLookup: Readonly<Record<string, string>>;
  readonly market: {
    readonly unlocked: boolean;
    readonly anchorPlaceId: string | null;
    readonly tradeMul: number;
    readonly trades: ReadonlyArray<{
      readonly tradeId: string;
      readonly merchantName: string;
      readonly giveItemId: string;
      readonly giveItemName: string;
      readonly giveItemDesc: string;
      readonly giveItemValue: number;
      readonly stock: number;
      readonly maxStock: number;
      readonly refreshRemainingHours: number;
    }>;
  };
  readonly character: {
    readonly slots: ReadonlyArray<{
      readonly slot: EquipSlot;
      readonly slotLabel: string;
      readonly item: BagItemView | null;
    }>;
    readonly stats: {
      readonly damageReductionPct: number;
      readonly meleeBonusPct: number;
      readonly shootBonusPct: number;
      readonly magicBonusPct: number;
      readonly rangeBonus: number;
      readonly tempBuff: number;
      readonly travelSpeedBonusPct: number;
      readonly collectSpeedBonusPct: number;
      readonly makeSpeedBonusPct: number;
      readonly cookSpeedBonusPct: number;
      readonly runBonusPct: number;
      readonly generation: number;
    };
    readonly activeTechs: ReadonlyArray<{
      readonly id: string;
      readonly name: string;
      readonly desc: string;
    }>;
  };
}

function pickDisguiseIconKey(disguiseId: string, catalog: ContentCatalogPort): string {
  const pool = catalog.remix?.potionItemIds ?? [];
  if (pool.length === 0) return disguiseId;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < disguiseId.length; i++) {
    h = Math.imul(h ^ disguiseId.charCodeAt(i), 16777619) >>> 0;
  }
  return pool[h % pool.length]!;
}

function mapReqList(state: WorldState, req: Readonly<Record<string, number>>, catalog: ContentCatalogPort): readonly RequirementView[] {
  return Object.entries(req).map(([itemId, need]) => {
    const disguise = getPotionDisguiseForItem(state, itemId, catalog);
    const unidentified = isItemUnidentified(state, itemId);
    if (unidentified && disguise) {
      return {
        itemId: disguise.token,
        name: disguise.name,
        need,
        have: getTotalItemCount(state, itemId),
      };
    }
    return {
      itemId,
      name: catalog.getItem(itemId)?.name ?? itemId,
      need,
      have: getTotalItemCount(state, itemId),
    };
  });
}

function amountToRichness(amount: number): string {
  for (let i = 0; i < 4; i++) {
    if (amount < i * 10 + 10) return getResourceTierLabel(i);
  }
  return getResourceTierLabel(4);
}

function computePlaceResourceSummary(placeDef: CatalogPlaceDef, catalog: ContentCatalogPort): string {
  const things = placeDef.things;
  if (!things || Object.keys(things).length === 0) {
    if (placeDef.entry === 'dungeon') return '古老地牢入口';
    if (placeDef.science) return '学院与进修';
    return '探索区域';
  }
  const totals: Record<string, number> = {};
  for (const [itemId, amt] of Object.entries(things)) {
    const type = catalog.getItem(itemId)?.type ?? 'met';
    const label =
      type === 'food' || type === 'cooked' ? '食材'
        : type === 'met' || type === 'tool' ? '材料'
          : type === 'quest' ? '线索'
            : '物资';
    totals[label] = (totals[label] ?? 0) + amt;
  }
  return Object.entries(totals)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([label, amt]) => `${label} ${amountToRichness(amt)}`)
    .join(' · ');
}

function buildItemStatPills(
  def: ReturnType<ContentCatalogPort['getItem']>,
  opts?: {
    readonly durable?: number;
    readonly maxDurable?: number;
    readonly includeValue?: boolean;
    readonly affixBadge?: string;
  }
): readonly StatBadgeView[] {
  if (!def) return [];
  const pills: StatBadgeView[] = [];
  if (opts?.affixBadge) {
    pills.push({ label: opts.affixBadge, tone: 'pos' });
  }
  const d = def as unknown as Record<string, unknown>;
  const eff = def.effect;
  if (eff) {
    const effMap: Array<[string, string]> = [
      ['hp', t('vital.hp')],
      ['full', t('vital.full')],
      ['moist', t('vital.moist')],
      ['ps', t('vital.ps')],
      ['san', t('vital.san')],
      ['temp', t('vital.temp')],
    ];
    for (const [ek, elbl] of effMap) {
      const val = eff[ek];
      if (typeof val === 'number' && val !== 0) {
        pills.push({
          label: `${elbl}:${val > 0 ? `+${val}` : val}`,
          tone: ek === 'temp' ? 'neutral' : val > 0 ? 'pos' : 'neg',
        });
      }
    }
  }
  if (typeof def.damage === 'number' && def.damage > 0) {
    pills.push({ label: `伤害:${def.damage}`, tone: 'neutral' });
  }
  if (typeof def.range === 'number' && def.range > 0) {
    pills.push({ label: `射程:${def.range}`, tone: 'neutral' });
  }
  const maxDur = opts?.maxDurable ?? def.durable;
  if (typeof maxDur === 'number' && maxDur > 0) {
    pills.push({
      label: opts?.durable !== undefined ? `耐久:${opts.durable}/${maxDur}` : `耐久:${maxDur}`,
      tone: 'neutral',
    });
  }
  if (typeof d.dmgMul === 'number' && d.dmgMul !== 1) {
    if (d.dmgMul < 1) {
      pills.push({ label: `减伤:${Math.round((1 - d.dmgMul) * 100)}%`, tone: 'pos' });
    } else {
      pills.push({ label: `承伤:${Math.round(d.dmgMul * 100)}%`, tone: 'neg' });
    }
  }
  if (typeof def.tempBuff === 'number' && def.tempBuff !== 0) {
    pills.push({
      label: `${def.tempBuff > 0 ? '保暖' : '降温'}:${def.tempBuff > 0 ? `+${def.tempBuff}` : def.tempBuff}`,
      tone: def.tempBuff > 0 ? 'pos' : 'neutral',
    });
  }
  if (typeof def.tempDownMul === 'number' && def.tempDownMul < 1) {
    pills.push({ label: `抗寒:${Math.round((1 - def.tempDownMul) * 100)}%`, tone: 'pos' });
  }
  if (typeof def.tempUpMul === 'number' && def.tempUpMul < 1) {
    pills.push({ label: `隔热:${Math.round((1 - def.tempUpMul) * 100)}%`, tone: 'pos' });
  }
  if (typeof d.block === 'number' && d.block > 0) {
    pills.push({ label: `格挡:${Math.round(d.block * 100)}%`, tone: 'pos' });
  }
  if (typeof d.frozen === 'number' && d.frozen > 0) {
    pills.push({ label: `冻结:${Math.round(d.frozen * 100)}%`, tone: 'pos' });
  }
  if (typeof d.frozenArm === 'number' && d.frozenArm > 0) {
    pills.push({ label: `冰甲:${Math.round(d.frozenArm * 100)}%`, tone: 'pos' });
  }
  if (typeof d.fear === 'number' && d.fear > 0) {
    pills.push({ label: `恐惧:${Math.round(d.fear * 100)}%`, tone: 'pos' });
  }
  if (typeof d.meleeMul === 'number' && d.meleeMul > 0) {
    pills.push({ label: `近战:+${Math.round(d.meleeMul * 100)}%`, tone: 'pos' });
  }
  if (typeof d.shootMul === 'number' && d.shootMul > 0) {
    pills.push({ label: `射击:+${Math.round(d.shootMul * 100)}%`, tone: 'pos' });
  }
  if (typeof d.magicMul === 'number' && d.magicMul > 0) {
    pills.push({ label: `魔法:+${Math.round(d.magicMul * 100)}%`, tone: 'pos' });
  }
  if (typeof d.moveFaster === 'number' && d.moveFaster < 1) {
    pills.push({ label: `移速:+${Math.round((1 - d.moveFaster) * 100)}%`, tone: 'pos' });
  }
  if (typeof d.collectSpeed === 'number' && d.collectSpeed < 1) {
    pills.push({ label: `采集提速:${Math.round((1 - d.collectSpeed) * 100)}%`, tone: 'pos' });
  }
  if (typeof d.agileInc === 'number' && d.agileInc !== 0) {
    pills.push({ label: `射程优势:${d.agileInc > 0 ? `+${d.agileInc}` : d.agileInc}`, tone: d.agileInc > 0 ? 'pos' : 'neg' });
  }
  if (def.rec) {
    const recMap: Record<string, string> = {
      hp: t('vital.hp'),
      full: t('vital.full'),
      moist: t('vital.moist'),
      ps: t('vital.ps'),
      san: t('vital.san'),
    };
    for (const [rk, rval] of Object.entries(def.rec)) {
      if (typeof rval === 'number' && rval !== 0) {
        pills.push({
          label: `${recMap[rk] ?? rk}:${rval > 0 ? `+${rval}` : rval}/h`,
          tone: rval > 0 ? 'pos' : 'neg',
        });
      }
    }
  }
  if (opts?.includeValue && typeof def.value === 'number' && def.value > 0 && pills.length < 5) {
    pills.push({ label: `价值:${def.value}`, tone: 'neutral' });
  }
  return pills;
}

function projectContainerItems(
  rawItems: Readonly<Record<string, number>>,
  state: WorldState,
  equippedIds: ReadonlySet<string>,
  catalog: ContentCatalogPort
): BagItemView[] {
  const mutMods = computeEffectiveMutatorModifiers(state, catalog);
  return Object.entries(rawItems)
    .filter(([, count]) => count > 0)
    .map(([itemId, count]) => {
      const def = catalog.getItem(itemId);
      const { baseItemId, affixId } = parseForgedItemId(itemId);
      const affix = getAffixDef(affixId, catalog);
      const disguise = getPotionDisguiseForItem(state, baseItemId, catalog);
      const unidentified = isItemUnidentified(state, baseItemId);

      if (unidentified && disguise) {
        return {
          itemId: disguise.token,
          iconKey: pickDisguiseIconKey(disguise.id, catalog),
          name: disguise.name,
          desc: disguise.desc,
          type: 'mystery_elixir',
          count,
          canUse: true,
          canEquip: false,
          equipped: false,
          unidentified: true,
          restoreTags: [],
          categoryLabel: '秘药',
          statPills: [{ label: '？效果未知', tone: 'neutral' }],
          tradeValue: Math.round(15 * (catalog.balance.TRADE_MUL ?? 0.75) * 100) / 100,
        };
      }

      const restoreTags: Array<'nutrition' | 'hydration' | 'hp' | 'san'> = [];
      if ((def?.effect?.full ?? 0) > 0 || def?.type === 'food' || def?.type === 'cooked') restoreTags.push('nutrition');
      if ((def?.effect?.moist ?? 0) > 0) restoreTags.push('hydration');
      if ((def?.effect?.hp ?? 0) > 0) restoreTags.push('hp');
      if ((def?.effect?.san ?? 0) > 0) restoreTags.push('san');
      const maxDurable = def?.durable;
      const durable = maxDurable !== undefined ? (state.player.durable[itemId] ?? maxDurable) : undefined;

      const remixFallbackVal = isRemixMode(state) ? catalog.remix?.remixBaseTradeValues?.[baseItemId] : undefined;
      const rawVal = def?.value ?? remixFallbackVal ?? 0;
      const isMetalTrade = isRemixMode(state) && Boolean(catalog.remix?.itemTags[baseItemId]?.includes('metal_trade'));
      const effectiveBaseVal = isMetalTrade ? rawVal * mutMods.metalTradeValueMul : rawVal;

      return {
        itemId,
        iconKey: baseItemId,
        name: def?.name ?? itemId,
        desc: def?.desc ?? '',
        type: def?.type ?? 'met',
        count,
        canUse: Boolean(def?.canUse || restoreTags.length > 0),
        canEquip: resolveEquipSlot(def) !== null,
        equipSlot: resolveEquipSlot(def) ?? undefined,
        equipType: def?.equipType,
        equipped: equippedIds.has(itemId),
        durable,
        maxDurable,
        ...(disguise && !unidentified ? { identifiedFromDisguise: disguise.name } : {}),
        ...(affix
          ? {
              affixId: affix.id,
              affixBadge: affix.badge,
              affixPositiveDesc: affix.positiveDesc,
              affixNegativeDesc: affix.negativeDesc,
            }
          : {}),
        restoreTags,
        categoryLabel: (() => {
          const tp = def?.type ?? 'met';
          if (tp === 'cooked') return '食品';
          if (tp === 'food') return '食材';
          if (tp === 'weapon') return '武器';
          if (tp === 'equip' || def?.equipType) return '装备';
          if (tp === 'bullet') return '弹药';
          if (tp === 'tool') return '工具';
          if (tp === 'poizon' || tp === 'potion' || tp === 'medicine') return '药剂';
          if (tp === 'quest') return '任务';
          return '材料';
        })(),
        statPills: buildItemStatPills(def, {
          durable,
          maxDurable,
          ...(affix ? { affixBadge: affix.badge } : {}),
        }),
        tradeValue:
          itemId === catalog.initialLoadout.tradeCouponItemId
            ? (def?.value ?? 30)
            : Math.round(effectiveBaseVal * (catalog.balance.TRADE_MUL ?? 0.75) * 100) / 100,
      };
    });
}

export function projectViewModel(state: WorldState, catalog: ContentCatalogPort): GameViewModel {
  const worldMode: WorldMode = state.worldMode === 'remix' ? 'remix' : 'classic';
  const remixActive = isRemixMode(state);
  const mutMods = computeEffectiveMutatorModifiers(state, catalog);
  const night = isNightHour(state.time.hour, catalog);
  const weather: WeatherState = state.weather ?? { type: 'clear', label: '晴朗', tempDelta: 0, sanDeltaPerHour: 0, remainingHours: 8 };
  const envTemp = computeEnvTemperature(state.season, night, weather.tempDelta) + mutMods.envTempDelta;
  const bodyTemp = Math.round(state.player.vitals.temp * 10) / 10;
  const tempStatus = describeBodyTemperature(bodyTemp);
  const passives = computePassiveBonuses(state, catalog);

  const equippedIds = new Set(Object.values(state.player.equip).filter((x): x is string => Boolean(x)));
  const bagBox = state.containers.bag ?? { items: {}, capacity: passives.bagCapacity };
  const bagItems = projectContainerItems(bagBox.items, state, equippedIds, catalog);
  const used = countContainerUsedSlots(bagBox.items, catalog);

  const bigBoxBldId = catalog.initialLoadout.bigBoxBuildingId;
  const bigBoxOwned = bigBoxBldId ? Boolean(state.buildings[bigBoxBldId]?.owned) : true;
  const bigBoxRaw = state.containers.bigBox ?? { items: {}, capacity: passives.bigBoxCapacity };
  const bigBoxItems = projectContainerItems(bigBoxRaw.items, state, equippedIds, catalog);
  const bigBoxUsed = countContainerUsedSlots(bigBoxRaw.items, catalog);

  const upgradeLevelByBase = new Map<string, number>();
  for (const chainId of catalog.listBuildingUpgradeChains?.() ?? []) {
    const baseId = chainId.replace(/Update$/, '');
    const ownedList = state.buildingUpgrades?.[chainId] ?? [];
    upgradeLevelByBase.set(baseId, ownedList.length);
  }
  const sleepPreview1h = previewSleepRecovery(state, 1, catalog);
  const bedTierLabel = sleepPreview1h.tierLevel === 0 ? t('ui.sleepFloor') : sleepPreview1h.tierLabel;

  const camp: CampBuildingView[] = catalog
    .listBuildingIds()
    .map((buildingId): CampBuildingView | null => {
      const def = catalog.getBuilding(buildingId);
      if (!def) return null;
      if ((!def.require || Object.keys(def.require).length === 0) && def.timeNeed === undefined) {
        return null;
      }
      const bState = state.buildings[buildingId] ?? { owned: false, level: 0 };
      const unlocked = isBuildingUnlocked(state, def);
      const req = def.require ?? {};
      const prereqLabel =
        def.building && !state.buildings[def.building]?.owned
          ? `需先建造 ${catalog.getBuilding(def.building)?.name ?? def.building}`
          : def.science && !state.player.skills[def.science]
            ? `需先研发 ${catalog.getScience(def.science)?.name ?? def.science}`
            : undefined;
      const role: CampBuildingView['role'] =
        buildingId === catalog.initialLoadout.bigBoxBuildingId
          ? 'storage'
          : buildingId === catalog.initialLoadout.farmBuildingId
            ? 'farm'
            : buildingId === catalog.initialLoadout.campTrapBuildingId
              ? 'trap'
              : buildingId === catalog.initialLoadout.alcoBuildingId
                ? 'alco'
                : buildingId === catalog.initialLoadout.wellBuildingId
                  ? 'well'
                  : buildingId === catalog.initialLoadout.toiletBuildingId
                    ? 'toilet'
                    : buildingId === 'build'
                      ? 'build'
                      : buildingId.toLowerCase().includes('sleep')
                        ? 'sleep'
                        : buildingId.toLowerCase().includes('cook')
                          ? 'cooker'
                          : buildingId.toLowerCase().includes('science')
                            ? 'science'
                            : buildingId.toLowerCase().includes('alchemy')
                              ? 'alchemy'
                              : buildingId.toLowerCase().includes('magic')
                                ? 'magic'
                                : buildingId.toLowerCase().includes('make')
                                  ? 'make'
                                  : 'other';
      const hasUpgradeChain = upgradeLevelByBase.has(buildingId);
      const upgradeLevel = upgradeLevelByBase.get(buildingId) ?? 0;
      const displayLabel = !hasUpgradeChain
        ? def.name
        : role === 'sleep'
          ? `${bedTierLabel} Lv.${upgradeLevel}`
          : `${def.name} Lv.${upgradeLevel}`;
      return {
        buildingId,
        name: def.name,
        desc: def.desc ?? '',
        timeNeed: def.timeNeed ?? catalog.balance.DEFAULT_BUILD_TIME ?? 4,
        requirements: mapReqList(state, req, catalog),
        owned: bState.owned,
        level: bState.level,
        hasUpgradeChain,
        upgradeLevel,
        displayLabel,
        unlocked,
        canBuild: !bState.owned && state.scene.current === 'home' && unlocked && hasRequiredItems(state, req),
        canExecute: !bState.owned && state.scene.current === 'home' && unlocked && hasRequiredItems(state, req),
        disabledReason:
          bState.owned
            ? '已建成'
            : state.scene.current !== 'home'
              ? '需返回营地'
              : prereqLabel
                ? prereqLabel
                : !hasRequiredItems(state, req)
                  ? '材料不足'
                  : undefined,
        role,
        ...(prereqLabel ? { prereqLabel } : {}),
      };
    })
    .filter((b): b is CampBuildingView => b !== null);

  // Project 5 building upgrade chains
  const upgrades: BuildingUpgradeChainView[] = (catalog.listBuildingUpgradeChains?.() ?? []).map((chainId) => {
    const chain = catalog.getBuildingUpgradeChain?.(chainId) ?? {};
    const ids = Object.keys(chain);
    const ownedList = state.buildingUpgrades?.[chainId] ?? [];
    const baseBuildingId = chainId.replace(/Update$/, '');
    const baseOwned = Boolean(state.buildings[baseBuildingId]?.owned);
    const nextId = ids.find((uid) => !ownedList.includes(uid));
    const nextDef = nextId ? chain[nextId] : undefined;
    const nextUpgrade = nextId && nextDef
      ? {
          upgradeId: nextId,
          name: catalog.getItem(nextId)?.name ?? nextId,
          desc: catalog.getItem(nextId)?.desc ?? '设施升级',
          timeNeed: nextDef.timeNeed ?? catalog.balance.DEFAULT_BUILD_TIME ?? 4,
          scienceReq: nextDef.science ?? null,
          requirements: mapReqList(state, nextDef.require ?? {}, catalog),
          canUpgrade:
            state.scene.current === 'home' &&
            baseOwned &&
            (!nextDef.science || ownedList.includes(nextDef.science) || Boolean(state.player.skills[nextDef.science])) &&
            hasRequiredItems(state, nextDef.require ?? {}),
          canExecute:
            state.scene.current === 'home' &&
            baseOwned &&
            (!nextDef.science || ownedList.includes(nextDef.science) || Boolean(state.player.skills[nextDef.science])) &&
            hasRequiredItems(state, nextDef.require ?? {}),
          disabledReason:
            state.scene.current !== 'home'
              ? '需返回营地'
              : !baseOwned
                ? '需先建造基础设施'
                : nextDef.science && !ownedList.includes(nextDef.science) && !state.player.skills[nextDef.science]
                  ? '需前置科技'
                  : !hasRequiredItems(state, nextDef.require ?? {})
                    ? '材料不足'
                    : undefined,
        }
      : undefined;
    return {
      chainId,
      baseBuildingId,
      baseBuildingName: catalog.getBuilding(baseBuildingId)?.name ?? baseBuildingId,
      baseOwned,
      currentLevel: ownedList.length,
      maxLevel: ids.length,
      ...(nextUpgrade ? { nextUpgrade } : {}),
    };
  });

  // Project camp cyclic facilities
  const fac = state.facilities ?? { farm: [], traps: [], alco: [], wellWater: 10 };
  const farmOwned = Boolean(catalog.initialLoadout.farmBuildingId && state.buildings[catalog.initialLoadout.farmBuildingId]?.owned);
  const trapOwned = Boolean(catalog.initialLoadout.campTrapBuildingId && state.buildings[catalog.initialLoadout.campTrapBuildingId]?.owned);
  const alcoOwned = Boolean(catalog.initialLoadout.alcoBuildingId && state.buildings[catalog.initialLoadout.alcoBuildingId]?.owned);
  const wellOwned = Boolean(catalog.initialLoadout.wellBuildingId && state.buildings[catalog.initialLoadout.wellBuildingId]?.owned);
  const toiletOwned = Boolean(catalog.initialLoadout.toiletBuildingId && state.buildings[catalog.initialLoadout.toiletBuildingId]?.owned);

  const formatTrapDisplayName = (
    trapId: string,
    tdef: { readonly desc?: string; readonly require?: Readonly<Record<string, number>> } | undefined
  ): string => {
    const raw = (tdef?.desc ?? '').replace(/^\[|\]$/g, '').trim();
    if (!raw) return trapId;
    const reqKeys = Object.keys(tdef?.require ?? {});
    if (reqKeys.length === 1) {
      const baitName = catalog.getItem(reqKeys[0]!)?.name;
      if (baitName && baitName.startsWith(raw) && baitName.length > raw.length) {
        return `${baitName}陷阱`;
      }
    }
    return raw.endsWith('陷阱') ? raw : `${raw}陷阱`;
  };

  const formatAlcoDisplayName = (
    recipeId: string,
    adef: { readonly desc?: string; readonly itemGet: string; readonly require?: Readonly<Record<string, number>> } | undefined
  ): string => {
    if (!adef) return recipeId;
    const outName = catalog.getItem(adef.itemGet)?.name ?? recipeId;
    const tag = (adef.desc ?? '').replace(/^\[|\]$/g, '').trim();
    if (!tag || tag === outName) return outName;
    const reqKeys = Object.keys(adef.require ?? {});
    if (reqKeys.length === 1) {
      const srcName = catalog.getItem(reqKeys[0]!)?.name;
      if (srcName) return `${outName}（${srcName}${tag}）`;
    }
    return `${outName}（${tag}）`;
  };

  const facilities = {
    farm: {
      owned: farmOwned,
      slotCap: passives.farmSlotCap,
      slots: fac.farm.map((p) => {
        const cdef = catalog.getCrop?.(p.cropId);
        return {
          ...p,
          itemName: (cdef ? catalog.getItem(cdef.itemGet)?.name : undefined) ?? p.cropId,
          remainingHours: p.ready ? 0 : Math.max(0.1, Math.round((p.timeMax - p.elapsedHours) * 10) / 10),
        };
      }),
      crops: (catalog.listCropIds?.() ?? []).map((cropId) => {
        const cdef = catalog.getCrop!(cropId)!;
        const req = cdef.require ?? {};
        return {
          cropId,
          outputItemId: cdef.itemGet,
          name: catalog.getItem(cdef.itemGet)?.name ?? cdef.desc?.replace(/^\[|\]$/g, '') ?? cropId,
          yieldAmount: cdef.itemAmount,
          timeMax: cdef.timeMax,
          requirements: mapReqList(state, req, catalog),
          canPlant: farmOwned && state.season !== 'winter' && fac.farm.length < passives.farmSlotCap && hasRequiredItems(state, req),
        };
      }),
    },
    traps: {
      owned: trapOwned,
      slotCap: passives.trapSlotCap,
      slots: fac.traps.map((t) => {
        const tdef = catalog.getTrap?.(t.trapId);
        const trapName = formatTrapDisplayName(t.trapId, tdef);
        const isSentry = (tdef?.chance ?? catalog.balance.DEFAULT_TRAP_CHANCE ?? 0.2) <= 0;
        const safeElapsed = Math.max(0, t.elapsedHours % TRAP_CYCLE_HOURS);
        const remainingHours = t.triggered || isSentry
          ? 0
          : Math.max(0.1, Math.round((TRAP_CYCLE_HOURS - safeElapsed) * 10) / 10);
        const rewardItems = Object.entries(t.reward)
          .filter(([, count]) => count > 0)
          .map(([itemId, count]) => ({
            itemId,
            name: catalog.getItem(itemId)?.name ?? itemId,
            count,
          }));
        return {
          ...t,
          trapName,
          desc: trapName,
          remainingHours,
          cycleHours: TRAP_CYCLE_HOURS,
          isSentry,
          rewardItems,
        };
      }),
      recipes: (catalog.listTrapIds?.() ?? [])
        .filter((trapId) => {
          const tdef = catalog.getTrap?.(trapId);
          if (!tdef) return false;
          return !tdef.science || Boolean(state.player.skills[tdef.science]);
        })
        .map((trapId) => {
          const tdef = catalog.getTrap!(trapId)!;
          const req = tdef.require ?? {};
          const isSentry = (tdef.chance ?? catalog.balance.DEFAULT_TRAP_CHANCE ?? 0.2) <= 0;
          const effChance = isSentry ? 0 : Math.min(1, Math.max(0.05, tdef.chance + passives.trapChanceBonus));
          const yields = Object.entries(tdef.itemGet)
            .filter(([, count]) => count > 0)
            .map(([itemId, count]) => ({
              itemId,
              name: catalog.getItem(itemId)?.name ?? itemId,
              count: count + (isSentry ? 0 : passives.trapGetBonus),
            }));
          return {
            trapId,
            name: formatTrapDisplayName(trapId, tdef),
            isSentry,
            chancePct: Math.round(effChance * 100),
            cycleHours: TRAP_CYCLE_HOURS,
            yields,
            requirements: mapReqList(state, req, catalog),
            canSet: trapOwned && fac.traps.length < passives.trapSlotCap && hasRequiredItems(state, req),
          };
        }),
    },
    alco: {
      owned: alcoOwned,
      slotCap: passives.alcoSlotCap,
      slots: fac.alco.map((a) => {
        const adef = catalog.getAlcoRecipe?.(a.recipeId);
        return {
          ...a,
          itemName: (adef ? catalog.getItem(adef.itemGet)?.name : undefined) ?? a.recipeId,
          remainingHours: a.ready ? 0 : Math.max(0.1, Math.round(((a.timeMax - a.elapsedHours) / Math.max(0.25, mutMods.alcoSpeedMul)) * 10) / 10),
        };
      }),
      recipes: (catalog.listAlcoRecipeIds?.() ?? []).map((recipeId) => {
        const adef = catalog.getAlcoRecipe!(recipeId)!;
        const req = adef.require ?? {};
        return {
          recipeId,
          outputItemId: adef.itemGet,
          name: formatAlcoDisplayName(recipeId, adef),
          yieldAmount: adef.itemAmount,
          timeMax: Math.max(1, Math.round((adef.timeMax / Math.max(0.25, mutMods.alcoSpeedMul)) * 10) / 10),
          requirements: mapReqList(state, req, catalog),
          canStart: alcoOwned && state.season !== 'winter' && fac.alco.length < passives.alcoSlotCap && hasRequiredItems(state, req),
        };
      }),
    },
    well: {
      owned: wellOwned,
      water: Math.floor(fac.wellWater),
      cap: 10 + passives.wellBonus * 5,
    },
    toilet: {
      owned: toiletOwned,
      hasShower: passives.toiletHasShower,
      excreteCooldown: state.player.cooldowns.excrete ?? 0,
      showerCooldown: state.player.cooldowns.shower ?? 0,
    },
  };

  // Project Silverbrook Town trades
  const atTradePlace = Boolean(
    catalog.initialLoadout.tradePlaceId &&
    state.scene.current === 'place' &&
    state.scene.placeId === catalog.initialLoadout.tradePlaceId
  );
  const currencyId = catalog.initialLoadout.tradeCurrencyItemId ?? '';
  const couponId = catalog.initialLoadout.tradeCouponItemId ?? null;
  const currencyBaseVal = Math.max(1, catalog.getItem(currencyId)?.value ?? 30);
  const currencyVal =
    remixActive && catalog.remix?.itemTags[currencyId]?.includes('metal_trade')
      ? currencyBaseVal * mutMods.metalTradeValueMul
      : currencyBaseVal;
  const couponVal = couponId ? Math.max(1, catalog.getItem(couponId)?.value ?? 30) : 30;
  const discount = catalog.balance.TRADE_MUL ?? 0.75;

  const trades: TradeView[] = atTradePlace
    ? (catalog.listTradeIds?.() ?? [])
        .map((tradeId): TradeView | null => {
          const def = catalog.getTrade?.(tradeId);
          if (!def) return null;
          if (def.day && state.time.day < def.day) return null;
          if (def.season && state.season !== def.season) return null;
          const maxStock = Math.max(1, Math.round(def.max * passives.tradeMaxMul));
          const ts = state.trades?.[tradeId] ?? { stock: maxStock, refreshRemainingHours: def.time };
          const giveDef = catalog.getItem(def.give);
          const giveVal = Math.max(1, giveDef?.value ?? 5);
          const unitCost = Math.max(1, Math.ceil(giveVal / currencyVal));
          const couponCost = couponId ? Math.max(1, Math.ceil((giveVal * discount) / couponVal)) : null;
          return {
            tradeId,
            merchantName: def.name,
            giveItemId: def.give,
            giveItemName: giveDef?.name ?? def.give,
            stock: ts.stock,
            maxStock,
            refreshRemainingHours: Math.ceil(ts.refreshRemainingHours),
            currencyItemId: currencyId,
            currencyName: catalog.getItem(currencyId)?.name ?? currencyId,
            unitCost,
            couponItemId: couponId,
            couponCost,
            canBuyWithCurrency: ts.stock >= 1 && getTotalItemCount(state, currencyId) >= unitCost,
            canBuyWithCoupon: Boolean(couponId && couponCost !== null && ts.stock >= 1 && getTotalItemCount(state, couponId) >= couponCost),
          };
        })
        .filter((t): t is TradeView => t !== null)
    : [];

  const lookupPlaceEcology = (placeId: string): EcologyBadgeView | undefined => {
    if (!remixActive || !catalog.remix) return undefined;
    const ecoId = state.regionEcologies?.[placeId];
    if (!ecoId) return undefined;
    const eco = catalog.remix.ecologies.find((e) => e.id === ecoId);
    if (!eco) return undefined;
    return {
      id: eco.id,
      name: eco.name,
      icon: eco.icon,
      resistDesc: eco.resistDesc,
      weaknessDesc: eco.weaknessDesc,
    };
  };

  const allPlaces: PlaceView[] = catalog.listPlaceIds().map((placeId) => {
    const def = catalog.getPlace(placeId)!;
    const unlocked = isPlaceUnlocked(state, def);
    const visited = state.places[placeId]?.visited ?? false;
    const ecology = lookupPlaceEcology(placeId);
    return {
      placeId,
      name: def.name,
      visited,
      unlocked,
      isNew: unlocked && !visited,
      timeNeed: computeTravelTime(state, def.timeNeed ?? catalog.balance.DEFAULT_TRAVEL_TIME ?? 1, catalog),
      resourceSummary: computePlaceResourceSummary(def, catalog),
      isDungeonEntry: def.entry === 'dungeon',
      ...(ecology ? { ecology } : {}),
    };
  });

  const unlockedPlaces = allPlaces.filter((p) => p.unlocked);

  const computeMaxCraftable = (req: Readonly<Record<string, number>>, allowed: boolean): number => {
    if (!allowed) return 0;
    const entries = Object.entries(req).filter(([, need]) => need > 0);
    if (entries.length === 0) return 99;
    let maxN = Number.POSITIVE_INFINITY;
    for (const [itemId, need] of entries) {
      const have = getTotalItemCount(state, itemId);
      maxN = Math.min(maxN, Math.floor(have / need));
    }
    return Number.isFinite(maxN) ? Math.max(0, maxN) : 0;
  };

  const buildStationList = (station: 'make' | 'alchemy' | 'magic'): StudioRecipeView[] =>
    catalog.listRecipeIds(station).map((id) => {
      const def = catalog.getRecipe(station, id);
      const itemDef = catalog.getItem(id);
      const req = def?.require ?? {};
      const scienceOk = !def?.science || Boolean(state.player.skills[def.science]);
      const eventOk = !def?.event || Boolean(state.events[def.event]?.experienced);
      const unlocked = scienceOk && eventOk;
      const matsOk = hasRequiredItems(state, req);
      const canExec = state.scene.current === 'home' && unlocked && matsOk;

      const disguise = getPotionDisguiseForItem(state, id, catalog);
      const unidentified = isItemUnidentified(state, id);
      const publicRecipeId = unidentified && disguise ? disguise.token : id;
      const canForgeAffix = remixActive && isForgeableEquipmentDef(itemDef);

      return {
        id: publicRecipeId,
        recipeKey: `${station}:${publicRecipeId}`,
        name: unidentified && disguise ? disguise.name : (itemDef?.name ?? id),
        desc: unidentified && disguise ? disguise.desc : (itemDef?.desc ?? ''),
        iconKey: unidentified && disguise ? pickDisguiseIconKey(disguise.id, catalog) : id,
        ...(unidentified ? { unidentified: true } : {}),
        ...(canForgeAffix ? { canForgeAffix: true } : {}),
        outputBadges:
          unidentified && disguise
            ? [{ label: '？未鉴定秘药', tone: 'neutral' }]
            : buildItemStatPills(itemDef, { includeValue: true }),
        yieldAmount: def?.amount ?? 1,
        maxCraftable: computeMaxCraftable(req, state.scene.current === 'home' && unlocked),
        station,
        requirements: mapReqList(state, req, catalog),
        timeCostHours: Math.max(0.1, Math.round((def?.timeNeed ?? catalog.balance.DEFAULT_CRAFT_TIME ?? 1) * passives.makeSpeedMul * 100) / 100),
        unlocked,
        canExecute: canExec,
        disabledReason: state.scene.current !== 'home' ? '需返回营地' : !scienceOk ? '需解锁前置科技' : !eventOk ? '需完成前置事件' : !matsOk ? '材料不足' : undefined,
        command: { type: 'CRAFT_ITEM', station, recipeId: publicRecipeId, count: 1 },
      };
    });

  const scienceList: StudioRecipeView[] = catalog.listScienceIds().map((id) => {
    const def = catalog.getScience(id);
    const itemDef = catalog.getItem(id);
    const req = def?.require ?? {};
    const completed = Boolean(state.player.skills[id]);
    const sciOk = !def?.science || Boolean(state.player.skills[def.science]);
    const bldOk = !def?.building || Boolean(state.buildings[def.building]?.owned);
    const unlocked = sciOk && bldOk;
    const matsOk = hasRequiredItems(state, req);
    const canExec = state.scene.current === 'home' && !completed && unlocked && matsOk;
    return {
      id,
      recipeKey: `science:${id}`,
      name: def?.name ?? itemDef?.name ?? id,
      desc: itemDef?.desc ?? '',
      outputBadges: [],
      yieldAmount: 1,
      maxCraftable: canExec ? 1 : 0,
      station: 'science',
      requirements: mapReqList(state, req, catalog),
      timeCostHours: def?.timeNeed ?? catalog.balance.DEFAULT_SCIENCE_TIME ?? 2,
      unlocked,
      completed,
      canExecute: canExec,
      disabledReason: completed ? '已研发' : state.scene.current !== 'home' ? '需返回营地' : !bldOk ? '需建造前置建筑' : !sciOk ? '需前置科技' : !matsOk ? '材料不足' : undefined,
      command: { type: 'RESEARCH_SCIENCE', scienceId: id },
    };
  });

  const effCookSpeedMul = remixActive
    ? Math.max(0.3, passives.cookSpeedMul * mutMods.cookTimeMul)
    : passives.cookSpeedMul;

  const cookList: StudioRecipeView[] = catalog.getCookRecipes().map((r, idx) => {
    const itemDef = catalog.getItem(r.name);
    const req: Record<string, number> = {};
    for (const ing of r.require) req[ing] = (req[ing] ?? 0) + 1;
    const matsOk = hasRequiredItems(state, req);
    const canExec = state.scene.current === 'home' && matsOk;
    return {
      id: r.name,
      recipeKey: `cook:${idx}:${r.name}`,
      recipeIndex: idx,
      name: itemDef?.name ?? r.name,
      desc: itemDef?.desc ?? '',
      outputBadges: buildItemStatPills(itemDef, { includeValue: true }),
      yieldAmount: 1,
      maxCraftable: computeMaxCraftable(req, state.scene.current === 'home'),
      station: 'cook',
      requirements: mapReqList(state, req, catalog),
      timeCostHours: Math.max(0.1, Math.round(catalog.balance.COOK_TIME_NEED * effCookSpeedMul * 100) / 100),
      unlocked: true,
      canExecute: canExec,
      disabledReason: state.scene.current !== 'home' ? '需返回营地' : matsOk ? undefined : '食材不足',
      command: { type: 'COOK_RECIPE', outputItemId: r.name, count: 1, recipeIndex: idx },
    };
  });

  const allEventIds = catalog.listEventIds();
  const completedEventCount = allEventIds.filter((eid) => Boolean(state.events[eid]?.experienced)).length;
  const currentPlaceDef = state.scene.current === 'place' && state.scene.placeId
    ? catalog.getPlace(state.scene.placeId)
    : undefined;
  const currentPlaceEventIds = currentPlaceDef?.event ? Object.keys(currentPlaceDef.event) : [];

  const events: WorldEventView[] = currentPlaceEventIds
    .map((eventId): WorldEventView | null => {
      const def = catalog.getEvent(eventId);
      if (!def) return null;
      const experienced = Boolean(state.events[eventId]?.experienced);
      const unlocked = !def.event || Boolean(state.events[def.event]?.experienced);
      if (!unlocked && !experienced) return null;
      const wantMap = def.want ?? {};
      return {
        eventId,
        name: def.name,
        desc: def.desc ?? '',
        want: mapReqList(state, wantMap, catalog),
        experienced,
        ...(def.handlerType ? { handlerType: def.handlerType } : {}),
        interactionType: (def.interactionType ?? (def.handlerType ?? (def.forever ? 'quest_repeatable' : 'quest'))) as EventInteractionType,
        forever: Boolean(def.forever || def.interactionType === 'quest_repeatable'),
        ...(def.giveDesc ? { giveDesc: def.giveDesc } : {}),
        d1: def.d_1 ?? [],
        d2: def.d_2 ?? [],
        ...(def.place ? { placeUnlockLabel: def.place } : {}),
        gifts: Object.entries({ ...(def.reward ?? {}), ...(def.get ?? {}), ...(def.giftItems ?? {}) }).map(([itemId, count]) => ({
          itemId,
          name: catalog.getItem(itemId)?.name ?? itemId,
          count,
        })),
        ...(def.mst ? { triggerMonsterId: def.mst } : {}),
        ...(def.npcPortraitId ? { npcPortraitId: def.npcPortraitId } : {}),
        unlocked,
        canResolve: unlocked && (Boolean(def.forever || def.interactionType === 'quest_repeatable') || !experienced) && Object.entries(wantMap).every(([id, need]) => getTotalItemCount(state, id) >= need),
      };
    })
    .filter((ev): ev is WorldEventView => ev !== null);

  const maxFloor = catalog.listDungeonFloors().length || 16;
  const inDungeon = state.scene.current === 'dungeon';
  const dungeonUnlocked = inDungeon || unlockedPlaces.some((p) => p.isDungeonEntry);

  const availableActions: ActionView[] = [];
  if (state.dead) {
    availableActions.push({ id: 'reincarnate', label: '转生开启下一周目', command: { type: 'REINCARNATE' }, enabled: true });
  } else if (state.battle.active) {
    const dist = state.battle.distance ?? state.battle.monsterRange ?? 0;
    const poisonInfo = (state.battle.monsterPoisonTurns ?? 0) > 0 ? ` · 中毒剩余 ${state.battle.monsterPoisonTurns} 回合` : '';
    availableActions.push(
      { id: 'combat-attack', label: '武器攻击', subLabel: `当前距离 ${dist}${poisonInfo}`, command: { type: 'COMBAT_ACTION', action: 'attack' }, enabled: true },
      { id: 'combat-flee', label: '逃跑 (1h)', subLabel: `怪物追击率 ${Math.round(Math.min(catalog.balance.FLEE_CHASE_CAP ?? 0.75, state.battle.chaseChance ?? 0) * 100)}%`, command: { type: 'COMBAT_ACTION', action: 'flee' }, enabled: true, timeCostHours: 1 }
    );
    // In-combat quick items: unidentified mystery potions (neutral verb, 0 effect leak), healing potions, throwables, and poisons
    for (const item of bagItems) {
      if (item.unidentified) {
        availableActions.push({
          id: `combat-item-${item.itemId}`,
          label: `试药 · ${item.name} (×${item.count})`,
          subLabel: item.desc,
          command: { type: 'COMBAT_ACTION', action: 'use_item', itemId: item.itemId },
          enabled: true,
        });
        continue;
      }
      const idef = catalog.getItem(item.itemId);
      const isPoison = idef?.type === 'poizon' && (idef.effect?.hp ?? 0) < 0;
      const isHeal = idef?.type === 'poizon' && (idef.effect?.hp ?? 0) > 0;
      const isThrowable = idef?.type === 'weapon' && idef.durable === 1;
      if (isPoison || isHeal || isThrowable) {
        availableActions.push({
          id: `combat-item-${item.itemId}`,
          label: `${isPoison ? '投毒' : isThrowable ? '投掷' : '使用'} · ${item.name} (×${item.count})`,
          subLabel: idef?.desc ?? '',
          command: { type: 'COMBAT_ACTION', action: 'use_item', itemId: item.itemId },
          enabled: true,
        });
      }
    }
  } else if (inDungeon) {
    availableActions.push(
      { id: 'dng-room', label: `探索第 ${state.dungeon.stairCount} 层下一房间`, command: { type: 'DUNGEON_STEP', action: 'next_room' }, enabled: true, timeCostHours: 0.5 },
      { id: 'dng-stair', label: `下潜至第 ${state.dungeon.stairCount + 1} 层`, command: { type: 'DUNGEON_STEP', action: 'next_stair' }, enabled: state.dungeon.stairCount < maxFloor, timeCostHours: 1 },
      ...(state.dungeon.stairCount >= maxFloor
        ? [{ id: 'dng-boss', label: `挑战深渊魔王 (难度 Lv.${state.maouLevel + 1})`, command: { type: 'DUNGEON_STEP' as const, action: 'boss' as const }, enabled: true }]
        : []),
      { id: 'dng-leave', label: '撤离地牢返回营地 (1h)', command: { type: 'DUNGEON_STEP', action: 'leave' }, enabled: true, timeCostHours: 1 }
    );
  } else if (state.scene.current === 'place' && state.scene.placeId && currentPlaceDef) {
    const activePlaceId = state.scene.placeId;
    availableActions.push({
      id: 'return-home',
      label: '返回营地',
      subLabel: `当前位于 ${currentPlaceDef.name}`,
      command: { type: 'RETURN_HOME' },
      enabled: true,
    });

    if (currentPlaceDef.resource) {
      for (const [resourceId, res] of Object.entries(currentPlaceDef.resource)) {
        if (res.event && !state.events[res.event]?.experienced) continue;
        const remain = state.places[activePlaceId]?.remainingResources[resourceId] ?? 0;
        const psNeed = Math.round((res.require?.ps ?? 0) * passives.collectCostMul * 100) / 100;
        const timeCost = Math.max(0.1, Math.round(res.timeNeed * passives.collectCostMul * 100) / 100);
        const enabled = remain > 0 && state.player.vitals.ps >= psNeed;
        availableActions.push({
          id: `collect-${activePlaceId}-${resourceId}`,
          label: `${currentPlaceDef.name} · ${res.name} (${timeCost}h)`,
          subLabel: `剩余 ${remain}（野外采集可能遭遇怪物）`,
          command: { type: 'COLLECT_RESOURCE', placeId: activePlaceId, resourceId, times: 1 },
          enabled,
          disabledReason: remain <= 0 ? '已采空（次日再生）' : state.player.vitals.ps < psNeed ? '体力不足' : undefined,
          timeCostHours: timeCost,
        });
      }
    }
    if (currentPlaceDef.entry === 'dungeon') {
      availableActions.push({
        id: 'dng-enter',
        label: `进入古老地牢 (最深 ${state.dungeon.deepest}/${maxFloor} 层)`,
        command: { type: 'DUNGEON_STEP', action: 'enter' },
        enabled: true,
      });
    }
  } else {
    availableActions.push({
      id: 'sleep-6',
      label: '营地休息 (6h)',
      subLabel: t('ui.sleepDesc'),
      command: { type: 'SLEEP', hours: 6 },
      enabled: true,
      timeCostHours: 6,
    });
    for (const p of unlockedPlaces) {
      availableActions.push({
        id: `travel-${p.placeId}`,
        label: `出门前往 · ${p.name} (${p.timeNeed}h)`,
        subLabel: p.resourceSummary,
        badge: p.isNew ? 'new' : undefined,
        command: { type: 'TRAVEL_TO', placeId: p.placeId },
        enabled: true,
        timeCostHours: p.timeNeed,
      });
    }
  }

  const placeName = inDungeon
    ? `古老地牢 · 第 ${state.dungeon.stairCount} 层 (${state.dungeon.roomCount} 室)`
    : state.scene.placeId
      ? (catalog.getPlace(state.scene.placeId)?.name ?? state.scene.placeId)
      : '营地';

  const atAcademy = Boolean(
    catalog.initialLoadout.academyPlaceId &&
    state.scene.current === 'place' &&
    state.scene.placeId === catalog.initialLoadout.academyPlaceId
  );
  const skillCurrencyId = catalog.initialLoadout.skillCurrencyItemId ?? '';
  const skillCurrencyName = catalog.getItem(skillCurrencyId)?.name ?? skillCurrencyId;
  const skillCurrencyHave = skillCurrencyId ? getTotalItemCount(state, skillCurrencyId) : 0;
  const skills: SkillView[] = (catalog.listSkillIds?.() ?? []).map((skillId) => {
    const def = catalog.getSkill!(skillId)!;
    const level = state.player.skills[skillId] ?? 0;
    const maxed = Boolean(def.one && level >= 1);
    const costCount = (def.cost ?? 2) + level * (def.costInc ?? 2);
    return {
      skillId,
      name: def.name,
      desc: def.desc ?? '',
      level,
      isTalent: Boolean(def.isTalent),
      maxed,
      costItemName: skillCurrencyName,
      costCount,
      costHave: skillCurrencyHave,
      canLearn: !maxed && (!skillCurrencyId || skillCurrencyHave >= costCount),
    };
  });

  const factionChoice = state.faction?.choice ?? null;
  const factionDefs = catalog.initialLoadout.factions ?? [];
  const factionOptions = factionDefs.map((f) => ({
    id: f.id,
    name: f.name,
    placeId: f.placeId,
    skillName: f.skillName,
    desc: f.desc,
    locked: Boolean(factionChoice && factionChoice !== f.id),
    chosen: factionChoice === f.id,
  }));
  const factionChoiceName = factionDefs.find((f) => f.id === factionChoice)?.name ?? null;

  const pinnedSet = new Set(state.player.quickWeapons ?? []);
  const ownedWeaponIds = new Set<string>();
  if (state.player.equip.weapon) ownedWeaponIds.add(state.player.equip.weapon);
  for (const [id, c] of Object.entries(state.containers.bag?.items ?? {})) {
    if (c > 0 && catalog.getItem(id)?.type === 'weapon') ownedWeaponIds.add(id);
  }
  for (const wid of pinnedSet) {
    if (getTotalItemCount(state, wid) > 0 || state.player.equip.weapon === wid) ownedWeaponIds.add(wid);
  }
  const quickWeapons = [...ownedWeaponIds]
    .map((itemId) => {
      const def = catalog.getItem(itemId);
      if (!def || def.type !== 'weapon') return null;
      const bulletName = def.bullet ? (catalog.getItem(def.bullet)?.name ?? def.bullet) : null;
      const hasAmmo = !def.bullet || getTotalItemCount(state, def.bullet) > 0;
      return {
        itemId,
        name: def.name,
        weaponType: def.weaponType ?? 'melee',
        damage: def.damage ?? (catalog.initialLoadout.unarmedWeaponId ? catalog.getItem(catalog.initialLoadout.unarmedWeaponId)?.damage : undefined) ?? catalog.balance.DEFAULT_UNARMED_DAMAGE ?? 4,
        range: (def.range ?? (catalog.initialLoadout.unarmedWeaponId ? catalog.getItem(catalog.initialLoadout.unarmedWeaponId)?.range : undefined) ?? catalog.balance.DEFAULT_UNARMED_RANGE ?? 0) + (state.player.skills.agile ?? 0),
        bulletName,
        hasAmmo,
        pinned: pinnedSet.has(itemId),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));

  const thiefCfg = catalog.initialLoadout.thiefConfig;
  const atTheftPlace = Boolean(thiefCfg && state.scene.current === 'place' && state.scene.placeId === thiefCfg.placeId);
  const thiefUnlocked = Boolean(thiefCfg && getTotalItemCount(state, thiefCfg.requiredItemId) > 0);
  const thiefCd = state.player.cooldowns.thief ?? 0;
  const thiefChance = thiefCfg
    ? Math.min(0.95, Math.max(0.15, thiefCfg.baseSuccessChance + ((state.player.skills.agile ?? 0) + (state.player.skills.lucky ?? 0)) * 0.04))
    : 0;
  const thief = {
    atTheftPlace,
    unlocked: thiefUnlocked,
    requiredItemName: thiefCfg ? (catalog.getItem(thiefCfg.requiredItemId)?.name ?? thiefCfg.requiredItemId) : '',
    successChancePct: Math.round(thiefChance * 100),
    cooldownHours: thiefCd,
    canAttempt: atTheftPlace && thiefUnlocked && thiefCd <= 0,
  };

  const secSciId = catalog.initialLoadout.securityBoxScienceId;
  const secLevel = secSciId ? (state.player.skills[secSciId] ?? 0) : 0;
  const securityBox = {
    protectedItems: state.protectedItems ?? [],
    capacity: 2 + secLevel * 2,
  };

  const timeOfDayLabel = describeTimeOfDay(state.time.hour);
  const activePlaceDef = state.scene.current === 'place' && state.scene.placeId ? catalog.getPlace(state.scene.placeId) : undefined;
  const returnHomeHours = activePlaceDef ? computeTravelTime(state, activePlaceDef.timeNeed ?? catalog.balance.DEFAULT_TRAVEL_TIME ?? 1, catalog) : 0;

  const groundLoot = Object.entries(state.groundLoot ?? {})
    .filter(([, count]) => count > 0)
    .map(([itemId, count]) => {
      const { baseItemId } = parseForgedItemId(itemId);
      const disguise = getPotionDisguiseForItem(state, baseItemId, catalog);
      const unidentified = isItemUnidentified(state, baseItemId);
      if (unidentified && disguise) {
        return {
          itemId: disguise.token,
          iconKey: pickDisguiseIconKey(disguise.id, catalog),
          unidentified: true,
          name: disguise.name,
          count,
          desc: disguise.desc,
        };
      }
      const def = catalog.getItem(itemId);
      return {
        itemId,
        iconKey: baseItemId,
        name: def?.name ?? itemId,
        count,
        desc: def?.desc ?? '',
      };
    });

  const placeResources =
    state.scene.current === 'place' && state.scene.placeId && activePlaceDef?.resource
      ? Object.entries(activePlaceDef.resource)
          .filter(([, rdef]) => !rdef.event || Boolean(state.events[rdef.event]?.experienced))
          .map(([resourceId, rdef]) => {
            const cap = rdef.initAmount ?? 15;
            const remaining = state.places[state.scene.placeId!]?.remainingResources[resourceId] ?? cap;
            const timeNeed = Math.max(0.1, Math.round(rdef.timeNeed * passives.collectCostMul * 100) / 100);
            const psCost = Math.round((rdef.require?.ps ?? 0) * passives.collectCostMul * 100) / 100;
            const regen =
              remaining >= cap
                ? { level: 'stopped' as const, label: '停止', color: '#64748B' }
                : describeRegenSpeed(rdef.circle ?? 0, state.season);
            const yields = Object.entries(rdef.things).map(([itemId, count]) => ({
              itemId,
              name: catalog.getItem(itemId)?.name ?? itemId,
              count,
            }));
            const toolRequirements: Array<{ readonly label: string; readonly satisfied: boolean }> = [];
            if (psCost > 0) {
              toolRequirements.push({ label: `体力 ${psCost}`, satisfied: state.player.vitals.ps >= psCost });
            }
            for (const [reqKey, reqVal] of Object.entries(rdef.require ?? {})) {
              if (reqKey === 'ps') continue;
              const reqName = catalog.getItem(reqKey)?.name ?? reqKey;
              const have = getTotalItemCount(state, reqKey);
              toolRequirements.push({ label: `${reqName} ${reqVal}`, satisfied: have >= reqVal });
            }
            return {
              resourceId,
              name: rdef.name,
              actionLabel: rdef.action ?? '采集',
              remaining,
              cap,
              timeNeed,
              psCost,
              yields,
              toolRequirements,
              regen,
              canCollect: remaining >= 1 && state.player.vitals.ps >= psCost && toolRequirements.every((req) => req.satisfied),
              canExecute: remaining >= 1 && state.player.vitals.ps >= psCost && toolRequirements.every((req) => req.satisfied),
              disabledReason:
                remaining < 1
                  ? '该资源点已枯竭'
                  : !toolRequirements.every((req) => req.satisfied)
                    ? `缺少条件：${toolRequirements.filter((req) => !req.satisfied).map((req) => req.label).join('、')}`
                    : undefined,
            };
          })
      : [];

  const scavengePool = Object.entries(activePlaceDef?.things ?? {}).filter(([, w]) => w > 0);
  let matWeight = 0;
  let foodWeight = 0;
  for (const [id, w] of scavengePool) {
    const it = catalog.getItem(id);
    if (it?.type === 'food' || it?.type === 'cooked') foodWeight += w;
    else matWeight += w;
  }
  const weightTag = (w: number) => (w >= 45 ? '大量' : w >= 20 ? '较多' : w > 0 ? '较少' : '');
  const scavengeTags = [
    matWeight > 0 ? `材料 ${weightTag(matWeight)}` : '',
    foodWeight > 0 ? `食材 ${weightTag(foodWeight)}` : '',
  ].filter(Boolean);
  const scavengePsCost = Math.max(2, Math.round(10 * passives.collectCostMul));
  const scavengeHours = Math.max(0.5, Math.round(1.5 * passives.collectCostMul * 100) / 100);

  const huntMonsters = Object.keys(activePlaceDef?.mst ?? {})
    .map((id) => catalog.getMonster(id)?.name)
    .filter((n): n is string => Boolean(n));

  const trampEvId = catalog.initialLoadout.trampEventId;
  const trampUnlockedTown = Boolean(
    (trampEvId && state.events[trampEvId]?.experienced) ||
    (state.townProgress?.trampFoodValue ?? 0) >= 50
  );
  const trampFoodValue = trampUnlockedTown ? Math.max(50, state.townProgress?.trampFoodValue ?? 0) : (state.townProgress?.trampFoodValue ?? 0);
  const hasTramp = Boolean(
    !trampUnlockedTown &&
    state.scene.current === 'place' &&
    trampEvId &&
    activePlaceDef?.event &&
    Object.prototype.hasOwnProperty.call(activePlaceDef.event, trampEvId)
  );
  const activeRegionEcoDef = getActiveRegionEcology(state, catalog);
  const activeEcologyView: EcologyBadgeView | null = activeRegionEcoDef
    ? {
        id: activeRegionEcoDef.id,
        name: activeRegionEcoDef.name,
        icon: activeRegionEcoDef.icon,
        resistDesc: activeRegionEcoDef.resistDesc,
        weaknessDesc: activeRegionEcoDef.weaknessDesc,
      }
    : null;

  const placeExploration = {
    canScavenge: state.scene.current === 'place' && scavengePool.length > 0 && state.player.vitals.ps >= scavengePsCost,
    scavengeSummary: scavengeTags.join(' · ') || '可搜刮零散物资',
    scavengePsCost,
    scavengeHours,
    canHunt: state.scene.current === 'place' && huntMonsters.length > 0 && state.player.vitals.ps >= 8,
    huntSummary: huntMonsters.length > 0 ? huntMonsters.join(' / ') : '暂无野兽出没',
    huntPsCost: 8,
    ...(state.scene.current === 'place' && activeEcologyView ? { ecology: activeEcologyView } : {}),
    hasTramp,
    tramp: {
      eventId: catalog.initialLoadout.trampEventId ?? null,
      npcPortraitId: catalog.initialLoadout.trampEventId ?? null,
      foodValue: trampFoodValue,
      targetValue: 50,
      unlockedTown: trampUnlockedTown,
      dialog: describeTrampDialog(trampFoodValue),
    },
  };

  const sleep1h = previewSleepRecovery(state, 1, catalog);
  const sleepSummary = {
    tierLevel: sleep1h.tierLevel,
    tierLabel: sleep1h.tierLevel === 0 ? t('ui.sleepFloor') : sleep1h.tierLabel,
    sleepBonus: sleep1h.sleepBonus,
    perHourPs: sleep1h.ps,
    perHourHp: sleep1h.hp,
    perHourSan: sleep1h.san,
    isWinter: sleep1h.isWinter,
    hasHeatedBed: sleep1h.hasHeatedBed,
    fuelItemName: catalog.getItem(sleep1h.fuelItemId ?? '')?.name ?? '木头',
    fuelHave: sleep1h.fuelHave,
    canSleep: sleep1h.canSleep,
    ...(sleep1h.disabledReason ? { disabledReason: sleep1h.disabledReason } : {}),
  };

  const canReincarnate = Boolean(
    state.dead ||
    state.maouLevel > 0 ||
    state.dungeon.deepest >= maxFloor
  );

  const remixView: RemixViewModel | null = (() => {
    if (!remixActive || !catalog.remix) return null;
    const protectionDays = getRemixProtectionDays(catalog);
    const gracePeriod = isRemixGracePeriod(state, catalog);
    const penaltyActive = isRemixMutatorPenaltyActive(state, catalog);
    const mutators: RemixMutatorView[] = getActiveMutatorDefs(state, catalog).map((m) => ({
      id: m.id,
      name: m.name,
      icon: m.icon,
      mutexGroup: m.mutexGroup,
      positiveLabel: m.positiveLabel,
      negativeLabel: m.negativeLabel,
      summary: m.summary,
      penaltyActive,
    }));

    const potionKeys = Object.keys(state.potionDisguises ?? {});
    const identifiedCount = potionKeys.filter((pid) => Boolean(state.identifiedItems?.[pid])).length;

    const assayCfg = catalog.remix.assay;
    const reqBldId = assayCfg.requiredBuildingId;
    const assayBuildingOwned = !reqBldId || Boolean(state.buildings[reqBldId]?.owned);
    const assayBuildingName = reqBldId ? (catalog.getBuilding(reqBldId)?.name ?? reqBldId) : '';
    const assayReqs = mapReqList(state, assayCfg.cost, catalog);
    const assayMatsOk = hasRequiredItems(state, assayCfg.cost);
    const atHome = state.scene.current === 'home';

    const candidates: RemixAssayCandidateView[] = [];
    for (const realId of potionKeys) {
      if (state.identifiedItems?.[realId]) continue;
      const count = getTotalItemCount(state, realId);
      if (count <= 0) continue;
      const disguise = getPotionDisguiseForItem(state, realId, catalog);
      if (!disguise) continue;
      const canAssay = atHome && assayBuildingOwned && assayMatsOk;
      const disabledReason = !atHome
        ? '需返回营地'
        : !assayBuildingOwned
          ? `需先建造 ${assayBuildingName}`
          : !assayMatsOk
            ? '化验试剂材料不足'
            : undefined;
      candidates.push({
        publicId: disguise.token,
        iconKey: pickDisguiseIconKey(disguise.id, catalog),
        disguiseName: disguise.name,
        desc: disguise.desc,
        count,
        canAssay,
        ...(disabledReason ? { disabledReason } : {}),
      });
    }

    const catalysts: RemixCatalystOptionView[] = [];
    for (const affix of catalog.remix.affixes) {
      for (const cid of affix.catalystItemIds) {
        // Never expose an unidentified potion in the catalyst list (prevents cheating its real identity!)
        if (isItemUnidentified(state, cid)) continue;
        const cdef = catalog.getItem(cid);
        if (!cdef) continue;
        const haveCount = getTotalItemCount(state, cid);
        catalysts.push({
          catalystItemId: cid,
          catalystName: cdef.name,
          haveCount,
          affixId: affix.id,
          affixName: affix.name,
          badge: affix.badge,
          positiveDesc: affix.positiveDesc,
          negativeDesc: affix.negativeDesc,
        });
      }
    }
    catalysts.sort((a, b) => Number(b.haveCount > 0) - Number(a.haveCount > 0));

    const equippedAffixes: Array<{
      readonly slot: EquipSlot;
      readonly itemName: string;
      readonly affixId: string;
      readonly affixName: string;
      readonly badge: string;
      readonly positiveDesc: string;
      readonly negativeDesc: string;
    }> = [];
    for (const [slotKey, eqId] of Object.entries(state.player.equip)) {
      if (!eqId) continue;
      const { affixId } = parseForgedItemId(eqId);
      const affix = getAffixDef(affixId, catalog);
      const eqDef = catalog.getItem(eqId);
      if (!affix || !eqDef) continue;
      equippedAffixes.push({
        slot: slotKey as EquipSlot,
        itemName: eqDef.name,
        affixId: affix.id,
        affixName: affix.name,
        badge: affix.badge,
        positiveDesc: affix.positiveDesc,
        negativeDesc: affix.negativeDesc,
      });
    }

    return {
      gracePeriod,
      protectionDays,
      activationDay: protectionDays + 1,
      daysUntilActivation: Math.max(0, protectionDays + 1 - state.time.day),
      mutators,
      identifiedCount,
      totalPotions: potionKeys.length,
      assay: {
        buildingOwned: assayBuildingOwned,
        requiredBuildingName: assayBuildingName,
        timeHours: assayCfg.timeHours,
        requirements: assayReqs,
        materialsSatisfied: assayMatsOk,
        candidates,
      },
      forging: {
        catalysts,
        ownedUnidentifiedPotionCount: candidates.reduce((s, c) => s + c.count, 0),
      },
      activeEcology: activeEcologyView,
      equippedAffixes,
    };
  })();

  return {
    worldMode,
    remix: remixView,
    dead: state.dead,
    deathCause: state.deathCause,
    generation: state.generation,
    clock: { day: state.time.day, hour: state.time.hour, season: state.season, isNight: night, envTemp, bodyTemp, tempStatus, weather, timeOfDayLabel },
    player: {
      vitals: { ...state.player.vitals, hp: Math.round(state.player.vitals.hp) },
      maxVital: getMaxState(state, 'hp', catalog),
      maxVitals: {
        hp: getMaxState(state, 'hp', catalog),
        full: getMaxState(state, 'full', catalog),
        moist: getMaxState(state, 'moist', catalog),
        ps: getMaxState(state, 'ps', catalog),
        san: getMaxState(state, 'san', catalog),
      },
      equip: state.player.equip,
      durable: state.player.durable,
    },
    scene: { current: state.scene.current, placeId: state.scene.placeId, placeName, returnHomeHours },
    camp,
    upgrades,
    facilities,
    trades,
    townProgress: {
      atTradePlace,
      trampFoodCount: state.townProgress?.trampFoodCount ?? 0,
      townEventLevel: state.townProgress?.townEventLevel ?? 0,
    },
    bag: { used, capacity: passives.bagCapacity, items: bagItems },
    bigBox: { owned: bigBoxOwned, accessible: state.scene.current === 'home' && bigBoxOwned, used: bigBoxUsed, capacity: passives.bigBoxCapacity, items: bigBoxItems },
    passives,
    robber: { cooldownDays: state.robber.cooldownDays },
    places: allPlaces,
    dungeon: {
      active: inDungeon,
      unlocked: dungeonUnlocked,
      stairCount: state.dungeon.stairCount,
      roomCount: state.dungeon.roomCount,
      deepest: state.dungeon.deepest,
      maxFloor,
    },
    studio: {
      make: buildStationList('make'),
      alchemy: buildStationList('alchemy'),
      magic: buildStationList('magic'),
      science: scienceList,
      cook: cookList,
    },
    events,
    eventStats: {
      completed: completedEventCount,
      total: allEventIds.length,
    },
    availableActions,
    skills,
    atAcademy,
    reincarnation: {
      canReincarnate,
      maouLevel: state.maouLevel,
      keepLimit: catalog.initialLoadout.reincarnationKeepLimit ?? 3,
      history: state.reincarnationHistory ?? [],
    },
    faction: { choice: factionChoice, choiceName: factionChoiceName, options: factionOptions },
    quickWeapons,
    thief,
    groundLoot,
    placeExploration,
    placeResources,
    sleepSummary,
    securityBox,
    combatPreview: state.battle.active ? getCombatActionPreview(state, catalog) : null,
    battle: state.battle.active ? state.battle : null,
    nameLookup: (() => {
      const map: Record<string, string> = {};
      for (const id of catalog.listItemIds()) {
        const d = catalog.getItem(id);
        if (d?.name) map[id] = d.name;
      }
      // Mask unidentified potion display names in logs so crafting/looting never leaks real potion identity!
      if (remixActive && catalog.remix && state.potionDisguises) {
        for (const [realId, disId] of Object.entries(state.potionDisguises)) {
          const disDef = catalog.remix.potionDisguises.find((d) => d.id === disId);
          if (!disDef) continue;
          map[disDef.token] = state.identifiedItems?.[realId]
            ? (catalog.getItem(realId)?.name ?? disDef.name)
            : disDef.name;
          if (!state.identifiedItems?.[realId]) {
            map[realId] = disDef.name;
          }
        }
      }
      // Resolve forged composite item IDs (baseId#affixId) currently owned or equipped
      const dynamicIds = new Set<string>([
        ...Object.keys(bagBox.items),
        ...Object.keys(bigBoxRaw.items),
        ...Object.keys(state.groundLoot ?? {}),
        ...Object.values(state.player.equip).filter((x): x is string => Boolean(x)),
      ]);
      for (const dynId of dynamicIds) {
        if (!dynId.includes('#')) continue;
        const d = catalog.getItem(dynId);
        if (d?.name) map[dynId] = d.name;
      }
      for (const id of catalog.listBuildingIds()) {
        const d = catalog.getBuilding(id);
        if (d?.name) map[id] = d.name;
      }
      for (const id of catalog.listPlaceIds()) {
        const d = catalog.getPlace(id);
        if (d?.name) map[id] = d.name;
      }
      for (const id of catalog.listScienceIds()) {
        const d = catalog.getScience(id);
        if (d?.name) map[id] = d.name;
      }
      for (const id of catalog.listSkillIds?.() ?? []) {
        const d = catalog.getSkill?.(id);
        if (d?.name) map[id] = d.name;
      }
      for (const id of catalog.listTrapIds?.() ?? []) {
        const d = catalog.getTrap?.(id);
        if (d) map[id] = formatTrapDisplayName(id, d);
      }
      for (const id of catalog.listCropIds?.() ?? []) {
        const d = catalog.getCrop?.(id);
        if (d) map[id] = catalog.getItem(d.itemGet)?.name ?? d.desc?.replace(/^\[|\]$/g, '') ?? id;
      }
      for (const id of catalog.listAlcoRecipeIds?.() ?? []) {
        const d = catalog.getAlcoRecipe?.(id);
        if (d) map[id] = formatAlcoDisplayName(id, d);
      }
      for (const id of catalog.listMonsterIds()) {
        const d = catalog.getMonster(id);
        if (d?.name) map[id] = d.name;
      }
      return map;
    })(),
    market: (() => {
      const tradeEvId = catalog.initialLoadout.tradeEventId;
      const unlocked = !tradeEvId || Boolean(state.events[tradeEvId]?.experienced);
      const visiting = unlocked ? ensureActiveMarketQueue(state, catalog) : [];
      const list = visiting
        .map((entry) => {
          const def = catalog.getTrade?.(entry.tradeId);
          if (!def) return null;
          const maxStock = computeTradeMaxStock(def.max, state, catalog);
          const ts = state.trades?.[entry.tradeId];
          const stock = ts ? Math.min(maxStock, ts.stock) : maxStock;
          const giveDef = catalog.getItem(def.give);
          return {
            tradeId: entry.tradeId,
            merchantName: def.name,
            giveItemId: def.give,
            giveItemName: giveDef?.name ?? def.give,
            giveItemDesc: giveDef?.desc ?? '',
            giveItemValue: giveDef?.value ?? 10,
            stock,
            maxStock,
            refreshRemainingHours: Math.ceil(entry.remainingHours),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      return {
        unlocked,
        anchorPlaceId: catalog.initialLoadout.tradePlaceId ?? null,
        tradeMul: catalog.balance.TRADE_MUL ?? 0.75,
        trades: list,
      };
    })(),
    character: (() => {
      const slotDefs: ReadonlyArray<{ readonly slot: EquipSlot; readonly label: string }> = [
        { slot: 'weapon', label: '武器' },
        { slot: 'head', label: '头部' },
        { slot: 'body', label: '身体' },
        { slot: 'hand', label: '护手' },
        { slot: 'foot', label: '脚部' },
        { slot: 'neck', label: '饰品' },
      ];
      const allItemById = new Map<string, BagItemView>();
      for (const it of bagItems) allItemById.set(it.itemId, it);
      for (const it of bigBoxItems) if (!allItemById.has(it.itemId)) allItemById.set(it.itemId, it);

      const slots = slotDefs.map(({ slot, label }) => {
        const eqId = state.player.equip[slot] ?? null;
        if (!eqId) return { slot, slotLabel: label, item: null };
        const existing = allItemById.get(eqId);
        if (existing) return { slot, slotLabel: label, item: existing };
        const projected = projectContainerItems({ [eqId]: 1 }, state, equippedIds, catalog)[0] ?? null;
        return { slot, slotLabel: label, item: projected };
      });

      let armorDmgMul = 1;
      let meleeEq = 0;
      let shootEq = 0;
      let magicEq = 0;
      let tempBuff = 0;
      let runBonus = 0;
      for (const { slot } of slotDefs) {
        const eqId = state.player.equip[slot];
        if (!eqId) continue;
        const eqDef = catalog.getItem(eqId);
        if (!eqDef) continue;
        const rawDmgMul = eqDef.dmgMul;
        if (typeof rawDmgMul === 'number' && rawDmgMul > 0 && rawDmgMul < 1) {
          armorDmgMul *= rawDmgMul;
        }
        if (typeof eqDef.meleeMul === 'number') meleeEq += eqDef.meleeMul;
        if (typeof eqDef.shootMul === 'number') shootEq += eqDef.shootMul;
        if (typeof eqDef.magicMul === 'number') magicEq += eqDef.magicMul;
        if (typeof eqDef.tempBuff === 'number') tempBuff += eqDef.tempBuff;
        const rawRun = (eqDef as { readonly run?: number }).run;
        if (typeof rawRun === 'number') runBonus += rawRun;
      }
      const defSkillLvl = state.player.skills.def ?? 0;
      const totalDmgMul = remixActive
        ? computePlayerDamageTakenMul(state, catalog)
        : armorDmgMul * Math.pow(0.9, defSkillLvl);
      const damageReductionPct = remixActive
        ? Math.max(0, Math.min(85, Math.round((1 - totalDmgMul) * 100)))
        : Math.max(0, Math.min(95, Math.round((1 - totalDmgMul) * 100)));
      const fighterBonus = (state.player.skills.fighter ?? 0) * 100;
      const meleeBonusPct = Math.round(((state.player.skills.melee ?? 0) * 15) + fighterBonus + meleeEq * 100);
      const shootBonusPct = Math.round(((state.player.skills.shoot ?? 0) * 15) + fighterBonus + shootEq * 100);
      const magicBonusPct = Math.round(((state.player.skills.magic ?? 0) * 15) + fighterBonus + magicEq * 100);

      const activeTechs: Array<{ readonly id: string; readonly name: string; readonly desc: string }> = [];
      for (const sciId of catalog.listScienceIds()) {
        if (state.player.skills[sciId]) {
          const sDef = catalog.getScience(sciId);
          if (sDef) activeTechs.push({ id: sciId, name: sDef.name ?? catalog.getItem(sciId)?.name ?? sciId, desc: catalog.getItem(sciId)?.desc ?? '' });
        }
      }
      if (passives.lockBonusDays > 0) {
        activeTechs.push({ id: '__lock__', name: `营地锁具 (+${passives.lockBonusDays}天防盗)`, desc: `延长强盗来袭间隔 ${passives.lockBonusDays} 天` });
      }
      if (passives.securityBoxLevel > 0) {
        activeTechs.push({ id: '__secbox__', name: `保险箱 Lv.${passives.securityBoxLevel}`, desc: `遭遇偷盗时降低物资损失约 ${Math.min(90, passives.securityBoxLevel * 25)}%` });
      }

      return {
        slots,
        stats: {
          damageReductionPct,
          meleeBonusPct,
          shootBonusPct,
          magicBonusPct,
          rangeBonus: computeRangeBonus(state, catalog),
          tempBuff: Math.round(tempBuff * 10) / 10,
          travelSpeedBonusPct: Math.round((1 - passives.travelSpeedMul) * 100),
          collectSpeedBonusPct: Math.round((1 - passives.collectCostMul) * 100),
          makeSpeedBonusPct: Math.round((1 - passives.makeSpeedMul) * 100),
          cookSpeedBonusPct: Math.round((1 - passives.cookSpeedMul) * 100),
          runBonusPct: Math.round(runBonus * 100),
          generation: state.generation ?? 0,
        },
        activeTechs,
      };
    })(),
  };
}
