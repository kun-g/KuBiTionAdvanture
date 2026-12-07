import {
  advanceTime,
  buildOrUpgrade,
  collectResource,
  cookRecipe,
  craftItem,
  createInitialWorldState,
  createSeededRng,
  equipItem,
  isPlaceUnlocked,
  reincarnateWorld,
  researchScience,
  resolveCombatAction,
  resolveWorldEvent,
  sleepAtCamp,
  sortContainer,
  startCombat,
  stepDungeon,
  transferItem,
  transferMaterialsToBigBox,
  unequipSlot,
  useConsumableItem,
  type DomainEvent,
  type WorldState,
} from '@kubition/domain';
import type { CommandResult, GameCommand } from './commands.js';
import type { ContentCatalogPort } from './ports/content-catalog.js';
import { projectViewModel, type GameViewModel } from './view-model.js';

export type EngineListener = (vm: GameViewModel, events: readonly DomainEvent[]) => void;

export interface GameEngine {
  getState(): Readonly<WorldState>;
  getViewModel(): GameViewModel;
  dispatch(command: GameCommand): CommandResult;
  loadState(state: WorldState): void;
  subscribe(listener: EngineListener): () => void;
}

export function createGameEngine(options: {
  readonly catalog: ContentCatalogPort;
  readonly seed?: number;
  readonly initialState?: WorldState;
}): GameEngine {
  const { catalog } = options;
  let state: WorldState = options.initialState ?? createInitialWorldState(options.seed ?? 1, catalog);
  const listeners = new Set<EngineListener>();

  function emit(events: readonly DomainEvent[]): void {
    const vm = projectViewModel(state, catalog);
    for (const fn of [...listeners]) {
      fn(vm, events);
    }
  }

  function reject(commandType: GameCommand['type'], errorCode: string): CommandResult {
    const events: DomainEvent[] = [{ type: 'ACTION_REJECTED', commandType, reasonCode: errorCode }];
    emit(events);
    return { ok: false, events, errorCode };
  }

  return {
    getState: () => state,
    getViewModel: () => projectViewModel(state, catalog),

    loadState(nextState: WorldState): void {
      state = nextState;
      emit([]);
    },

    subscribe(listener: EngineListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    dispatch(command: GameCommand): CommandResult {
      if (state.dead && command.type !== 'REINCARNATE') {
        return reject(command.type, 'PLAYER_DEAD');
      }

      const rng = createSeededRng(state.rngState);
      let nextState = state;
      let events: DomainEvent[] = [];

      switch (command.type) {
        case 'REINCARNATE': {
          const res = reincarnateWorld(state, catalog);
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'RETURN_HOME': {
          const from = state.scene.current;
          nextState = { ...state, scene: { current: 'home', placeId: null, activeEventId: null } };
          events = [{ type: 'SCENE_CHANGED', from, to: 'home', placeId: null }];
          break;
        }
        case 'TRAVEL_TO': {
          const placeDef = catalog.getPlace(command.placeId);
          if (!placeDef) return reject(command.type, 'UNKNOWN_PLACE');
          if (!isPlaceUnlocked(state, placeDef)) return reject(command.type, 'PLACE_LOCKED');
          const from = state.scene.current;
          const moved: WorldState = {
            ...state,
            scene: { current: 'place', placeId: command.placeId, activeEventId: null },
            places: {
              ...state.places,
              [command.placeId]: {
                visited: true,
                remainingResources: state.places[command.placeId]?.remainingResources ?? {},
              },
            },
          };
          const timed = advanceTime(moved, placeDef.timeNeed ?? 1, catalog);
          nextState = timed.nextState;
          events = [{ type: 'SCENE_CHANGED', from, to: 'place', placeId: command.placeId }, ...timed.events];
          break;
        }
        case 'COLLECT_RESOURCE': {
          const res = collectResource(state, command.placeId, command.resourceId, command.times ?? 1, catalog, rng);
          if (!res.ok) return reject(command.type, res.errorCode ?? 'COLLECT_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'BUILD_OR_UPGRADE': {
          const res = buildOrUpgrade(state, command.buildingId, catalog);
          if (!res.ok) return reject(command.type, res.errorCode ?? 'BUILD_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'CRAFT_ITEM': {
          const res = craftItem(state, command.station, command.recipeId, command.count ?? 1, catalog);
          if (!res.ok) return reject(command.type, res.errorCode ?? 'CRAFT_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'COOK_RECIPE': {
          const res = cookRecipe(state, command.outputItemId, catalog);
          if (!res.ok) return reject(command.type, res.errorCode ?? 'COOK_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'RESEARCH_SCIENCE': {
          const res = researchScience(state, command.scienceId, catalog);
          if (!res.ok) return reject(command.type, res.errorCode ?? 'RESEARCH_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'USE_ITEM': {
          const res = useConsumableItem(state, command.itemId, catalog);
          if (!res.ok) return reject(command.type, res.errorCode ?? 'USE_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'EQUIP_ITEM': {
          const res = equipItem(state, command.itemId, catalog);
          if (!res.ok) return reject(command.type, res.errorCode ?? 'EQUIP_FAILED');
          nextState = res.nextState;
          break;
        }
        case 'UNEQUIP_SLOT': {
          nextState = unequipSlot(state, command.slot);
          break;
        }
        case 'TRANSFER_ITEM': {
          const res = transferItem(state, command.fromBox, command.toBox, command.itemId, command.count, catalog);
          if (!res.ok) return reject(command.type, res.errorCode ?? 'TRANSFER_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'TRANSFER_MATERIALS_TO_BOX': {
          const res = transferMaterialsToBigBox(state, catalog);
          if (!res.ok) return reject(command.type, res.errorCode ?? 'TRANSFER_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'SORT_CONTAINER': {
          nextState = sortContainer(state, command.boxId, catalog);
          break;
        }
        case 'SLEEP': {
          const res = sleepAtCamp(state, command.hours, catalog);
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'START_COMBAT': {
          const res = startCombat(state, command.monsterId, catalog, rng, command.forcedPrefixId);
          if (!res.ok) return reject(command.type, res.errorCode ?? 'COMBAT_START_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'COMBAT_ACTION': {
          const res = resolveCombatAction(state, command.action, catalog, rng);
          if (!res.ok) return reject(command.type, res.errorCode ?? 'COMBAT_ACTION_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'DUNGEON_STEP': {
          const res = stepDungeon(state, command.action, catalog, rng);
          if (!res.ok) return reject(command.type, res.errorCode ?? 'DUNGEON_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'RESOLVE_EVENT': {
          const res = resolveWorldEvent(state, command.eventId, catalog);
          if (!res.ok) return reject(command.type, res.errorCode ?? 'EVENT_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
      }

      state = nextState;
      emit(events);
      return { ok: true, events };
    },
  };
}
