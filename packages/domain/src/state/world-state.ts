import { rollInitialRemixWorldFields } from '../rules/remix.js';

export const WORLD_SCHEMA_VERSION = 1;

export type WorldMode = 'classic' | 'remix';
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type WeatherType = 'clear' | 'wind' | 'rain' | 'cold_snap' | 'heatwave';

export type RemixItemTag =
  | 'cooked_food'
  | 'soup_drink'
  | 'warm_drink'
  | 'wood_material'
  | 'herb_material'
  | 'ore_material'
  | 'metal_trade'
  | 'fire_element'
  | 'venom_element';

export interface CatalogRemixMutatorEffects {
  readonly alcoSpeedMul?: number;
  readonly cookTimeMul?: number;
  readonly cookedFullBonusMul?: number;
  readonly warmthRecoveryMul?: number;
  readonly woodGatherMul?: number;
  readonly metalTradeValueMul?: number;
  readonly combatLootMul?: number;
  readonly drinkMoistBonusMul?: number;
  readonly scavengeAndHerbMul?: number;
  readonly alcoSpeedPenaltyMul?: number;
  readonly dailyCookedSpoilRate?: number;
  readonly envTempPenaltyDelta?: number;
  readonly oreGatherPenaltyMul?: number;
  readonly nightMonsterDmgPenaltyMul?: number;
  readonly wildEncounterPenaltyBonus?: number;
  readonly robberIntervalPenaltyDelta?: number;
  readonly wellRegenPenaltyMul?: number;
  readonly wildernessSanPenaltyPerHour?: number;
}

export interface CatalogRemixMutatorDef {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly mutexGroup: string;
  readonly positiveLabel: string;
  readonly negativeLabel: string;
  readonly summary: string;
  readonly effects: CatalogRemixMutatorEffects;
}

export interface CatalogPotionDisguiseDef {
  readonly id: string;
  readonly token: string;
  readonly name: string;
  readonly desc: string;
}

export interface CatalogEquipmentAffixDef {
  readonly id: string;
  readonly name: string;
  readonly badge: string;
  readonly catalystItemIds: readonly string[];
  readonly positiveDesc: string;
  readonly negativeDesc: string;
  readonly durableMul?: number;
  readonly tempBuff?: number;
  readonly rangeBonus?: number;
  readonly extraMoistDrainPerHour?: number;
  readonly weaponDamageMul?: number;
  readonly ignoresCarapace?: boolean;
  readonly onHitPoisonTurns?: number;
  readonly onHitPoisonRatio?: number;
  readonly actionTimeMul?: number;
  readonly staminaAndTravelMul?: number;
  readonly armorReductionPenaltyPct?: number;
  readonly victoryHealMaxHpRatio?: number;
  readonly sleepSanMul?: number;
}

export interface CatalogMonsterEcologyDef {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly resistDesc: string;
  readonly weaknessDesc: string;
  readonly weaknessDamageMul: number;
  readonly weakToAffixIds?: readonly string[];
  readonly weakToItemTag?: RemixItemTag;
  readonly weakToWeaponType?: 'melee' | 'shoot' | 'magic';
  readonly weakToRangeAdvantage?: boolean;
  readonly rangedResistMul?: number;
  readonly closeDodgeResistMul?: number;
  readonly onHitChillTempDelta?: number;
  readonly lowHpEnrageThreshold?: number;
  readonly lowHpEnrageDmgMul?: number;
  readonly distanceStartDelta?: number;
}

export interface CatalogRemixAssayConfig {
  readonly requiredBuildingId?: string;
  readonly cost: Readonly<Record<string, number>>;
  readonly timeHours: number;
}

export interface CatalogRemixConfig {
  readonly protectionDays: number;
  readonly mutatorPickCount: number;
  readonly mutators: readonly CatalogRemixMutatorDef[];
  readonly potionItemIds: readonly string[];
  readonly potionDisguises: readonly CatalogPotionDisguiseDef[];
  readonly assay: CatalogRemixAssayConfig;
  readonly affixes: readonly CatalogEquipmentAffixDef[];
  readonly ecologies: readonly CatalogMonsterEcologyDef[];
  readonly itemTags: Readonly<Record<string, readonly RemixItemTag[]>>;
  readonly remixBaseTradeValues?: Readonly<Record<string, number>>;
}

export interface WeatherState {
  readonly type: WeatherType;
  readonly label: string;
  readonly tempDelta: number;
  readonly sanDeltaPerHour: number;
  readonly remainingHours: number;
}

export interface FactionState {
  readonly choice: string | null;
  readonly suppliesClaimed: boolean;
}

export interface FactionCatalogDef {
  readonly id: string;
  readonly name: string;
  readonly placeId: string;
  readonly oppositeId: string;
  readonly oppositeEventId?: string;
  readonly skillId: string;
  readonly skillName: string;
  readonly desc: string;
  readonly supplyItems: Readonly<Record<string, number>>;
}

