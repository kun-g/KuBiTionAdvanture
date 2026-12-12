import {
  advanceTime,
  applyImprovisedOutcome,
  buildOrUpgrade,
  collectResource,
  scavengeAtPlace,
  huntAtPlace,
  cookRecipe,
  craftItem,
  createInitialWorldState,
  createSeededRng,
  drawWellWater,
  equipItem,
  executeBarterTrade,
  executeTrade,
  feedTramp,
  harvestBrewing,
  harvestCrop,
  harvestTrap,
  identifyItemAtScienceTable,
  removeTrap,
  isPlaceUnlocked,
  learnSkill,
  chooseFaction,
  setQuickWeapons,
  attemptTheft,
  toggleSecurityItem,
  computeTravelTime,
  takeGroundLoot,
  dropBagItem,
  normalizeWorldState,
  plantCrop,
  reincarnateWorld,
  researchScience,
  resolveCombatAction,
  resolveRemixItemToken,
  resolveWorldEvent,
  setTrap,
  sleepAtCamp,
  sortContainer,
  startBrewing,
  startCombat,
  stepDungeon,
  transferItem,
  transferMaterialsToBigBox,
  transferAllUnequippedToBigBox,
  triggerTownEvent,
  unequipSlot,
  upgradeBuildingChain,
  useConsumableItem,
  useToilet,
  type DomainEvent,
  type WorldMode,
  type WorldState,
} from '@kubition/domain';
import type { CommandResult, GameCommand } from './commands.js';
import type { ContentCatalogPort } from './ports/content-catalog.js';
import { projectViewModel, type GameViewModel } from './view-model.js';

export type EngineListener = (vm: GameViewModel, events: readonly DomainEvent[], command?: GameCommand) => void;

export interface GameEngine {
  getState(): Readonly<WorldState>;
  getCatalog(): ContentCatalogPort;
  getViewModel(): GameViewModel;
  dispatch(command: GameCommand): CommandResult;
  loadState(state: WorldState): void;
  subscribe(listener: EngineListener): () => void;
}

