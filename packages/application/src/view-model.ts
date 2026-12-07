import {
  computeEnvTemperature,
  getTotalItemCount,
  hasRequiredItems,
  isNightHour,
  type BattleState,
  type EquipSlot,
  type PlayerVitals,
  type SceneId,
  type Season,
  type WorldState,
} from '@kubition/domain';
import type { GameCommand } from './commands.js';
import type { ContentCatalogPort } from './ports/content-catalog.js';

export interface ActionView {
  readonly id: string;
  readonly label: string;
  readonly command: GameCommand;
  readonly enabled: boolean;
  readonly disabledReason?: string;
  readonly timeCostHours?: number;
}

export interface StudioRecipeView {
  readonly id: string;
  readonly name: string;
  readonly station: 'make' | 'alchemy' | 'magic' | 'science' | 'cook';
  readonly requirements: ReadonlyArray<{ readonly itemId: string; readonly name: string; readonly need: number; readonly have: number }>;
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
  readonly want: ReadonlyArray<{ readonly itemId: string; readonly name: string; readonly need: number; readonly have: number }>;
  readonly experienced: boolean;
  readonly unlocked: boolean;
  readonly canResolve: boolean;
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
  readonly camp: ReadonlyArray<{
    readonly buildingId: string;
    readonly name: string;
    readonly owned: boolean;
    readonly level: number;
    readonly canBuild: boolean;
  }>;
  readonly bag: {
    readonly used: number;
    readonly capacity: number;
    readonly items: ReadonlyArray<{ readonly itemId: string; readonly name: string; readonly count: number; readonly canUse: boolean; readonly restoreTags: readonly ('nutrition' | 'hydration' | 'hp' | 'san')[] }>;
  };
  readonly places: ReadonlyArray<{ readonly placeId: string; readonly name: string; readonly visited: boolean }>;
  readonly dungeon: {
    readonly active: boolean;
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
  readonly availableActions: readonly ActionView[];
  readonly battle: BattleState | null;
}

function mapReqList(state: WorldState, req: Readonly<Record<string, number>>, catalog: ContentCatalogPort) {
  return Object.entries(req).map(([itemId, need]) => ({
    itemId,
    name: catalog.getItem(itemId)?.name ?? itemId,
    need,
    have: getTotalItemCount(state, itemId),
  }));
}

export function projectViewModel(state: WorldState, catalog: ContentCatalogPort): GameViewModel {
  const night = isNightHour(state.time.hour, catalog);
  const envTemp = computeEnvTemperature(state.season, night);

  const bagBox = state.containers.bag ?? { items: {}, capacity: 12 };
  const bagItems = Object.entries(bagBox.items)
    .filter(([, count]) => count > 0)
    .map(([itemId, count]) => {
      const def = catalog.getItem(itemId);
      const restoreTags: Array<'nutrition' | 'hydration' | 'hp' | 'san'> = [];
      if ((def?.effect?.full ?? 0) > 0 || def?.type === 'food' || def?.type === 'cooked') restoreTags.push('nutrition');
      if ((def?.effect?.moist ?? 0) > 0) restoreTags.push('hydration');
      if ((def?.effect?.hp ?? 0) > 0) restoreTags.push('hp');
      if ((def?.effect?.san ?? 0) > 0) restoreTags.push('san');
      return {
        itemId,
        name: def?.name ?? itemId,
        count,
        canUse: Boolean(def?.canUse || restoreTags.length > 0),
        restoreTags,
      };
    });

  const used = bagItems.reduce((sum, i) => sum + i.count, 0);

  const camp = catalog.listBuildingIds().map((buildingId) => {
    const def = catalog.getBuilding(buildingId);
    const bState = state.buildings[buildingId] ?? { owned: false, level: 0 };
    return {
      buildingId,
      name: def?.name ?? buildingId,
      owned: bState.owned,
      level: bState.level,
      canBuild: hasRequiredItems(state, def?.require ?? {}),
    };
  });

  const places = catalog.listPlaceIds().map((placeId) => {
    const def = catalog.getPlace(placeId);
    return {
      placeId,
      name: def?.name ?? placeId,
      visited: state.places[placeId]?.visited ?? false,
    };
  });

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
        timeCostHours: def?.timeNeed ?? 1,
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

  const events: WorldEventView[] = catalog.listEventIds().map((eventId) => {
    const def = catalog.getEvent(eventId)!;
    const experienced = Boolean(state.events[eventId]?.experienced);
    const unlocked = !def.event || Boolean(state.events[def.event]?.experienced);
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
  });

  const maxFloor = catalog.listDungeonFloors().length || 16;
  const inDungeon = state.scene.current === 'dungeon';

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
  } else {
    availableActions.push(
      { id: 'sleep-6', label: '营地休息 (6h)', command: { type: 'SLEEP', hours: 6 }, enabled: true, timeCostHours: 6 },
      { id: 'dng-enter', label: `进入古老地牢 (最深 ${state.dungeon.deepest}/${maxFloor} 层)`, command: { type: 'DUNGEON_STEP', action: 'enter' }, enabled: true },
      ...(catalog.initialLoadout.defaultPatrolMonsterId
        ? [{ id: 'patrol-combat', label: '主动巡逻（触发遭遇战）', command: { type: 'START_COMBAT' as const, monsterId: catalog.initialLoadout.defaultPatrolMonsterId }, enabled: true }]
        : [])
    );
    const activePlaceId = state.scene.placeId ?? catalog.initialLoadout.defaultExplorePlaceId ?? catalog.listPlaceIds()[0] ?? '';
    const placeDef = catalog.getPlace(activePlaceId);
    if (placeDef?.resource) {
      for (const [resourceId, res] of Object.entries(placeDef.resource)) {
        const remain = state.places[activePlaceId]?.remainingResources[resourceId] ?? 0;
        const psNeed = res.require?.ps ?? 0;
        const enabled = remain > 0 && state.player.vitals.ps >= psNeed;
        availableActions.push({
          id: `collect-${activePlaceId}-${resourceId}`,
          label: `${placeDef.name} · ${res.name} (${res.timeNeed}h)`,
          command: { type: 'COLLECT_RESOURCE', placeId: activePlaceId, resourceId, times: 1 },
          enabled,
          disabledReason: remain <= 0 ? '已采空' : state.player.vitals.ps < psNeed ? '体力不足' : undefined,
          timeCostHours: res.timeNeed,
        });
      }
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
    clock: { day: state.time.day, hour: state.time.hour, season: state.season, isNight: night, envTemp },
    player: { vitals: state.player.vitals, maxVital: catalog.balance.MAX_STATE, equip: state.player.equip, durable: state.player.durable },
    scene: { current: state.scene.current, placeId: state.scene.placeId, placeName },
    camp,
    bag: { used, capacity: bagBox.capacity, items: bagItems },
    places,
    dungeon: {
      active: inDungeon,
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
    availableActions,
    battle: state.battle.active ? state.battle : null,
  };
}