export interface ThiefCatalogConfig {
  readonly placeId: string;
  readonly requiredItemId: string;
  readonly guardMonsterId: string;
  readonly baseSuccessChance: number;
  readonly cooldownHours: number;
  readonly lootPool: ReadonlyArray<{ readonly itemId: string; readonly count: number }>;
}
export type EquipSlot = 'weapon' | 'head' | 'body' | 'hand' | 'foot' | 'neck';
export const ALL_EQUIP_SLOTS: readonly EquipSlot[] = ['weapon', 'head', 'body', 'hand', 'foot', 'neck'] as const;
export type SceneId = 'home' | 'map' | 'place' | 'dungeon' | 'battle' | 'event';
export type TempStatusId = 'veryCold' | 'cold' | 'cool' | 'nice' | 'warm' | 'hot' | 'veryHot';

export type EventInteractionType =
  | 'quest'
  | 'quest_repeatable'
  | 'story_gift'
  | 'tramp'
  | 'boss'
  | 'reincarnation'
  | 'faction'
  | 'thief'
  | 'trainer';

export interface CombatWeaponPreview {
  readonly weaponId: string | null;
  readonly name: string;
  readonly range: number;
  readonly rangeAdvantagePct: number;
  readonly playerDamage: number;
  readonly monsterDamage: number;
  readonly ecologyRelation?: 'weakness' | 'resistance' | 'neutral';
  readonly ecologyMultiplier?: number;
  readonly ammoLabel?: string;
  readonly ammoNeed?: number;
  readonly ammoHave?: number;
  readonly sanCost?: number;
  readonly sanHave?: number;
  readonly canAttack: boolean;
  readonly disabledReason?: string;
}

export interface CombatPreview {
  readonly weapons: readonly CombatWeaponPreview[];
  readonly fleeSuccessPct: number;
  readonly fleeChaseDamage: number;
}

export interface RegenSpeedInfo {
  readonly level: 'stopped' | 'very_slow' | 'slow' | 'normal' | 'fast';
  readonly label: string;
  readonly color: string;
}

export interface TempStatus {
  readonly id: TempStatusId;
  readonly label: string;
  readonly desc: string;
}

export interface PlayerVitals {
  readonly hp: number;
  readonly full: number;
  readonly moist: number;
  readonly ps: number;
  readonly san: number;
  readonly temp: number;
}

export interface ContainerState {
  readonly items: Readonly<Record<string, number>>;
  readonly capacity: number;
  readonly isDone?: boolean;
}

export interface BuildingState {
  readonly owned: boolean;
  readonly level: number;
}

export interface PlaceState {
  readonly visited: boolean;
  readonly remainingResources: Readonly<Record<string, number>>;
}

export interface BattleState {
  readonly active: boolean;
  readonly monsterId: string | null;
  readonly monsterName: string | null;
  readonly prefixId: string | null;
  readonly ecologyId?: string | null;
  readonly monsterHp: number;
  readonly monsterMaxHp: number;
  readonly monsterDamage: number;
  readonly distance?: number;
  readonly monsterRange?: number;
  readonly chaseChance?: number;
  readonly monsterPoisonTurns?: number;
  readonly monsterPoisonDmg?: number;
  readonly isBoss?: boolean;
  readonly isElite?: boolean;
  readonly returnScene?: { readonly current: SceneId; readonly placeId: string | null };
}

export interface FarmPlotState {
  readonly id: string;
  readonly cropId: string;
  readonly elapsedHours: number;
  readonly timeMax: number;
  readonly ready: boolean;
}

export interface TrapSlotState {
  readonly id: string;
  readonly trapId: string;
  readonly elapsedHours: number;
  readonly cycleCount?: number;
  readonly triggered: boolean;
  readonly reward: Readonly<Record<string, number>>;
}

export interface AlcoSlotState {
  readonly id: string;
  readonly recipeId: string;
  readonly elapsedHours: number;
  readonly timeMax: number;
  readonly ready: boolean;
}

export interface TradeState {
  readonly stock: number;
  readonly refreshRemainingHours: number;
}

export interface ActiveMarketMerchant {
  readonly tradeId: string;
  readonly remainingHours: number;
}

export interface ReincarnationRecord {
  readonly generation: number;
  readonly daysSurvived: number;
  readonly deepestDungeon: number;
  readonly maouDefeated: number;
}

export interface WorldState {
  readonly schemaVersion: number;
  readonly worldMode?: WorldMode;
  readonly seed: number;
  readonly rngState: number;
  readonly generation: number;
  readonly maouLevel: number;
  readonly reincarnationHistory?: readonly ReincarnationRecord[];
  readonly dead: boolean;
  readonly deathCause: string | null;

