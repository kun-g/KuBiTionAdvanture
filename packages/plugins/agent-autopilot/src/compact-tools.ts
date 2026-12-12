import type { AgentToolJsonSchema, AgentToolSpec } from './tools.js';

export type ToolProfile = 'compact' | 'granular' | 'codeact';

function makeCompactTool(
  name: string,
  description: string,
  properties: AgentToolJsonSchema['properties'],
  required: readonly string[] = [],
  readOnly = false
): AgentToolSpec {
  const parameters: Record<string, string> = {};
  for (const [k, v] of Object.entries(properties)) {
    parameters[k] = v.enum ? v.enum.join('|') : v.type;
  }
  return {
    name,
    description,
    readOnly,
    parameters,
    inputSchema: {
      type: 'object',
      properties,
      ...(required.length > 0 ? { required } : {}),
    },
  };
}

/** 9 high-cohesion semantically aggregated tools (default `compact` profile, ~70% fewer schema tokens than granular tools). */
export const COMPACT_TOOL_SPECS: readonly AgentToolSpec[] = [
  makeCompactTool(
    'query',
    'Read-only lookup: state, storage, recipes, tech_skills, places, facilities (unbuiltBuildings, 5 upgrade chains, farmCrops, traps, brewing).',
    {
      scope: { type: 'string', enum: ['state', 'storage', 'recipes', 'tech_skills', 'places', 'facilities'] },
      station: { type: 'string', enum: ['all', 'make', 'cook', 'alchemy', 'magic'] },
      craftableOnly: { type: 'boolean' },
    },
    ['scope'],
    true
  ),
  makeCompactTool(
    'explore',
    'Travel, return_home, collect, scavenge, hunt, take_loot (placeId defaults to current wilderness place when omitted).',
    {
      action: { type: 'string', enum: ['travel', 'return_home', 'collect', 'scavenge', 'hunt', 'take_loot'] },
      placeId: { type: 'string' },
      resourceId: { type: 'string' },
      times: { type: 'number' },
      itemId: { type: 'string' },
      count: { type: 'number' },
    },
    ['action']
  ),
  makeCompactTool(
    'craft_or_cook',
    'Craft or cook at camp stations (optional catalystItemId for Remix affix forging).',
    {
      station: { type: 'string', enum: ['make', 'cook', 'alchemy', 'magic'] },
      recipeId: { type: 'string' },
      count: { type: 'number' },
      recipeIndex: { type: 'number' },
      catalystItemId: { type: 'string' },
    },
    ['station', 'recipeId']
  ),
  makeCompactTool(
    'camp_facility',
    'Build one-time building, upgrade 5 facility chains (sleepPlace/cooker/bigBox/well/toilet), farm/trap/brew, draw_water, toilet, sleep.',
    {
      action: {
        type: 'string',
        enum: ['build', 'upgrade', 'plant', 'harvest_crop', 'set_trap', 'harvest_trap', 'remove_trap', 'brew', 'harvest_brew', 'draw_water', 'toilet', 'sleep'],
      },
      buildingId: { type: 'string' },
      chainId: { type: 'string' },
      upgradeId: { type: 'string' },
      cropId: { type: 'string' },
      trapId: { type: 'string' },
      recipeId: { type: 'string' },
      slotId: { type: 'string' },
      amount: { type: 'number' },
      toiletAction: { type: 'string', enum: ['excrete', 'shower'] },
      hours: { type: 'number' },
    },
    ['action']
  ),
  makeCompactTool(
    'inventory',
    'Use (supports count >= 1), equip/unequip, drop, transfer, store, sort, security, quick weapons.',
    {
      action: {
        type: 'string',
        enum: ['use', 'equip', 'unequip', 'drop', 'transfer', 'store_materials', 'store_all', 'sort', 'toggle_security', 'set_quick_weapons'],
      },
      itemId: { type: 'string' },
      slot: { type: 'string', enum: ['weapon', 'head', 'body', 'hand', 'foot', 'neck'] },
      fromBox: { type: 'string', enum: ['bag', 'bigBox'] },
      toBox: { type: 'string', enum: ['bag', 'bigBox'] },
      boxId: { type: 'string', enum: ['bag', 'bigBox'] },
      count: { type: 'number' },
      weaponIds: { type: 'array', items: { type: 'string' } },
    },
    ['action']
  ),
  makeCompactTool(
    'social_event',
    'Trade/barter, feed_tramp, town_event, resolve_event, faction, theft.',
    {
      action: { type: 'string', enum: ['trade', 'barter', 'feed_tramp', 'town_event', 'resolve_event', 'choose_faction', 'theft'] },
      tradeId: { type: 'string' },
      count: { type: 'number' },
      payItemId: { type: 'string' },
      offerItems: { type: 'object', additionalProperties: { type: 'number' } },
      foodItemId: { type: 'string' },
      eventId: { type: 'string' },
      factionId: { type: 'string' },
    },
    ['action']
  ),
  makeCompactTool(
    'progression',
    'Research science, identify_item (Remix potion assay), learn skill, or reincarnate.',
    {
      action: { type: 'string', enum: ['research_science', 'identify_item', 'learn_skill', 'reincarnate'] },
      scienceId: { type: 'string' },
      itemId: { type: 'string' },
      skillId: { type: 'string' },
      keepItemIds: { type: 'array', items: { type: 'string' } },
      keepSkillIds: { type: 'array', items: { type: 'string' } },
    },
    ['action']
  ),
  makeCompactTool(
    'combat',
    'Start combat or attack/flee/use_item.',
    {
      action: { type: 'string', enum: ['start', 'attack', 'flee', 'use_item'] },
      monsterId: { type: 'string' },
      itemId: { type: 'string' },
      weaponId: { type: 'string' },
    },
    ['action']
  ),
  makeCompactTool(
    'dungeon',
    'Dungeon: enter, next_room, next_stair, leave, boss.',
    {
      action: { type: 'string', enum: ['enter', 'next_room', 'next_stair', 'leave', 'boss'] },
    },
    ['action']
  ),
];

