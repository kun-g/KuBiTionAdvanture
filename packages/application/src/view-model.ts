import {
  computeBodyTemperature,
  computeEnvTemperature,
  computePassiveBonuses,
  describeBodyTemperature,
  getTotalItemCount,
  hasRequiredItems,
  isBuildingUnlocked,
  isNightHour,
  isPlaceUnlocked,
  type BattleState,
  type CatalogPlaceDef,
  type EquipSlot,
  type PassiveBonuses,
  type PlayerVitals,
  type SceneId,
  type Season,
  type TempStatus,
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

export interface StudioRecipeView {
  readonly id: string;
  readonly name: string;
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
  readonly unlocked: boolean;
  readonly canBuild: boolean;
  readonly prereqLabel?: string;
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
}

export interface BagItemView {
  readonly itemId: string;
  readonly name: string;
  readonly desc: string;
  readonly type: string;
  readonly count: number;
  readonly canUse: boolean;
  readonly equipType?: string;
  readonly equipped: boolean;
  readonly durable?: number;
  readonly maxDurable?: number;
  readonly restoreTags: readonly ('nutrition' | 'hydration' | 'hp' | 'san')[];
}

export interface GameViewModel {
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
  };
  readonly player: {
    readonly vitals: PlayerVitals;
    readonly maxVital: number;
    readonly equip: Readonly<Record<EquipSlot, string | null>>;
    readonly durable: Readonly<Record<string, number>>;
  };
  readonly scene: {
    readonly current: SceneId;
    readonly placeId: string | null;
    readonly placeName: string;
  };
  readonly camp: readonly CampBuildingView[];
  readonly bag: {
    readonly used: number;
    readonly capacity: number;
    readonly items: readonly BagItemView[];
  };
  readonly bigBox: {
    readonly owned: boolean;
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
  readonly battle: BattleState | null;
}

function mapReqList(state: WorldState, req: Readonly<Record<string, number>>, catalog: ContentCatalogPort): readonly RequirementView[] {
  return Object.entries(req).map(([itemId, need]) => ({
    itemId,
    name: catalog.getItem(itemId)?.name ?? itemId,
    need,
    have: getTotalItemCount(state, itemId),
  }));
}

function amountToRichness(amount: number): string {
  const tiers = ['很少', '较少', '一般', '较多', '大量'];
  for (let i = 0; i < tiers.length - 1; i++) {
    if (amount < i * 10 + 10) return tiers[i]!;
  }
  return tiers[tiers.length - 1]!;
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

function projectContainerItems(
  rawItems: Readonly<Record<string, number>>,
  state: WorldState,
  equippedIds: ReadonlySet<string>,
  catalog: ContentCatalogPort
): BagItemView[] {
  return Object.entries(rawItems)
    .filter(([, count]) => count > 0)
    .map(([itemId, count]) => {
      const def = catalog.getItem(itemId);
      const restoreTags: Array<'nutrition' | 'hydration' | 'hp' | 'san'> = [];
      if ((def?.effect?.full ?? 0) > 0 || def?.type === 'food' || def?.type === 'cooked') restoreTags.push('nutrition');
      if ((def?.effect?.moist ?? 0) > 0) restoreTags.push('hydration');
      if ((def?.effect?.hp ?? 0) > 0) restoreTags.push('hp');
      if ((def?.effect?.san ?? 0) > 0) restoreTags.push('san');
      const maxDurable = def?.durable;
      const durable = maxDurable !== undefined ? (state.player.durable[itemId] ?? maxDurable) : undefined;
      return {
        itemId,
        name: def?.name ?? itemId,
        desc: def?.desc ?? '',
        type: def?.type ?? 'met',
        count,
        canUse: Boolean(def?.canUse || restoreTags.length > 0),
        equipType: def?.equipType,
        equipped: equippedIds.has(itemId),
        durable,
        maxDurable,
        restoreTags,
      };
    });
}

export function projectViewModel(state: WorldState, catalog: ContentCatalogPort): GameViewModel {
  const night = isNightHour(state.time.hour, catalog);
  const envTemp = computeEnvTemperature(state.season, night);
  const bodyTemp = computeBodyTemperature(state, catalog, envTemp);
  const tempStatus = describeBodyTemperature(bodyTemp);
  const passives = computePassiveBonuses(state, catalog);

  const equippedIds = new Set(Object.values(state.player.equip).filter((x): x is string => Boolean(x)));
  const bagBox = state.containers.bag ?? { items: {}, capacity: passives.bagCapacity };
  const bagItems = projectContainerItems(bagBox.items, state, equippedIds, catalog);
  const used = bagItems.reduce((sum, i) => sum + i.count, 0);

  const bigBoxBldId = catalog.initialLoadout.bigBoxBuildingId;
  const bigBoxOwned = bigBoxBldId ? Boolean(state.buildings[bigBoxBldId]?.owned) : true;
  const bigBoxRaw = state.containers.bigBox ?? { items: {}, capacity: passives.bigBoxCapacity };
  const bigBoxItems = projectContainerItems(bigBoxRaw.items, state, equippedIds, catalog);
  const bigBoxUsed = bigBoxItems.reduce((sum, i) => sum + i.count, 0);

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
      const prereqLabel = def.building && !state.buildings[def.building]?.owned
        ? `需先建造 ${catalog.getBuilding(def.building)?.name ?? def.building}`
        : def.science && !state.player.skills[def.science]
          ? `需先研发 ${catalog.getScience(def.science)?.name ?? def.science}`
          : undefined;
      return {
        buildingId,
        name: def.name,
        desc: def.desc ?? '',
        timeNeed: def.timeNeed ?? 4,
        requirements: mapReqList(state, req, catalog),
        owned: bState.owned,
        level: bState.level,
        unlocked,
        canBuild: unlocked && hasRequiredItems(state, req),
        ...(prereqLabel ? { prereqLabel } : {}),
      };
    })
    .filter((b): b is CampBuildingView => b !== null);

  const allPlaces: PlaceView[] = catalog.listPlaceIds().map((placeId) => {
    const def = catalog.getPlace(placeId)!;
    const unlocked = isPlaceUnlocked(state, def);
    const visited = state.places[placeId]?.visited ?? false;
    return {
      placeId,
      name: def.name,
      visited,
      unlocked,
      isNew: unlocked && !visited,
      timeNeed: def.timeNeed ?? 1,
      resourceSummary: computePlaceResourceSummary(def, catalog),
      isDungeonEntry: def.entry === 'dungeon',
    };
  });

  const unlockedPlaces = allPlaces.filter((p) => p.unlocked);

  const buildStationList = (station: 'make' | 'alchemy' | 'magic'): StudioRecipeView[] =>
    catalog.listRecipeIds(station).map((id) => {
      const def = catalog.getRecipe(station, id);
      const req = def?.require ?? {};
      const scienceOk = !def?.science || Boolean(state.player.skills[def.science]);
      const eventOk = !def?.event || Boolean(state.events[def.event]?.experienced);
      const unlocked = scienceOk && eventOk;
      const matsOk = hasRequiredItems(state, req);
      return {
        id,
        name: catalog.getItem(id)?.name ?? id,
        station,
        requirements: mapReqList(state, req, catalog),
        timeCostHours: Math.max(0.1, Math.round((def?.timeNeed ?? 1) * passives.makeSpeedMul * 100) / 100),
        unlocked,
        canExecute: unlocked && matsOk,
        disabledReason: !scienceOk ? '需解锁前置科技' : !eventOk ? '需完成前置事件' : !matsOk ? '材料不足' : undefined,
        command: { type: 'CRAFT_ITEM', station, recipeId: id, count: 1 },
      };
    });

  const scienceList: StudioRecipeView[] = catalog.listScienceIds().map((id) => {
    const def = catalog.getScience(id);
    const req = def?.require ?? {};
    const completed = Boolean(state.player.skills[id]);
    const sciOk = !def?.science || Boolean(state.player.skills[def.science]);
    const bldOk = !def?.building || Boolean(state.buildings[def.building]?.owned);
    const unlocked = sciOk && bldOk;
    const matsOk = hasRequiredItems(state, req);
    return {
      id,
      name: def?.name ?? catalog.getItem(id)?.name ?? id,
      station: 'science',
      requirements: mapReqList(state, req, catalog),
      timeCostHours: def?.timeNeed ?? 2,
      unlocked,
      completed,
      canExecute: !completed && unlocked && matsOk,
      disabledReason: completed ? '已研发' : !bldOk ? '需建造前置建筑' : !sciOk ? '需前置科技' : !matsOk ? '材料不足' : undefined,
      command: { type: 'RESEARCH_SCIENCE', scienceId: id },
    };
  });

  const cookList: StudioRecipeView[] = catalog.getCookRecipes().map((r) => {
    const req: Record<string, number> = {};
    for (const ing of r.require) req[ing] = (req[ing] ?? 0) + 1;
    const matsOk = hasRequiredItems(state, req);
    return {
      id: r.name,
      name: catalog.getItem(r.name)?.name ?? r.name,
      station: 'cook',
      requirements: mapReqList(state, req, catalog),
      timeCostHours: catalog.balance.COOK_TIME_NEED,
      unlocked: true,
      canExecute: matsOk,
      disabledReason: matsOk ? undefined : '食材不足',
      command: { type: 'COOK_RECIPE', outputItemId: r.name },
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
      const canResolve = !experienced && unlocked && hasRequiredItems(state, wantMap);
      return {
        eventId,
        name: def.name,
        desc: def.desc ?? '',
        want: mapReqList(state, wantMap, catalog),
        experienced,
        unlocked,
        canResolve,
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
    availableActions.push(
      { id: 'combat-attack', label: '武器攻击', command: { type: 'COMBAT_ACTION', action: 'attack' }, enabled: true },
      { id: 'combat-flee', label: '逃跑 (1h)', command: { type: 'COMBAT_ACTION', action: 'flee' }, enabled: true, timeCostHours: 1 }
    );
  } else if (inDungeon) {
    availableActions.push(
      { id: 'dng-room', label: `探索第 ${state.dungeon.stairCount} 层下一房间`, command: { type: 'DUNGEON_STEP', action: 'next_room' }, enabled: true, timeCostHours: 0.5 },
      { id: 'dng-stair', label: `下潜至第 ${state.dungeon.stairCount + 1} 层`, command: { type: 'DUNGEON_STEP', action: 'next_stair' }, enabled: state.dungeon.stairCount < maxFloor, timeCostHours: 1 },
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
      subLabel: '回复体力、生命与理智',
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

  return {
    dead: state.dead,
    deathCause: state.deathCause,
    generation: state.generation,
    clock: { day: state.time.day, hour: state.time.hour, season: state.season, isNight: night, envTemp, bodyTemp, tempStatus },
    player: { vitals: state.player.vitals, maxVital: catalog.balance.MAX_STATE, equip: state.player.equip, durable: state.player.durable },
    scene: { current: state.scene.current, placeId: state.scene.placeId, placeName },
    camp,
    bag: { used, capacity: passives.bagCapacity, items: bagItems },
    bigBox: { owned: bigBoxOwned, used: bigBoxUsed, capacity: passives.bigBoxCapacity, items: bigBoxItems },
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
    battle: state.battle.active ? state.battle : null,
  };
}