  readonly activeMutators?: readonly string[];
  readonly mutatorsActivatedAlerted?: boolean;
  readonly potionDisguises?: Readonly<Record<string, string>>;
  readonly identifiedItems?: Readonly<Record<string, boolean>>;
  readonly regionEcologies?: Readonly<Record<string, string>>;

  readonly time: { readonly day: number; readonly hour: number };
  readonly startSeason: 'spring' | 'autumn';
  readonly season: Season;
  readonly weather?: WeatherState;
  readonly faction?: FactionState;
  readonly protectedItems?: readonly string[];

  readonly scene: {
    readonly current: SceneId;
    readonly placeId: string | null;
    readonly activeEventId: string | null;
  };

  readonly player: {
    readonly vitals: PlayerVitals;
    readonly equip: Readonly<Record<EquipSlot, string | null>>;
    readonly durable: Readonly<Record<string, number>>;
    readonly skills: Readonly<Record<string, number>>;
    readonly cooldowns: Readonly<Record<string, number>>;
    readonly quickWeapons?: readonly string[];
  };

  readonly containers: Readonly<Record<string, ContainerState>>;
  readonly groundLoot?: Readonly<Record<string, number>>;
  readonly buildings: Readonly<Record<string, BuildingState>>;
  readonly buildingUpgrades?: Readonly<Record<string, readonly string[]>>;
  readonly facilities?: {
    readonly farm: readonly FarmPlotState[];
    readonly traps: readonly TrapSlotState[];
    readonly alco: readonly AlcoSlotState[];
    readonly wellWater: number;
  };
  readonly trades?: Readonly<Record<string, TradeState>>;
  readonly activeMarketMerchants?: readonly ActiveMarketMerchant[];
  readonly townProgress?: {
    readonly trampFoodCount: number;
    readonly trampFoodValue?: number;
    readonly townEventLevel: number;
  };
  readonly places: Readonly<Record<string, PlaceState>>;
  readonly dungeon: {
    readonly stairCount: number;
    readonly roomCount: number;
    readonly deepest: number;
  };
  readonly battle: BattleState;
  readonly robber: { readonly active: boolean; readonly cooldownDays: number };
  readonly events: Readonly<Record<string, { readonly experienced: boolean }>>;
}

export type ImprovisedPlausibility = 'brilliant' | 'reasonable' | 'stretch' | 'absurd';

export interface ImprovisedModifier {
  readonly label: string;
  readonly bonusPct: number;
}

export interface ImprovisedCombatEffectIntent {
  readonly damageRatio?: number;
  readonly poisonTurns?: number;
  readonly escapeCombat?: boolean;
  readonly failCounterRatio?: number;
}

export interface ImprovisedEventEffectIntent {
  readonly resolveEvent?: boolean;
  readonly bonusVitals?: Partial<Pick<PlayerVitals, 'hp' | 'full' | 'moist' | 'ps' | 'san'>>;
  readonly failPenaltyVitals?: Partial<Pick<PlayerVitals, 'hp' | 'san' | 'ps'>>;
}

export interface ImprovisedOutcomePayload {
  readonly targetKind: 'combat' | 'event';
  readonly eventId?: string;
  readonly tactic: string;
  readonly wageredItems: Readonly<Record<string, number>>;
  readonly plausibility: ImprovisedPlausibility;
  readonly modifiers?: readonly ImprovisedModifier[];
  readonly successChancePct: number;
  readonly successNarrative: string;
  readonly failureNarrative: string;
  readonly combatIntent?: ImprovisedCombatEffectIntent;
  readonly eventIntent?: ImprovisedEventEffectIntent;
}