export const COMPACT_TOOL_NAMES = new Set<string>(COMPACT_TOOL_SPECS.map((t) => t.name));

/** Compact TypeScript SDK cheatsheet injected into System Prompt when `toolProfile === 'codeact'`. */
export const CODEACT_GAME_SDK_CHEATSHEET = `
[CodeAct Sandbox SDK Cheatsheet]
Inside run_script / skills, write async JS using ONLY the injected \`game\` object + \`log(...args)\` + \`args\`:
  await game.getState() // -> HotObservation
  await game.query('get_state' | 'inspect_storage' | 'list_recipes' | 'list_tech_and_skills' | 'list_places' | 'list_facilities', args?)
  await game.call(toolName, args) // supports BOTH 9 compact tools & granular tools:
    - Compact:
      game.call('query', { scope: 'state'|'storage'|'recipes'|'tech_skills'|'places'|'facilities', station?, craftableOnly? })
      game.call('explore', { action: 'travel'|'return_home'|'collect'|'scavenge'|'hunt'|'take_loot', placeId?, resourceId?, times?, itemId?, count? })
      game.call('craft_or_cook', { station: 'make'|'cook'|'alchemy'|'magic', recipeId, count?, catalystItemId? })
      game.call('camp_facility', { action: 'build'|'upgrade'|'plant'|'harvest_crop'|'set_trap'|'harvest_trap'|'remove_trap'|'brew'|'harvest_brew'|'draw_water'|'toilet'|'sleep', buildingId?, chainId?, upgradeId?, cropId?, ... })
      game.call('inventory', { action: 'use'|'equip'|'unequip'|'drop'|'transfer'|'store_materials'|'store_all'|'sort'|'toggle_security'|'set_quick_weapons', itemId?, count?, ... })
      game.call('social_event', { action: 'trade'|'barter'|'feed_tramp'|'town_event'|'resolve_event'|'choose_faction'|'theft', ... })
      game.call('progression', { action: 'research_science'|'identify_item'|'learn_skill'|'reincarnate', scienceId?, itemId?, skillId?, ... })
      game.call('combat', { action: 'start'|'attack'|'flee'|'use_item', ... })
      game.call('dungeon', { action: 'enter'|'next_room'|'next_stair'|'leave'|'boss' })
    - Granular aliases also work: 'travel', 'return_home', 'collect', 'craft', 'cook', 'identify_item', 'sleep', 'use_item', 'equip_item', 'build', 'upgrade_building_chain', 'plant_crop', 'list_facilities', 'learn_skill', 'research_science', 'combat_action', 'dungeon_step', etc.
  await game.runSkill(name, args?) // compose saved Voyager skills (max depth 4)
`.trim();

