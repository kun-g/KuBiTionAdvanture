import type { DomainEvent, EquipSlot, ImprovisedOutcomePayload } from '@kubition/domain';

export type GameCommand =
  | { readonly type: 'TRAVEL_TO'; readonly placeId: string }
  | { readonly type: 'RETURN_HOME' }
  | { readonly type: 'COLLECT_RESOURCE'; readonly placeId: string; readonly resourceId: string; readonly times?: number }
  | { readonly type: 'CRAFT_ITEM'; readonly station: 'make' | 'alchemy' | 'magic'; readonly recipeId: string; readonly count?: number; readonly catalystItemId?: string }
  | { readonly type: 'IDENTIFY_ITEM'; readonly itemId: string }
  | { readonly type: 'COOK_RECIPE'; readonly outputItemId: string; readonly count?: number; readonly recipeIndex?: number }
  | { readonly type: 'RESEARCH_SCIENCE'; readonly scienceId: string }
  | { readonly type: 'LEARN_SKILL'; readonly skillId: string }
  | { readonly type: 'BUILD_OR_UPGRADE'; readonly buildingId: string }
  | { readonly type: 'UPGRADE_BUILDING_CHAIN'; readonly chainId: string; readonly upgradeId: string }
  | { readonly type: 'PLANT_CROP'; readonly cropId: string }
  | { readonly type: 'HARVEST_CROP'; readonly slotId: string }
  | { readonly type: 'SET_TRAP'; readonly trapId: string }
  | { readonly type: 'HARVEST_TRAP'; readonly slotId: string }
  | { readonly type: 'REMOVE_TRAP'; readonly slotId: string }
  | { readonly type: 'START_BREWING'; readonly recipeId: string }
  | { readonly type: 'HARVEST_BREWING'; readonly slotId: string }
  | { readonly type: 'DRAW_WELL_WATER'; readonly amount?: number }
  | { readonly type: 'USE_TOILET'; readonly action: 'excrete' | 'shower' }
  | { readonly type: 'TRADE'; readonly tradeId: string; readonly count?: number; readonly payItemId?: string }
  | { readonly type: 'EXECUTE_BARTER'; readonly tradeId: string; readonly count: number; readonly offerItems: Readonly<Record<string, number>> }
  | { readonly type: 'FEED_TRAMP'; readonly foodItemId: string }
  | { readonly type: 'TRIGGER_TOWN_EVENT' }
  | { readonly type: 'USE_ITEM'; readonly itemId: string }
  | { readonly type: 'EQUIP_ITEM'; readonly itemId: string }
  | { readonly type: 'UNEQUIP_SLOT'; readonly slot: EquipSlot }
  | { readonly type: 'TRANSFER_ITEM'; readonly fromBox: 'bag' | 'bigBox'; readonly toBox: 'bag' | 'bigBox'; readonly itemId: string; readonly count: number | 'all' }
  | { readonly type: 'TRANSFER_MATERIALS_TO_BOX' }
  | { readonly type: 'TRANSFER_ALL_TO_BOX' }
  | { readonly type: 'SORT_CONTAINER'; readonly boxId: 'bag' | 'bigBox' }
  | { readonly type: 'SLEEP'; readonly hours: number }
  | { readonly type: 'START_COMBAT'; readonly monsterId: string; readonly forcedPrefixId?: string | null }
  | { readonly type: 'COMBAT_ACTION'; readonly action: 'attack' | 'flee' | 'use_item'; readonly itemId?: string; readonly weaponId?: string }
  | { readonly type: 'CHOOSE_FACTION'; readonly factionId: string }
  | { readonly type: 'SET_QUICK_WEAPONS'; readonly weaponIds: readonly string[] }
  | { readonly type: 'ATTEMPT_THEFT' }
  | { readonly type: 'TOGGLE_SECURITY_ITEM'; readonly itemId: string }
  | { readonly type: 'TAKE_GROUND_LOOT'; readonly itemId: string | 'all'; readonly count?: number | 'all' }
  | { readonly type: 'DROP_BAG_ITEM'; readonly itemId: string; readonly count?: number | 'all' }
  | { readonly type: 'SCAVENGE'; readonly placeId: string }
  | { readonly type: 'HUNT'; readonly placeId: string }
  | { readonly type: 'DUNGEON_STEP'; readonly action: 'enter' | 'next_room' | 'next_stair' | 'leave' | 'boss' }
  | { readonly type: 'RESOLVE_EVENT'; readonly eventId: string }
  | { readonly type: 'APPLY_IMPROVISED_OUTCOME'; readonly payload: ImprovisedOutcomePayload }
  | { readonly type: 'REINCARNATE'; readonly keepItemIds?: readonly string[]; readonly keepSkillIds?: readonly string[] };

export interface CommandResult {
  readonly ok: boolean;
  readonly events: readonly DomainEvent[];
  readonly errorCode?: string;
}