export type DomainEvent =
  | { readonly type: 'TIME_ADVANCED'; readonly hours: number; readonly day: number; readonly hour: number; readonly isNight: boolean }
  | { readonly type: 'SEASON_CHANGED'; readonly from: Season; readonly to: Season }
  | { readonly type: 'WEATHER_CHANGED'; readonly from: WeatherType; readonly to: WeatherType; readonly label: string; readonly tempDelta: number }
  | { readonly type: 'REMIX_MUTATORS_ACTIVATED'; readonly day: number; readonly mutatorIds: readonly string[]; readonly mutatorNames: readonly string[] }
  | { readonly type: 'REMIX_FOOD_SPOILED'; readonly day: number; readonly spoiled: Readonly<Record<string, number>> }
  | { readonly type: 'ITEM_IDENTIFIED'; readonly itemId: string; readonly realName: string; readonly disguiseName: string; readonly method: 'drink' | 'assay' }
  | { readonly type: 'ITEM_FORGED_WITH_AFFIX'; readonly outputItemId: string; readonly baseItemId: string; readonly affixId: string; readonly affixName: string; readonly catalystItemId: string; readonly count: number }
  | { readonly type: 'COMBAT_ECOLOGY_MODIFIED'; readonly ecologyId: string; readonly ecologyName: string; readonly relation: 'weakness' | 'resistance'; readonly multiplier: number }
  | { readonly type: 'FACTION_CHOSEN'; readonly factionId: string; readonly name: string; readonly lockedFactionId: string; readonly skillId: string; readonly supplyItems: Readonly<Record<string, number>> }
  | { readonly type: 'QUICK_WEAPONS_UPDATED'; readonly weaponIds: readonly string[] }
  | { readonly type: 'THEFT_RESOLVED'; readonly success: boolean; readonly loot?: Readonly<Record<string, number>>; readonly penaltyHp?: number; readonly guardMonsterId?: string }
  | { readonly type: 'SECURITY_BOX_UPDATED'; readonly protectedItems: readonly string[]; readonly capacity: number }
  | { readonly type: 'VITALS_CHANGED'; readonly delta: Partial<PlayerVitals>; readonly reason: string; readonly meta?: { readonly hours?: number; readonly label?: string; readonly heated?: boolean } }
  | { readonly type: 'ITEM_GAINED'; readonly boxId: string; readonly itemId: string; readonly count: number }
  | { readonly type: 'ITEM_CONSUMED'; readonly boxId: string; readonly itemId: string; readonly count: number }
  | { readonly type: 'ITEM_DROPPED'; readonly boxId: string; readonly itemId: string; readonly count: number }
  | { readonly type: 'GROUND_LOOT_ADDED'; readonly items: Readonly<Record<string, number>> }
  | { readonly type: 'GROUND_LOOT_TAKEN'; readonly itemId: string; readonly count: number }
  | { readonly type: 'GROUND_LOOT_CLEARED'; readonly discarded: Readonly<Record<string, number>> }
  | { readonly type: 'ITEMS_TRANSFERRED'; readonly fromBox: string; readonly toBox: string; readonly itemId: string; readonly count: number }
  | { readonly type: 'BATCH_TRANSFERRED_TO_BOX'; readonly movedCount: number; readonly mergedCount: number; readonly skippedFullCount: number }
  | { readonly type: 'DURABILITY_CHANGED'; readonly itemId: string; readonly remaining: number }
  | { readonly type: 'ITEM_BROKEN'; readonly itemId: string; readonly name: string; readonly slot?: EquipSlot; readonly replacedWithSpare: boolean }
  | { readonly type: 'BUILDING_CHANGED'; readonly buildingId: string; readonly newLevel: number }
  | { readonly type: 'BUILDING_UPGRADED'; readonly chainId: string; readonly upgradeId: string; readonly level: number }
  | { readonly type: 'FARM_PLANTED'; readonly slotId: string; readonly cropId: string }
  | { readonly type: 'FARM_HARVESTED'; readonly slotId: string; readonly cropId: string; readonly itemId: string; readonly amount: number }
  | { readonly type: 'TRAP_SET'; readonly slotId: string; readonly trapId: string }
  | { readonly type: 'TRAP_HARVESTED'; readonly slotId: string; readonly trapId: string; readonly reward: Readonly<Record<string, number>> }
  | { readonly type: 'TRAP_REMOVED'; readonly slotId: string; readonly trapId: string }
  | { readonly type: 'ALCO_STARTED'; readonly slotId: string; readonly recipeId: string }
  | { readonly type: 'ALCO_HARVESTED'; readonly slotId: string; readonly recipeId: string; readonly itemId: string; readonly amount: number }
  | { readonly type: 'WELL_DRAWN'; readonly amount: number; readonly remaining: number }
  | { readonly type: 'TOILET_USED'; readonly action: 'excrete' | 'shower' }
  | { readonly type: 'TRADE_EXECUTED'; readonly tradeId: string; readonly giveItemId: string; readonly giveCount: number; readonly payItemId: string; readonly payCount: number }
  | { readonly type: 'TRAMP_FED'; readonly totalFed: number; readonly valueAdded: number; readonly totalValue: number; readonly sanGained: number; readonly dialog: string; readonly unlockedTown: boolean }
  | { readonly type: 'SCAVENGE_COMPLETED'; readonly placeId: string; readonly items: Readonly<Record<string, number>> }
  | { readonly type: 'TOWN_EVENT_TRIGGERED'; readonly level: number }
  | { readonly type: 'SKILL_LEARNED'; readonly skillId: string; readonly name: string; readonly level: number; readonly costItemId: string; readonly costCount: number }
  | { readonly type: 'SCIENCE_UNLOCKED'; readonly scienceId: string }
  | { readonly type: 'SCENE_CHANGED'; readonly from: SceneId; readonly to: SceneId; readonly placeId?: string | null }
  | { readonly type: 'RESOURCES_REGENERATED'; readonly daysPassed: number; readonly placesUpdated: number }
  | { readonly type: 'ROBBER_RAIDED'; readonly day: number; readonly stolen: Readonly<Record<string, number>>; readonly clueItemId: string | null; readonly clueCount: number; readonly defenseLevel: number }
  | { readonly type: 'COMBAT_STARTED'; readonly monsterId: string; readonly prefixId: string | null; readonly monsterName: string; readonly isElite?: boolean }
  | { readonly type: 'ELITE_ENCOUNTERED'; readonly monsterId: string; readonly monsterName: string; readonly prefixId: string }
  | { readonly type: 'COMBAT_MOVED'; readonly actor: 'player' | 'monster'; readonly distance: number }
  | { readonly type: 'COMBAT_HIT'; readonly actor: 'player' | 'monster'; readonly damage: number; readonly remainingHp: number }
  | { readonly type: 'COMBAT_STATUS_TICK'; readonly target: 'monster'; readonly status: 'poison'; readonly damage: number; readonly remainingHp: number; readonly turnsLeft: number }
  | { readonly type: 'COMBAT_FLEE_FAILED'; readonly monsterName: string; readonly chaseDamage: number }
  | { readonly type: 'COMBAT_ENDED'; readonly outcome: 'victory' | 'fled' | 'defeat'; readonly loot?: Readonly<Record<string, number>> }
  | { readonly type: 'BOSS_DEFEATED'; readonly maouLevel: number; readonly monsterName: string }
  | { readonly type: 'PLAYER_DIED'; readonly cause: string; readonly day: number }
  | { readonly type: 'REINCARNATED'; readonly generation: number; readonly keptItems?: readonly string[]; readonly keptSkills?: readonly string[] }
  | { readonly type: 'DUNGEON_STEPPED'; readonly action: 'enter' | 'next_room' | 'next_stair' | 'leave' | 'boss'; readonly stair: number; readonly room: number }
  | { readonly type: 'DUNGEON_LOOT_FOUND'; readonly stair: number; readonly loot: Readonly<Record<string, number>> }
  | { readonly type: 'EVENT_BLOCKED_DIALOG'; readonly eventId: string; readonly name: string; readonly dialog: readonly string[] }
  | { readonly type: 'EVENT_RESOLVED'; readonly eventId: string; readonly name: string; readonly dialog: readonly string[]; readonly unlockedPlaces?: readonly string[]; readonly giftItems?: Readonly<Record<string, number>>; readonly repeatable?: boolean; readonly triggerMonsterId?: string }
  | { readonly type: 'IMPROVISED_TACTIC_RESOLVED'; readonly targetKind: 'combat' | 'event'; readonly targetName: string; readonly tactic: string; readonly plausibility: ImprovisedPlausibility; readonly modifiers: readonly ImprovisedModifier[]; readonly successChancePct: number; readonly roll: number; readonly succeeded: boolean; readonly narrative: string; readonly wageredItems: Readonly<Record<string, number>>; readonly damageDealt?: number; readonly poisonTurnsApplied?: number; readonly escaped?: boolean; readonly enemyDefeated?: boolean; readonly bossDamageCapped?: boolean; readonly counterDamageTaken?: number; readonly eventId?: string; readonly eventResolved?: boolean; readonly unlockedPlaces?: readonly string[]; readonly rewardedItems?: Readonly<Record<string, number>>; readonly vitalsDelta?: Partial<PlayerVitals> }
  | { readonly type: 'ACTION_REJECTED'; readonly commandType: string; readonly reasonCode: string };

