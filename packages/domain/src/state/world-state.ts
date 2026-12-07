export const WORLD_SCHEMA_VERSION = 1;

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type EquipSlot = 'head' | 'body' | 'hand' | 'foot';
export type SceneId = 'home' | 'map' | 'place' | 'dungeon' | 'battle' | 'event';
export type TempStatusId = 'veryCold' | 'cold' | 'cool' | 'nice' | 'warm' | 'hot' | 'veryHot';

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
  readonly monsterHp: number;
  readonly monsterMaxHp: number;
  readonly monsterDamage: number;
}

export interface WorldState {
  readonly schemaVersion: number;
  readonly seed: number;
  readonly rngState: number;
  readonly generation: number;
  readonly maouLevel: number;
  readonly dead: boolean;
  readonly deathCause: string | null;

  readonly time: { readonly day: number; readonly hour: number };
  readonly startSeason: 'spring' | 'autumn';
  readonly season: Season;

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
  };

  readonly containers: Readonly<Record<string, ContainerState>>;
  readonly buildings: Readonly<Record<string, BuildingState>>;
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

export type DomainEvent =
  | { readonly type: 'TIME_ADVANCED'; readonly hours: number; readonly day: number; readonly hour: number; readonly isNight: boolean }
  | { readonly type: 'SEASON_CHANGED'; readonly from: Season; readonly to: Season }
  | { readonly type: 'VITALS_CHANGED'; readonly delta: Partial<PlayerVitals>; readonly reason: string }
  | { readonly type: 'ITEM_GAINED'; readonly boxId: string; readonly itemId: string; readonly count: number }
  | { readonly type: 'ITEM_CONSUMED'; readonly boxId: string; readonly itemId: string; readonly count: number }
  | { readonly type: 'ITEMS_TRANSFERRED'; readonly fromBox: string; readonly toBox: string; readonly itemId: string; readonly count: number }
  | { readonly type: 'DURABILITY_CHANGED'; readonly itemId: string; readonly remaining: number }
  | { readonly type: 'BUILDING_CHANGED'; readonly buildingId: string; readonly newLevel: number }
  | { readonly type: 'SCIENCE_UNLOCKED'; readonly scienceId: string }
  | { readonly type: 'SCENE_CHANGED'; readonly from: SceneId; readonly to: SceneId; readonly placeId?: string | null }
  | { readonly type: 'RESOURCES_REGENERATED'; readonly daysPassed: number; readonly placesUpdated: number }
  | { readonly type: 'ROBBER_RAIDED'; readonly day: number; readonly stolen: Readonly<Record<string, number>>; readonly clueItemId: string | null; readonly clueCount: number; readonly defenseLevel: number }
  | { readonly type: 'COMBAT_STARTED'; readonly monsterId: string; readonly prefixId: string | null; readonly monsterName: string }
  | { readonly type: 'COMBAT_HIT'; readonly actor: 'player' | 'monster'; readonly damage: number; readonly remainingHp: number }
  | { readonly type: 'COMBAT_ENDED'; readonly outcome: 'victory' | 'fled' | 'defeat'; readonly loot?: Readonly<Record<string, number>> }
  | { readonly type: 'PLAYER_DIED'; readonly cause: string; readonly day: number }
  | { readonly type: 'REINCARNATED'; readonly generation: number }
  | { readonly type: 'DUNGEON_STEPPED'; readonly action: 'enter' | 'next_room' | 'next_stair' | 'leave'; readonly stair: number; readonly room: number }
  | { readonly type: 'DUNGEON_LOOT_FOUND'; readonly stair: number; readonly loot: Readonly<Record<string, number>> }
  | { readonly type: 'EVENT_RESOLVED'; readonly eventId: string; readonly name: string; readonly dialog: readonly string[] }
  | { readonly type: 'ACTION_REJECTED'; readonly commandType: string; readonly reasonCode: string };

export interface CatalogPlaceDef {
  readonly name: string;
  readonly timeNeed?: number;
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
    readonly circle?: number;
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

export interface PassiveBonuses {
  readonly bagCapacity: number;
  readonly bigBoxCapacity: number;
  readonly collectCostMul: number;
  readonly makeSpeedMul: number;
  readonly lockBonusDays: number;
  readonly durableBonus: number;
}

/** Minimal read-only catalog shape needed by pure domain rules */
export interface DomainCatalogView {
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
    readonly MAKE_SPEED_MUL?: number;
    readonly BAG_BASE_SIZE?: number;
    readonly BIG_BOX_BASE_SIZE?: number;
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
  };
  getItem(id: string): {
    readonly name: string;
    readonly type: string;
    readonly desc?: string;
    readonly canUse?: boolean;
    readonly damage?: number;
    readonly durable?: number;
    readonly equipType?: string;
    readonly tempDownMul?: number;
    readonly tempUpMul?: number;
    readonly tempBuff?: number;
    readonly effect?: Readonly<Record<string, number>>;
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
    readonly want?: Readonly<Record<string, number>>;
    readonly reward?: Readonly<Record<string, number>>;
    readonly event?: string;
    readonly d_1?: readonly string[];
    readonly d_2?: readonly string[];
  } | undefined;
  listDungeonFloors(): readonly string[];
  listEventIds(): readonly string[];
  listRecipeIds(station: 'make' | 'alchemy' | 'magic'): readonly string[];
  listScienceIds(): readonly string[];
  getCookRecipes(): ReadonlyArray<{ readonly name: string; readonly require: readonly string[] }>;
  getMonster(id: string): {
    readonly name: string;
    readonly maxHp: number;
    readonly damage: number;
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
  options?: { readonly generation?: number; readonly startSeason?: 'spring' | 'autumn' }
): WorldState {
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

  return {
    schemaVersion: WORLD_SCHEMA_VERSION,
    seed,
    rngState: seed >>> 0,
    generation: options?.generation ?? 0,
    maouLevel: 0,
    dead: false,
    deathCause: null,
    time: { day: 1, hour: 6 },
    startSeason,
    season: startSeason,
    scene: { current: 'home', placeId: null, activeEventId: null },
    player: {
      vitals: { hp: 100, full: 100, moist: 100, ps: 100, san: 100, temp: 20 },
      equip: { head: null, body: null, hand: loadout.starterHandEquip, foot: null },
      durable: { ...loadout.starterDurable },
      skills: {},
      cooldowns: {},
    },
    containers: {
      bag: { items: { ...loadout.starterBagItems }, capacity: loadout.bagCapacity },
      bigBox: { items: {}, capacity: loadout.bigBoxCapacity },
    },
    buildings,
    places,
    dungeon: { stairCount: 1, roomCount: 1, deepest: 1 },
    battle: {
      active: false,
      monsterId: null,
      monsterName: null,
      prefixId: null,
      monsterHp: 0,
      monsterMaxHp: 0,
      monsterDamage: 0,
    },
    robber: { active: false, cooldownDays: catalog.balance.ROBBER_DAY ?? 10 },
    events: {},
  };
}