export function createGameEngine(options: {
  readonly catalog: ContentCatalogPort;
  readonly seed?: number;
  readonly worldMode?: WorldMode;
  readonly initialState?: WorldState;
}): GameEngine {
  const { catalog } = options;
  let state: WorldState = normalizeWorldState(
    options.initialState ??
      createInitialWorldState(
        options.seed ?? 1,
        catalog,
        options.worldMode ? { worldMode: options.worldMode } : undefined
      ),
    catalog
  );
  const listeners = new Set<EngineListener>();

  function emit(events: readonly DomainEvent[], command?: GameCommand): void {
    if (listeners.size === 0) return;
    const vm = projectViewModel(state, catalog);
    for (const fn of [...listeners]) {
      fn(vm, events, command);
    }
  }

  function reject(command: GameCommand, errorCode: string, extraEvents: readonly DomainEvent[] = []): CommandResult {
    const events: DomainEvent[] = [...extraEvents, { type: 'ACTION_REJECTED', commandType: command.type, reasonCode: errorCode }];
    emit(events, command);
    return { ok: false, events, errorCode };
  }

  return {
    getState: () => state,
    getCatalog: () => catalog,
    getViewModel: () => projectViewModel(state, catalog),

    loadState(nextState: WorldState): void {
      state = normalizeWorldState(nextState, catalog);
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
        return reject(command, 'PLAYER_DEAD');
      }

      const rng = createSeededRng(state.rngState);
      const initialRngCursor = rng.getState();
      let nextState = state;
      let events: DomainEvent[] = [];

      switch (command.type) {
        case 'REINCARNATE': {
          const res = reincarnateWorld(state, catalog, {
            ...(command.keepItemIds ? { keepItemIds: command.keepItemIds } : {}),
            ...(command.keepSkillIds ? { keepSkillIds: command.keepSkillIds } : {}),
          });
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'RETURN_HOME': {
          const from = state.scene.current;
          const prevPlaceId = state.scene.placeId;
          const discarded = state.groundLoot && Object.keys(state.groundLoot).length > 0 ? state.groundLoot : null;
          const movedHome: WorldState = {
            ...state,
            groundLoot: {},
            scene: { current: 'home', placeId: null, activeEventId: null },
          };
          const baseEvents: DomainEvent[] = [];
          if (discarded) baseEvents.push({ type: 'GROUND_LOOT_CLEARED', discarded });
          baseEvents.push({ type: 'SCENE_CHANGED', from, to: 'home', placeId: null });
          if (from === 'place' && prevPlaceId) {
            const pDef = catalog.getPlace(prevPlaceId);
            const returnHours = computeTravelTime(movedHome, pDef?.timeNeed ?? catalog.balance.DEFAULT_TRAVEL_TIME ?? 1, catalog);
            const timed = advanceTime(movedHome, returnHours, catalog);
            nextState = timed.nextState;
            events = [...baseEvents, ...timed.events];
          } else {
            nextState = movedHome;
            events = baseEvents;
          }
          break;
        }
        case 'TRAVEL_TO': {
          const placeDef = catalog.getPlace(command.placeId);
          if (!placeDef) return reject(command, 'UNKNOWN_PLACE');
          if (!isPlaceUnlocked(state, placeDef)) return reject(command, 'PLACE_LOCKED');
          const from = state.scene.current;
          const discarded = state.groundLoot && Object.keys(state.groundLoot).length > 0 ? state.groundLoot : null;
          const moved: WorldState = {
            ...state,
            groundLoot: {},
            scene: { current: 'place', placeId: command.placeId, activeEventId: null },
            places: {
              ...state.places,
              [command.placeId]: {
                visited: true,
                remainingResources: state.places[command.placeId]?.remainingResources ?? {},
              },
            },
          };
          const travelHours = computeTravelTime(state, placeDef.timeNeed ?? catalog.balance.DEFAULT_TRAVEL_TIME ?? 1, catalog);
          const timed = advanceTime(moved, travelHours, catalog);
          nextState = timed.nextState;
          events = [
            ...(discarded ? [{ type: 'GROUND_LOOT_CLEARED' as const, discarded }] : []),
            { type: 'SCENE_CHANGED', from, to: 'place', placeId: command.placeId },
            ...timed.events,
          ];
          break;
        }
        case 'COLLECT_RESOURCE': {
          const res = collectResource(state, command.placeId, command.resourceId, command.times ?? 1, catalog, rng);
          if (!res.ok) return reject(command, res.errorCode ?? 'COLLECT_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'SCAVENGE': {
          const res = scavengeAtPlace(state, command.placeId, catalog, rng);
          if (!res.ok) return reject(command, res.errorCode ?? 'SCAVENGE_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'HUNT': {
          const res = huntAtPlace(state, command.placeId, catalog, rng);
          if (!res.ok) return reject(command, res.errorCode ?? 'HUNT_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'BUILD_OR_UPGRADE': {
          const res = buildOrUpgrade(state, command.buildingId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'BUILD_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'UPGRADE_BUILDING_CHAIN': {
          const res = upgradeBuildingChain(state, command.chainId, command.upgradeId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'UPGRADE_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'PLANT_CROP': {
          const res = plantCrop(state, command.cropId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'PLANT_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'HARVEST_CROP': {
          const res = harvestCrop(state, command.slotId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'HARVEST_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'SET_TRAP': {
          const res = setTrap(state, command.trapId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'TRAP_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'HARVEST_TRAP': {
          const res = harvestTrap(state, command.slotId);
          if (!res.ok) return reject(command, res.errorCode ?? 'TRAP_HARVEST_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'REMOVE_TRAP': {
          const res = removeTrap(state, command.slotId);
          if (!res.ok) return reject(command, res.errorCode ?? 'TRAP_REMOVE_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'START_BREWING': {
          const res = startBrewing(state, command.recipeId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'BREW_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'HARVEST_BREWING': {
          const res = harvestBrewing(state, command.slotId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'BREW_HARVEST_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'DRAW_WELL_WATER': {
          const res = drawWellWater(state, command.amount ?? 1, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'WELL_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'USE_TOILET': {
          const res = useToilet(state, command.action, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'TOILET_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'TRADE': {
          const res = executeTrade(state, command.tradeId, command.count ?? 1, command.payItemId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'TRADE_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'EXECUTE_BARTER': {
          const res = executeBarterTrade(state, command.tradeId, command.count, command.offerItems, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'BARTER_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'FEED_TRAMP': {
          const realFoodId = resolveRemixItemToken(state, command.foodItemId, catalog);
          const res = feedTramp(state, realFoodId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'FEED_TRAMP_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'TRIGGER_TOWN_EVENT': {
          const res = triggerTownEvent(state, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'TOWN_EVENT_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'LEARN_SKILL': {
          const res = learnSkill(state, command.skillId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'LEARN_SKILL_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'CRAFT_ITEM': {
          const realRecipeId = resolveRemixItemToken(state, command.recipeId, catalog);
          const res = craftItem(
            state,
            command.station,
            realRecipeId,
            command.count ?? 1,
            catalog,
            command.catalystItemId
          );
          if (!res.ok) return reject(command, res.errorCode ?? 'CRAFT_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'IDENTIFY_ITEM': {
          const res = identifyItemAtScienceTable(state, command.itemId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'IDENTIFY_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'COOK_RECIPE': {
          const res = cookRecipe(state, command.outputItemId, catalog, command.count ?? 1, command.recipeIndex);
          if (!res.ok) return reject(command, res.errorCode ?? 'COOK_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'RESEARCH_SCIENCE': {
          const res = researchScience(state, command.scienceId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'RESEARCH_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'USE_ITEM': {
          const res = useConsumableItem(state, command.itemId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'USE_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'EQUIP_ITEM': {
          const res = equipItem(state, command.itemId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'EQUIP_FAILED');
          nextState = res.nextState;
          break;
        }
        case 'UNEQUIP_SLOT': {
          nextState = unequipSlot(state, command.slot);
          break;
        }
        case 'TRANSFER_ITEM': {
          const res = transferItem(state, command.fromBox, command.toBox, command.itemId, command.count, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'TRANSFER_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'TRANSFER_MATERIALS_TO_BOX': {
          const res = transferMaterialsToBigBox(state, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'TRANSFER_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'TRANSFER_ALL_TO_BOX': {
          const res = transferAllUnequippedToBigBox(state, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'TRANSFER_FAILED');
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
          if (!res.ok) return reject(command, res.errorCode ?? 'SLEEP_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'START_COMBAT': {
          const res = startCombat(state, command.monsterId, catalog, rng, command.forcedPrefixId);
          if (!res.ok) return reject(command, res.errorCode ?? 'COMBAT_START_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'COMBAT_ACTION': {
          const res = resolveCombatAction(state, command.action, catalog, rng, command.itemId, command.weaponId);
          if (!res.ok) return reject(command, res.errorCode ?? 'COMBAT_ACTION_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'CHOOSE_FACTION': {
          const res = chooseFaction(state, command.factionId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'FACTION_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'SET_QUICK_WEAPONS': {
          const res = setQuickWeapons(state, command.weaponIds, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'QUICK_WEAPONS_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'ATTEMPT_THEFT': {
          const res = attemptTheft(state, catalog, rng);
          if (!res.ok) return reject(command, res.errorCode ?? 'THEFT_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'TOGGLE_SECURITY_ITEM': {
          const realSecId = resolveRemixItemToken(state, command.itemId, catalog);
          const res = toggleSecurityItem(state, realSecId, catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'SECURITY_BOX_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'TAKE_GROUND_LOOT': {
          const res = takeGroundLoot(state, command.itemId, command.count ?? 'all', catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'TAKE_LOOT_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'DROP_BAG_ITEM': {
          const res = dropBagItem(state, command.itemId, command.count ?? 'all', catalog);
          if (!res.ok) return reject(command, res.errorCode ?? 'DROP_ITEM_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'DUNGEON_STEP': {
          const res = stepDungeon(state, command.action, catalog, rng);
          if (!res.ok) return reject(command, res.errorCode ?? 'DUNGEON_FAILED');
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'RESOLVE_EVENT': {
          const res = resolveWorldEvent(state, command.eventId, catalog, rng);
          if (!res.ok) return reject(command, res.errorCode ?? 'EVENT_FAILED', res.events);
          nextState = res.nextState;
          events = res.events;
          break;
        }
        case 'APPLY_IMPROVISED_OUTCOME': {
          const res = applyImprovisedOutcome(state, command.payload, catalog, rng);
          if (!res.ok) return reject(command, res.errorCode ?? 'IMPROVISED_FAILED', res.events);
          nextState = res.nextState;
          events = res.events;
          break;
        }
      }

      if (command.type !== 'REINCARNATE' && rng.getState() !== initialRngCursor && nextState.rngState === initialRngCursor) {
        nextState = { ...nextState, rngState: rng.getState() };
      }
      state = nextState;
      emit(events, command);
      return { ok: true, events };
    },
  };
}