export interface CatalogPlaceDef {
  readonly name: string;
  readonly timeNeed?: number;
  readonly temp?: number;
  readonly requireEvent?: string;
  readonly science?: string;
  readonly season?: Season;
  readonly entry?: string;
  readonly event?: Readonly<Record<string, boolean | number>>;
  readonly things?: Readonly<Record<string, number>>;
  readonly mst?: Readonly<Record<string, unknown>>;
  readonly resource?: Readonly<Record<string, {
    readonly name: string;
    readonly things: Readonly<Record<string, number>>;
    readonly timeNeed: number;
    readonly action?: string;
    readonly circle?: number;
    readonly event?: string;
    readonly require?: Readonly<Record<string, number>>;
    readonly initAmount?: number;
  }>>;
}

export interface CatalogBuildingDef {
  readonly name: string;
  readonly desc?: string;
  readonly require?: Readonly<Record<string, number>>;
  readonly timeNeed?: number;
  readonly building?: string;
  readonly science?: string;
}

export interface CatalogUpgradeDef {
  readonly timeNeed?: number;
  readonly require?: Readonly<Record<string, number>>;
  readonly science?: string;
}

export interface CatalogCropDef {
  readonly desc?: string;
  readonly timeMax: number;
  readonly timeNeed?: number;
  readonly require?: Readonly<Record<string, number>>;
  readonly itemGet: string;
  readonly itemAmount: number;
}

export interface CatalogTrapDef {
  readonly desc?: string;
  readonly require?: Readonly<Record<string, number>>;
  readonly itemGet: Readonly<Record<string, number>>;
  readonly chance: number;
  readonly science?: string;
}