export interface CompactRouteResolution {
  readonly ok: boolean;
  readonly targetTool?: string;
  readonly targetArgs?: Record<string, unknown>;
  readonly errorReason?: string;
}

/** Routes any of the 9 compact semantic tools to its underlying granular tool + validated args. */
export function resolveCompactToolCall(
  toolName: string,
  args: Record<string, unknown>
): CompactRouteResolution | null {
  if (!COMPACT_TOOL_NAMES.has(toolName)) return null;

  if (toolName === 'query') {
    const scope = String(args.scope ?? '');
    const map: Record<string, string> = {
      state: 'get_state',
      storage: 'inspect_storage',
      recipes: 'list_recipes',
      tech_skills: 'list_tech_and_skills',
      places: 'list_places',
      facilities: 'list_facilities',
    };
    const target = map[scope];
    if (!target) {
      return {
        ok: false,
        errorReason: `query 参数 scope 无效（收到 "${scope}"，可选：state|storage|recipes|tech_skills|places|facilities）`,
      };
    }
    return { ok: true, targetTool: target, targetArgs: args };
  }

  if (toolName === 'explore') {
    const action = String(args.action ?? '');
    const map: Record<string, string> = {
      travel: 'travel',
      return_home: 'return_home',
      collect: 'collect',
      scavenge: 'scavenge',
      hunt: 'hunt',
      take_loot: 'take_ground_loot',
    };
    const target = map[action];
    if (!target) {
      return { ok: false, errorReason: `explore 参数 action 无效（收到 "${action}"，可选：travel|return_home|collect|scavenge|hunt|take_loot）` };
    }
    return { ok: true, targetTool: target, targetArgs: args };
  }

  if (toolName === 'craft_or_cook') {
    const station = String(args.station ?? '');
    if (!['make', 'cook', 'alchemy', 'magic'].includes(station)) {
      return { ok: false, errorReason: `craft_or_cook 参数 station 无效（收到 "${station}"，可选：make|cook|alchemy|magic）` };
    }
    const recipeId = String(args.recipeId ?? args.outputItemId ?? '');
    if (!recipeId) {
      return { ok: false, errorReason: 'craft_or_cook 缺少必填参数 recipeId' };
    }
    if (station === 'cook') {
      return {
        ok: true,
        targetTool: 'cook',
        targetArgs: {
          outputItemId: recipeId,
          ...(args.count !== undefined ? { count: args.count } : {}),
          ...(args.recipeIndex !== undefined ? { recipeIndex: args.recipeIndex } : {}),
        },
      };
    }
    return {
      ok: true,
      targetTool: 'craft',
      targetArgs: {
        station,
        recipeId,
        ...(args.count !== undefined ? { count: args.count } : {}),
        ...(args.catalystItemId ? { catalystItemId: args.catalystItemId } : {}),
      },
    };
  }

  if (toolName === 'camp_facility') {
    const action = String(args.action ?? '');
    const map: Record<string, string> = {
      build: 'build',
      upgrade: 'upgrade_building_chain',
      plant: 'plant_crop',
      harvest_crop: 'harvest_crop',
      set_trap: 'set_trap',
      harvest_trap: 'harvest_trap',
      remove_trap: 'remove_trap',
      brew: 'start_brewing',
      harvest_brew: 'harvest_brewing',
      draw_water: 'draw_well_water',
      toilet: 'use_toilet',
      sleep: 'sleep',
      identify_item: 'identify_item',
    };
    const target = map[action];
    if (!target) {
      return {
        ok: false,
        errorReason: `camp_facility 参数 action 无效（收到 "${action}"，可选：build|upgrade|plant|harvest_crop|set_trap|harvest_trap|remove_trap|brew|harvest_brew|draw_water|toilet|sleep）`,
      };
    }
    if (action === 'toilet') {
      return { ok: true, targetTool: target, targetArgs: { action: args.toiletAction ?? 'excrete' } };
    }
    return { ok: true, targetTool: target, targetArgs: args };
  }

  if (toolName === 'inventory') {
    const action = String(args.action ?? '');
    const map: Record<string, string> = {
      use: 'use_item',
      equip: 'equip_item',
      unequip: 'unequip_slot',
      drop: 'drop_bag_item',
      transfer: 'transfer_item',
      store_materials: 'transfer_materials_to_box',
      store_all: 'transfer_all_to_box',
      sort: 'sort_container',
      toggle_security: 'toggle_security_item',
      set_quick_weapons: 'set_quick_weapons',
      identify_item: 'identify_item',
    };
    const target = map[action];
    if (!target) {
      return {
        ok: false,
        errorReason: `inventory 参数 action 无效（收到 "${action}"，可选：use|equip|unequip|drop|transfer|store_materials|store_all|sort|toggle_security|set_quick_weapons）`,
      };
    }
    return { ok: true, targetTool: target, targetArgs: args };
  }

  if (toolName === 'social_event') {
    const action = String(args.action ?? '');
    const map: Record<string, string> = {
      trade: 'trade',
      barter: 'barter',
      feed_tramp: 'feed_tramp',
      town_event: 'trigger_town_event',
      resolve_event: 'resolve_event',
      choose_faction: 'choose_faction',
      theft: 'attempt_theft',
    };
    const target = map[action];
    if (!target) {
      return {
        ok: false,
        errorReason: `social_event 参数 action 无效（收到 "${action}"，可选：trade|barter|feed_tramp|town_event|resolve_event|choose_faction|theft）`,
      };
    }
    return { ok: true, targetTool: target, targetArgs: args };
  }

  if (toolName === 'progression') {
    const action = String(args.action ?? '');
    const map: Record<string, string> = {
      research_science: 'research_science',
      identify_item: 'identify_item',
      learn_skill: 'learn_skill',
      reincarnate: 'reincarnate',
    };
    const target = map[action];
    if (!target) {
      return {
        ok: false,
        errorReason: `progression 参数 action 无效（收到 "${action}"，可选：research_science|identify_item|learn_skill|reincarnate）`,
      };
    }
    return { ok: true, targetTool: target, targetArgs: args };
  }

  if (toolName === 'combat') {
    const action = String(args.action ?? '');
    if (action === 'start') {
      return { ok: true, targetTool: 'start_combat', targetArgs: { monsterId: args.monsterId } };
    }
    if (action === 'attack' || action === 'flee' || action === 'use_item') {
      return {
        ok: true,
        targetTool: 'combat_action',
        targetArgs: {
          action,
          ...(args.itemId ? { itemId: args.itemId } : {}),
          ...(args.weaponId ? { weaponId: args.weaponId } : {}),
        },
      };
    }
    return { ok: false, errorReason: `combat 参数 action 无效（收到 "${action}"，可选：start|attack|flee|use_item）` };
  }

  if (toolName === 'dungeon') {
    const action = String(args.action ?? '');
    if (!['enter', 'next_room', 'next_stair', 'leave', 'boss'].includes(action)) {
      return { ok: false, errorReason: `dungeon 参数 action 无效（收到 "${action}"，可选：enter|next_room|next_stair|leave|boss）` };
    }
    return { ok: true, targetTool: 'dungeon_step', targetArgs: { action } };
  }

  return null;
}