export interface CatalogAlcoDef {
  readonly desc?: string;
  readonly timeMax: number;
  readonly timeNeed?: number;
  readonly require?: Readonly<Record<string, number>>;
  readonly itemGet: string;
  readonly itemAmount: number;
}

export interface CatalogTradeDef {
  readonly name: string;
  readonly give: string;
  readonly max: number;
  readonly time: number;
  readonly day?: number;
  readonly season?: Season;
}

export interface CatalogSkillDef {
  readonly name: string;
  readonly desc?: string;
  readonly buff?: number;
  readonly isTalent?: boolean;
  readonly cost?: number;
  readonly costInc?: number;
  readonly one?: boolean;
}

export interface PassiveBonuses {
  readonly bagCapacity: number;
  readonly bigBoxCapacity: number;
  readonly collectCostMul: number;
  readonly makeSpeedMul: number;
  readonly cookSpeedMul: number;
  readonly lockBonusDays: number;
  readonly securityBoxLevel: number;
  readonly durableBonus: number;
  readonly farmSlotCap: number;
  readonly trapSlotCap: number;
  readonly alcoSlotCap: number;
  readonly trapGetBonus: number;
  readonly trapChanceBonus: number;
  readonly wellBonus: number;
  readonly sleepBonusMul: number;
  readonly toiletHasShower: boolean;
  readonly beaconMaxCount: number;
  readonly tradeMaxMul: number;
  readonly travelSpeedMul: number;
}

/** Minimal read-only catalog shape needed by pure domain rules */
export interface DomainCatalogView {
  readonly remix?: CatalogRemixConfig;
  readonly balance: {
    readonly MAX_STATE: number;
    readonly FULL_DESC_PER_HOUR: number;
    readonly MOIST_DESC_PER_HOUR: number;
    readonly SAN_DESC_PER_HOUR: number;
    readonly NIGHT_BEGIN: number;
    readonly NIGHT_END: number;
    readonly SEASON_CIRCLE: number;
    readonly COOK_TIME_NEED: number;
    readonly ROBBER_DAY?: number;
    readonly STOLE?: number;
    readonly UPPER_CHANCE?: number;
    readonly MAKE_SPEED_MUL?: number;
    readonly COOK_SPEED_MUL?: number;
    readonly BAG_BASE_SIZE?: number;
    readonly BIG_BOX_BASE_SIZE?: number;
    readonly TRADE_MUL?: number;
    readonly DEFAULT_BUILD_TIME?: number;
    readonly DEFAULT_CRAFT_TIME?: number;
    readonly DEFAULT_SCIENCE_TIME?: number;
    readonly DEFAULT_TRAVEL_TIME?: number;
    readonly DEFAULT_EQUIP_DURABLE?: number;
    readonly DEFAULT_TRAP_CHANCE?: number;
    readonly FLEE_CHASE_CAP?: number;
    readonly DEFAULT_MONSTER_RANGE?: number;
    readonly DEFAULT_THROW_DAMAGE?: number;
    readonly DEFAULT_UNARMED_DAMAGE?: number;
    readonly DEFAULT_UNARMED_RANGE?: number;
  };
  readonly initialLoadout: {
    readonly starterBagItems: Readonly<Record<string, number>>;
    readonly bagCapacity: number;
    readonly bigBoxCapacity: number;
    readonly starterHandEquip: string | null;
    readonly starterDurable: Readonly<Record<string, number>>;
    readonly starterOwnedBuildings: readonly string[];
    readonly starterVisitedPlaces: readonly string[];
    readonly defaultPatrolMonsterId: string | null;
    readonly defaultExplorePlaceId: string | null;
    readonly robberClueItemId?: string | null;
    readonly campTrapBuildingId?: string | null;
    readonly bigBoxBuildingId?: string | null;
    readonly farmBuildingId?: string | null;
    readonly alcoBuildingId?: string | null;
    readonly wellBuildingId?: string | null;
    readonly wellWaterItemId?: string | null;
    readonly toiletBuildingId?: string | null;
    readonly toiletOutputItemId?: string | null;
    readonly tradePlaceId?: string | null;
    readonly tradeEventId?: string | null;
    readonly tradeCurrencyItemId?: string | null;
    readonly tradeCouponItemId?: string | null;
    readonly trampEventId?: string | null;
    readonly academyPlaceId?: string | null;
    readonly skillCurrencyItemId?: string | null;
    readonly bossMonsterId?: string | null;
    readonly reincarnationKeepLimit?: number;
    readonly factions?: readonly FactionCatalogDef[];
    readonly thiefConfig?: ThiefCatalogConfig;
    readonly securityBoxScienceId?: string;
    readonly heatedBedScienceId?: string;
    readonly fuelItemId?: string;
    readonly elitePrefixId?: string;
    readonly unarmedWeaponId?: string | null;
  };
  getItem(id: string): {
    readonly name: string;
    readonly type: string;
    readonly desc?: string;
    readonly canUse?: boolean;
    readonly stackable?: boolean;
    readonly maxStack?: number;
    readonly isDrink?: boolean;
    readonly upgrade?: string;
    readonly damage?: number;
    readonly dmgMul?: number;
    readonly durable?: number;
    readonly equipType?: string;
    readonly weaponType?: string;
    readonly range?: number;
    readonly bullet?: string;
    readonly require?: Readonly<Record<string, number>>;
    readonly tempDownMul?: number;
    readonly tempUpMul?: number;
    readonly tempBuff?: number;
    readonly rec?: Readonly<Record<string, number>>;
    readonly agileInc?: number;
    readonly meleeMul?: number;
    readonly shootMul?: number;
    readonly magicMul?: number;
    readonly hpTo_melee?: number;
    readonly hpTo_shoot?: number;
    readonly hpTo_magic?: number;
    readonly reiToAtk?: number;
    readonly reiToDmg?: number;
    readonly curse?: number;
    readonly travelTimeMul?: number;
    readonly value?: number;
    readonly effect?: Readonly<Record<string, number>>;
    readonly baseItemId?: string;
    readonly affixId?: string;
  } | undefined;
  getPlace(id: string): CatalogPlaceDef | undefined;
  getBuilding(id: string): CatalogBuildingDef | undefined;
  getRecipe(station: 'make' | 'alchemy' | 'magic', id: string): {
    readonly timeNeed?: number;
    readonly amount?: number;
    readonly require?: Readonly<Record<string, number>>;
    readonly science?: string;
    readonly event?: string;
  } | undefined;
  getScience(id: string): {
    readonly name?: string;
    readonly timeNeed?: number;
    readonly require?: Readonly<Record<string, number>>;
    readonly science?: string;
    readonly building?: string;
  } | undefined;
  getDungeonFloor(floor: string): {
    readonly mst: Readonly<Record<string, number>>;
    readonly reward: ReadonlyArray<{ readonly things: Readonly<Record<string, number>>; readonly chance: number }>;
  } | undefined;
  getEvent(id: string): {
    readonly name: string;
    readonly desc?: string;
    readonly place?: string;
    readonly want?: Readonly<Record<string, number>>;
    readonly reward?: Readonly<Record<string, number>>;
    readonly event?: string;
    readonly d_1?: readonly string[];
    readonly d_2?: readonly string[];
    readonly interactionType?: EventInteractionType;
    readonly forever?: boolean;
    readonly giveDesc?: string;
    readonly get?: Readonly<Record<string, number>>;
    readonly chanceGet?: Readonly<Record<string, number>>;
    readonly mst?: string;
    readonly npcPortraitId?: string;
    readonly handlerType?: 'tramp' | 'boss' | 'reincarnation' | 'faction' | 'thief' | 'trainer';
    readonly giftItems?: Readonly<Record<string, number>>;
  } | undefined;
  getSkill?(id: string): CatalogSkillDef | undefined;
  listSkillIds?(): readonly string[];
  getBuildingUpgradeChain?(chainId: string): Readonly<Record<string, CatalogUpgradeDef>> | undefined;
  listBuildingUpgradeChains?(): readonly string[];
  getCrop?(id: string): CatalogCropDef | undefined;
  listCropIds?(): readonly string[];
  getTrap?(id: string): CatalogTrapDef | undefined;
  listTrapIds?(): readonly string[];
  getAlcoRecipe?(id: string): CatalogAlcoDef | undefined;
  listAlcoRecipeIds?(): readonly string[];
  getTrade?(id: string): CatalogTradeDef | undefined;
  listTradeIds?(): readonly string[];
  listDungeonFloors(): readonly string[];
  listEventIds(): readonly string[];
  listRecipeIds(station: 'make' | 'alchemy' | 'magic'): readonly string[];
  listScienceIds(): readonly string[];
  getCookRecipes(): ReadonlyArray<{ readonly name: string; readonly require: readonly string[] }>;
  getMonster(id: string): {
    readonly name: string;
    readonly maxHp: number;
    readonly damage: number;
    readonly range?: number;
    readonly chaseChance?: number;
    readonly hpMul?: number;
    readonly reward?: Readonly<Record<string, number>>;
    readonly chanceGet?: Readonly<Record<string, number>>;
  } | undefined;
  getPrefix(id: string): { readonly name: string; readonly buff?: number } | undefined;
  listBuildingIds(): readonly string[];
  listPlaceIds(): readonly string[];
  listPrefixIds(): readonly string[];
}

export function isPlaceUnlocked(state: WorldState, placeDef: CatalogPlaceDef | undefined): boolean {
  if (!placeDef) return false;
  if (placeDef.requireEvent && !state.events[placeDef.requireEvent]?.experienced) return false;
  if (placeDef.science && !state.player.skills[placeDef.science]) return false;
  if (placeDef.season && state.season !== placeDef.season) return false;
  return true;
}

export function isBuildingUnlocked(state: WorldState, buildingDef: CatalogBuildingDef | undefined): boolean {
  if (!buildingDef) return false;
  if (buildingDef.building && !state.buildings[buildingDef.building]?.owned) return false;
  if (buildingDef.science && !state.player.skills[buildingDef.science]) return false;
  return true;
}

export function createInitialWorldState(
  seed: number,
  catalog: DomainCatalogView,
  options?: {
    readonly generation?: number;
    readonly startSeason?: 'spring' | 'autumn';
    readonly worldMode?: WorldMode;
  }
): WorldState {
  const worldMode: WorldMode = options?.worldMode === 'remix' ? 'remix' : 'classic';
  const remixFields = worldMode === 'remix' ? rollInitialRemixWorldFields(seed, catalog) : undefined;
  const startSeason = options?.startSeason ?? (seed % 2 === 0 ? 'spring' : 'autumn');
  const loadout = catalog.initialLoadout;
  const ownedSet = new Set(loadout.starterOwnedBuildings);
  const visitedSet = new Set(loadout.starterVisitedPlaces);
  const buildings: Record<string, BuildingState> = {};
  for (const id of catalog.listBuildingIds()) {
    const owned = ownedSet.has(id);
    buildings[id] = { owned, level: owned ? 1 : 0 };
  }
  const places: Record<string, PlaceState> = {};
  for (const pid of catalog.listPlaceIds()) {
    const p = catalog.getPlace(pid);
    const rem: Record<string, number> = {};
    if (p?.resource) {
      for (const [rid, rdef] of Object.entries(p.resource)) {
        rem[rid] = rdef.initAmount ?? 15;
      }
    }
    places[pid] = { visited: visitedSet.has(pid), remainingResources: rem };
  }

  const trades: Record<string, TradeState> = {};
  for (const tid of catalog.listTradeIds?.() ?? []) {
    const tdef = catalog.getTrade?.(tid);
    if (tdef) trades[tid] = { stock: tdef.max, refreshRemainingHours: tdef.time };
  }

  return {
    schemaVersion: WORLD_SCHEMA_VERSION,
    worldMode,
    ...(remixFields
      ? {
          activeMutators: remixFields.activeMutators,
          mutatorsActivatedAlerted: remixFields.mutatorsActivatedAlerted,
          potionDisguises: remixFields.potionDisguises,
          identifiedItems: remixFields.identifiedItems,
          regionEcologies: remixFields.regionEcologies,
        }
      : {}),
    seed,
    rngState: seed >>> 0,
    generation: options?.generation ?? 0,
    maouLevel: 0,
    reincarnationHistory: [],
    dead: false,
    deathCause: null,
    time: { day: 1, hour: 6 },
    startSeason,
    season: startSeason,
    weather: { type: 'clear', label: '晴朗', tempDelta: 0, sanDeltaPerHour: 0, remainingHours: 8 },
    faction: { choice: null, suppliesClaimed: false },
    protectedItems: [],
    scene: { current: 'home', placeId: null, activeEventId: null },
    player: {
      vitals: { hp: 100, full: 100, moist: 100, ps: 100, san: 100, temp: 0 },
      equip: { weapon: loadout.starterHandEquip, head: null, body: null, hand: null, foot: null, neck: null },
      durable: { ...loadout.starterDurable },
      skills: {},
      cooldowns: { excrete: 0, shower: 0, thief: 0 },
      quickWeapons: loadout.starterHandEquip ? [loadout.starterHandEquip] : [],
    },
    containers: {
      bag: { items: { ...loadout.starterBagItems }, capacity: loadout.bagCapacity },
      bigBox: { items: {}, capacity: loadout.bigBoxCapacity },
    },
    groundLoot: {},
    buildings,
    buildingUpgrades: {},
    facilities: {
      farm: [],
      traps: [],
      alco: [],
      wellWater: 10,
    },
    trades,
    townProgress: {
      trampFoodCount: 0,
      trampFoodValue: 0,
      townEventLevel: 0,
    },
    places,
    dungeon: { stairCount: 1, roomCount: 1, deepest: 1 },
    battle: {
      active: false,
      monsterId: null,
      monsterName: null,
      prefixId: null,
      ecologyId: null,
      monsterHp: 0,
      monsterMaxHp: 0,
      monsterDamage: 0,
      distance: 0,
      monsterRange: 0,
      chaseChance: 0,
      monsterPoisonTurns: 0,
      monsterPoisonDmg: 0,
      isBoss: false,
      isElite: false,
    },
    robber: { active: false, cooldownDays: catalog.balance.ROBBER_DAY ?? 10 },
    events: {},
  };
}
