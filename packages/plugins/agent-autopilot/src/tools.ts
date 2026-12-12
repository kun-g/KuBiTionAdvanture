import type { GameCommand, GameViewModel, PluginContext } from '@kubition/application';
import {
  buildHotObservation,
  queryColdFacilities,
  queryColdPlaces,
  queryColdRecipes,
  queryColdStorage,
  queryColdTechAndSkills,
  type HotObservation,
  type ObservationConfig,
} from './observation.js';
import { COMPACT_TOOL_SPECS, resolveCompactToolCall, type ToolProfile } from './compact-tools.js';

export interface AgentToolJsonSchema {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, {
    readonly type: string;
    readonly description?: string;
    readonly enum?: readonly string[];
    readonly items?: { readonly type: string };
    readonly additionalProperties?: { readonly type: string };
  }>>;
  readonly required?: readonly string[];
}

export interface AgentToolSpec {
  readonly name: string;
  readonly description: string;
  readonly readOnly?: boolean;
  /** Compact legacy summary map preserved for backwards compatibility. */
  readonly parameters: Record<string, string>;
  /** Standard JSON Schema compatible with both OpenAI Tool-Calling and MCP tools/list. */
  readonly inputSchema: AgentToolJsonSchema;
}

export interface AgentToolInvokeOptions {
  readonly isHumanPaused?: () => boolean;
  readonly getRecentLogs?: () => readonly string[];
  readonly lastLogIndex?: number;
  readonly onUpdateNotes?: (notes: string) => void;
  readonly obsConfig?: ObservationConfig;
}

export interface AgentToolResult {
  readonly ok: boolean;
  readonly errorCode?: string;
  readonly errorReason?: string;
  readonly data?: Record<string, unknown>;
  readonly hotObservation: HotObservation;
}

export const READ_ONLY_TOOL_NAMES = new Set<string>([
  'get_state',
  'inspect_storage',
  'list_recipes',
  'list_tech_and_skills',
  'list_places',
  'list_facilities',
]);

const ERROR_REASONS: Readonly<Record<string, string>> = {
  PAUSED_BY_HUMAN: '人类已暂停接管，写入指令已拦截',
  MUST_BE_AT_HOME: '该操作需要先返回营地',
  INSUFFICIENT_MATERIALS: '材料不足，无法执行',
  INSUFFICIENT_STAMINA: '体力不足，请先休息或补充体力',
  INSUFFICIENT_SANITY: '精神值不足',
  INSUFFICIENT_ITEMS: '背包/箱子中对应物品数量不足',
  INSUFFICIENT_FUEL: '冬季取暖燃料不足',
  BUILDING_ALREADY_BUILT: '该建筑已建成，无需重复建造；如需升级设施请调用 upgrade 或查询 facilities',
  BUILDING_HAS_NO_UPGRADE_CHAIN: '该建筑没有升级链（农田容量由科研扩建，播种请用 plant）',
  UPGRADE_ALREADY_MAXED: '该设施已升至最高等级，无需继续升级',
  UPGRADE_ALREADY_OWNED: '该升级项已完成，请查询 facilities 获取下一级 nextUpgradeId',
  BASE_BUILDING_NOT_OWNED: '需先建造基础建筑后才能升级',
  BUILDING_PREREQUISITE_LOCKED: '前置建筑尚未建造',
  BUILDING_LOCKED: '关联设施尚未建造',
  SCIENCE_LOCKED: '所需科研技术尚未研发',
  PREREQUISITE_SCIENCE_LOCKED: '前置科研尚未完成',
  PREREQUISITE_UPGRADE_LOCKED: '需先完成上一级设施升级',
  SCIENCE_ALREADY_COMPLETED: '该科研已完成，无需重复研发',
  EVENT_LOCKED: '前置事件尚未触发',
  PLACE_LOCKED: '该地点尚未解锁',
  NOT_AT_PLACE: '当前不在目标野外地点（请先 travel 前往或省略 placeId 默认当前地点）',
  RESOURCE_DEPLETED: '该资源已采空（次日再生）',
  MISSING_TOOL: '缺少采集所需工具',
  WINTER_REQUIRES_HEATED_BED: '冬季睡觉需要先研发火炕',
  WINTER_ALCO_FROZEN: '冬季无法酿酒',
  WINTER_FARM_FROZEN: '冬季无法种植农作物',
  OUT_OF_AMMO: '远程武器弹药不足',
  NOT_IN_COMBAT: '当前不在战斗中',
  SKILL_MAX_LEVEL: '该技能已达最高等级',
  COOLDOWN_ACTIVE: '该设施仍在冷却中',
  WELL_EMPTY: '水井储水量不足',
  BAG_FULL: '背包空间不足',
  INVALID_COUNT: '数量参数无效（需为 >= 1 的整数）',
  NOT_REMIX_MODE: '该功能仅在异变挑战 (Remix) 模式下开放',
  NOT_UNIDENTIFIED_POTION: '该物品不是未鉴定的炼金秘药',
  ALREADY_IDENTIFIED: '该秘药已鉴定完毕，无需重复化验',
  RECIPE_NOT_FORGEABLE: '仅武器或防具配方支持掺入锻造触媒',
  INVALID_CATALYST: '该物品不能作为锻造触媒（请调用 query recipes 查看合法 forgingCatalysts）',
  CATALYST_UNIDENTIFIED: '未鉴定的秘药无法直接作为锻造触媒，请先在科研台调用 identify_item 化验或试饮揭晓',
};

export function describeErrorCode(errorCode?: string, vm?: GameViewModel): string | undefined {
  if (!errorCode) return undefined;
  if (vm) {
    if (errorCode === 'UNKNOWN_UPGRADE') {
      const examples = vm.upgrades
        .map((u) =>
          u.nextUpgrade
            ? `${u.baseBuildingId}/${u.chainId} -> ${u.nextUpgrade.upgradeId}(${u.nextUpgrade.name})`
            : `${u.baseBuildingId}(已满级)`
        )
        .join('；');
      return `未知升级项；当前合法升级链与下一级 upgradeId：${examples}（也可直接传 buildingId 自动解析下一级，或调用 query({ scope: "facilities" })）`;
    }
    if (errorCode === 'UNKNOWN_CROP') {
      const cropHints = vm.facilities.farm.crops
        .map((c) => `${c.cropId}(产出:${c.outputItemId}/${c.name})`)
        .join('、');
      return `未知作物；合法 cropId 列表：${cropHints}`;
    }
    if (errorCode === 'UNKNOWN_RESOURCE' && vm.placeResources.length > 0) {
      const resHints = vm.placeResources.map((r) => `${r.resourceId}(${r.name})`).join('、');
      return `未知资源点；当前地点合法 resourceId：${resHints}`;
    }
  }
  return ERROR_REASONS[errorCode] ?? `操作被拒绝 (${errorCode})`;
}

function makeTool(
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

const AGENT_TOOLS: readonly AgentToolSpec[] = [
  // Model self-managed scratchpad tool (zero game time cost)
  makeTool(
    'update_notes',
    'Update your persistent self-managed scratchpad notes (long-term plan, missing materials, risk rules). Costs 0 game time and stays visible across turns.',
    {
      notes: { type: 'string', description: 'Updated concise notes content to persist across turns' },
    },
    ['notes']
  ),

  // 6 Cold Read-Only Query Tools
  makeTool('get_state', 'Fetch the current compact hot observation (vitals, bag, scene focus, recent logs).', {}, [], true),
  makeTool('inspect_storage', 'Inspect all items currently stored inside the camp bigBox storage.', {}, [], true),
  makeTool(
    'list_recipes',
    'List crafting/cooking/alchemy/magic recipes with material counts. Filter by station and craftableOnly.',
    {
      station: { type: 'string', description: 'Station filter', enum: ['all', 'make', 'cook', 'alchemy', 'magic'] },
      craftableOnly: { type: 'boolean', description: 'If true, only return recipes craftable right now' },
    },
    [],
    true
  ),
  makeTool('list_tech_and_skills', 'List completedScienceIds, available science tech tree, and all 16 Academy skills.', {}, [], true),
  makeTool('list_places', 'List all unlocked world map places, travel hours, and available resources.', {}, [], true),
  makeTool(
    'list_facilities',
    'List unbuilt camp buildings, 5 facility upgrade chains (nextUpgradeId & requirements), farm crops, traps, and brewing recipes.',
    {},
    [],
    true
  ),

  // Movement & Exploration
  makeTool('travel', 'Travel from camp or current place to an unlocked overworld place.', { placeId: { type: 'string', description: 'Target place ID' } }, ['placeId']),
  makeTool('return_home', 'Return to camp from a wilderness place.', {}),
  makeTool(
    'collect',
    'Collect a resource node at the current place (placeId defaults to current wilderness place when omitted).',
    {
      placeId: { type: 'string', description: 'Optional place ID (defaults to current place)' },
      resourceId: { type: 'string', description: 'Resource node ID (or output itemId fallback)' },
      times: { type: 'number', description: 'Number of times to collect (default 1)' },
      count: { type: 'number', description: 'Alias for times' },
      itemId: { type: 'string', description: 'Optional output item ID fallback when resourceId is omitted' },
    },
    []
  ),
  makeTool('scavenge', 'Scavenge loose items at the current wilderness place.', { placeId: { type: 'string', description: 'Optional current place ID' } }, []),
  makeTool('hunt', 'Hunt a monster at the current wilderness place.', { placeId: { type: 'string', description: 'Optional current place ID' } }, []),
  makeTool(
    'take_ground_loot',
    'Pick up loot from the ground into the bag.',
    {
      itemId: { type: 'string', description: 'Item ID or "all"' },
      count: { type: 'number', description: 'Optional count (omit for all)' },
    },
    ['itemId']
  ),
  makeTool(
    'drop_bag_item',
    'Drop an item from the bag to free space.',
    {
      itemId: { type: 'string', description: 'Item ID to drop' },
      count: { type: 'number', description: 'Optional count (omit for all)' },
    },
    ['itemId']
  ),

  // Crafting, Cooking, Science, Potion Assay & Academy Skills
  makeTool(
    'craft',
    'Craft an item at a camp station (make, alchemy, or magic). In Remix mode, pass optional catalystItemId on weapon/armor recipes to forge an equipment affix.',
    {
      station: { type: 'string', description: 'Crafting station', enum: ['make', 'alchemy', 'magic'] },
      recipeId: { type: 'string', description: 'Recipe / output item ID' },
      count: { type: 'number', description: 'Batch count (default 1)' },
      catalystItemId: { type: 'string', description: 'Optional Remix forging catalyst item ID (gem, fang, feather, or identified potion)' },
    },
    ['station', 'recipeId']
  ),
  makeTool(
    'cook',
    'Cook food at the camp cooker.',
    {
      outputItemId: { type: 'string', description: 'Output food item ID' },
      count: { type: 'number', description: 'Batch count (default 1)' },
      recipeIndex: { type: 'number', description: 'Optional specific cook recipe index' },
    },
    ['outputItemId']
  ),
  makeTool('research_science', 'Research a technology on the science table at camp.', { scienceId: { type: 'string', description: 'Science ID' } }, ['scienceId']),
  makeTool(
    'identify_item',
    'Safely assay an owned unidentified potion on the camp Science Table in Remix mode (costs low-cost reagents and 1h without consuming the potion). Accepts disguise token like mystery_elixir_01.',
    {
      itemId: { type: 'string', description: 'Unidentified potion disguise token (e.g. mystery_elixir_01) or disguise name' },
    },
    ['itemId']
  ),
  makeTool('learn_skill', 'Learn or upgrade one of the 16 skills at the Academy.', { skillId: { type: 'string', description: 'Skill ID' } }, ['skillId']),

  // Buildings & Upgrades
  makeTool('build', 'Build an unbuilt camp building (one-time construction).', { buildingId: { type: 'string', description: 'Building ID' } }, ['buildingId']),
  makeTool(
    'upgrade_building_chain',
    'Upgrade one of the 5 upgradable facilities (sleepPlace, cooker, bigBox, well, toilet). Accepts buildingId or chainId to auto-resolve next tier.',
    {
      buildingId: { type: 'string', description: 'Optional base building ID (auto-resolves next tier)' },
      chainId: { type: 'string', description: 'Upgrade chain ID' },
      upgradeId: { type: 'string', description: 'Next upgrade item ID' },
    },
    []
  ),

  // Camp Facilities
  makeTool('plant_crop', 'Plant a crop in an empty farm plot (accepts cropId or output itemId like wheat).', { cropId: { type: 'string', description: 'Crop ID or output item ID' } }, ['cropId']),
  makeTool('harvest_crop', 'Harvest a mature farm plot.', { slotId: { type: 'string', description: 'Farm slot ID' } }, ['slotId']),
  makeTool('set_trap', 'Set a hunting or sentry trap at camp.', { trapId: { type: 'string', description: 'Trap recipe ID' } }, ['trapId']),
  makeTool('harvest_trap', 'Harvest a triggered trap.', { slotId: { type: 'string', description: 'Trap slot ID' } }, ['slotId']),
  makeTool('remove_trap', 'Remove an active trap.', { slotId: { type: 'string', description: 'Trap slot ID' } }, ['slotId']),
  makeTool('start_brewing', 'Start brewing alcohol in the camp barrel.', { recipeId: { type: 'string', description: 'Brewing recipe ID' } }, ['recipeId']),
  makeTool('harvest_brewing', 'Harvest a finished brewing slot.', { slotId: { type: 'string', description: 'Brewing slot ID' } }, ['slotId']),
  makeTool('draw_well_water', 'Draw fresh water from the camp well.', { amount: { type: 'number', description: 'Units of water to draw (default 1)' } }),
  makeTool(
    'use_toilet',
    'Use camp toilet (excrete for fertilizer or shower to restore sanity/stamina).',
    { action: { type: 'string', description: 'Toilet action', enum: ['excrete', 'shower'] } },
    ['action']
  ),

  // Market, Town, NPCs & Events
  makeTool(
    'trade',
    'Execute a standard merchant trade.',
    {
      tradeId: { type: 'string', description: 'Trade offer ID' },
      count: { type: 'number', description: 'Quantity to buy (default 1)' },
      payItemId: { type: 'string', description: 'Optional item ID used to pay' },
    },
    ['tradeId']
  ),
  makeTool(
    'barter',
    'Execute a multi-item barter trade at the market.',
    {
      tradeId: { type: 'string', description: 'Trade offer ID' },
      count: { type: 'number', description: 'Quantity to buy' },
      offerItems: { type: 'object', description: 'Map of itemId -> quantity offered', additionalProperties: { type: 'number' } },
    },
    ['tradeId', 'count', 'offerItems']
  ),
  makeTool('feed_tramp', 'Give a food item to the tramp NPC.', { foodItemId: { type: 'string', description: 'Food item ID' } }, ['foodItemId']),
  makeTool('trigger_town_event', 'Trigger the town event while at the trade place.', {}),
  makeTool('resolve_event', 'Trigger or resolve a story/world event by ID.', { eventId: { type: 'string', description: 'Event ID' } }, ['eventId']),
  makeTool('choose_faction', 'Join a faction permanently.', { factionId: { type: 'string', description: 'Faction ID' } }, ['factionId']),
  makeTool('attempt_theft', 'Attempt stealth theft at the theft place.', {}),

  // Inventory, Equipment, Storage & Sleep
  makeTool(
    'use_item',
    'Consume a food, drink, potion, or skill book from the bag (supports count >= 1).',
    {
      itemId: { type: 'string', description: 'Item ID' },
      count: { type: 'number', description: 'Optional quantity to consume sequentially (default 1)' },
    },
    ['itemId']
  ),
  makeTool('equip_item', 'Equip a weapon, armor, or accessory.', { itemId: { type: 'string', description: 'Item ID' } }, ['itemId']),
  makeTool(
    'unequip_slot',
    'Unequip an equipment slot.',
    { slot: { type: 'string', description: 'Equipment slot', enum: ['weapon', 'head', 'body', 'hand', 'foot', 'neck'] } },
    ['slot']
  ),
  makeTool(
    'transfer_item',
    'Move an item between bag and bigBox at camp.',
    {
      fromBox: { type: 'string', description: 'Source container', enum: ['bag', 'bigBox'] },
      toBox: { type: 'string', description: 'Target container', enum: ['bag', 'bigBox'] },
      itemId: { type: 'string', description: 'Item ID' },
      count: { type: 'number', description: 'Quantity (omit for all)' },
    },
    ['fromBox', 'toBox', 'itemId']
  ),
  makeTool('transfer_materials_to_box', 'Deposit all non-consumable materials from bag into bigBox.', {}),
  makeTool('transfer_all_to_box', 'Deposit all eligible bag items into bigBox.', {}),
  makeTool(
    'sort_container',
    'Sort bag or bigBox.',
    { boxId: { type: 'string', description: 'Container ID', enum: ['bag', 'bigBox'] } },
    ['boxId']
  ),
  makeTool('toggle_security_item', 'Toggle robber-theft protection for an item.', { itemId: { type: 'string', description: 'Item ID' } }, ['itemId']),
  makeTool('sleep', 'Rest at camp to recover stamina, hp, and sanity.', { hours: { type: 'number', description: 'Hours to sleep (1-12)' } }, ['hours']),

  // Combat, Dungeon & Reincarnation
  makeTool('start_combat', 'Start combat with a specific monster.', { monsterId: { type: 'string', description: 'Monster ID' } }, ['monsterId']),
  makeTool(
    'combat_action',
    'Attack, flee, or use a combat item during active combat.',
    {
      action: { type: 'string', description: 'Combat action', enum: ['attack', 'flee', 'use_item'] },
      itemId: { type: 'string', description: 'Item ID when action is use_item' },
      weaponId: { type: 'string', description: 'Optional weapon ID override when attacking' },
    },
    ['action']
  ),
  makeTool(
    'set_quick_weapons',
    'Pin up to 3 quick-switch weapons for combat.',
    { weaponIds: { type: 'array', description: 'List of weapon item IDs', items: { type: 'string' } } },
    ['weaponIds']
  ),
  makeTool(
    'dungeon_step',
    'Enter, explore room, descend stair, fight boss, or leave the dungeon.',
    { action: { type: 'string', description: 'Dungeon action', enum: ['enter', 'next_room', 'next_stair', 'leave', 'boss'] } },
    ['action']
  ),
  makeTool(
    'reincarnate',
    'Reincarnate into the next generation after death or endgame unlock.',
    {
      keepItemIds: { type: 'array', description: 'Optional item IDs to carry over', items: { type: 'string' } },
      keepSkillIds: { type: 'array', description: 'Optional skill IDs to carry over', items: { type: 'string' } },
    }
  ),
];

export function listAgentTools(): readonly AgentToolSpec[] {
  return AGENT_TOOLS;
}

export const SCRIPT_TOOL_SPECS: readonly AgentToolSpec[] = [
  makeTool(
    'run_script',
    'Execute an isolated async JavaScript orchestration script inside a zero-shared-memory sandbox. Available APIs: await game.getState(), await game.query(tool, args), await game.call(tool, args), await game.runSkill(name, args), log(...args).',
    {
      code: { type: 'string', description: 'Async JavaScript body to execute inside the isolated sandbox' },
      maxActions: { type: 'number', description: 'Optional max game.call actions quota (default 25, hard cap 60)' },
    },
    ['code']
  ),
];

export const SKILL_TOOL_SPECS: readonly AgentToolSpec[] = [
  makeTool(
    'save_skill',
    'Idempotently create (v1) or update (increment version) a reusable executable Voyager skill in your Skill Library.',
    {
      name: { type: 'string', description: 'Unique skill name (e.g. gather_wood_loop)' },
      description: { type: 'string', description: 'Short description of what this skill does and expected args' },
      code: { type: 'string', description: 'Async JavaScript body using game.getState/query/call/runSkill, args, log' },
    },
    ['name', 'description', 'code']
  ),
  makeTool(
    'run_skill',
    'Execute a saved Voyager skill by name inside the isolated sandbox, optionally passing args.',
    {
      name: { type: 'string', description: 'Name of the saved skill to execute' },
      args: { type: 'object', description: 'Optional JSON arguments passed to the skill as `args`' },
      maxActions: { type: 'number', description: 'Optional max actions quota (default 25, hard cap 60)' },
    },
    ['name']
  ),
  makeTool(
    'get_skill',
    'Read back the full source code, version, and success/fail stats of a saved skill for inspection or iteration.',
    {
      name: { type: 'string', description: 'Name of the saved skill' },
    },
    ['name'],
    true
  ),
  makeTool(
    'delete_skill',
    'Delete an obsolete or broken skill from your Skill Library.',
    {
      name: { type: 'string', description: 'Name of the skill to delete' },
    },
    ['name']
  ),
];

const UPDATE_NOTES_SPEC = AGENT_TOOLS.find((t) => t.name === 'update_notes')!;

/** Returns static tool list for a given toolProfile ('compact' | 'granular' | 'codeact') + optional script/skill flags. */
export function listToolsForProfile(options?: {
  readonly toolProfile?: ToolProfile;
  readonly enableScripts?: boolean;
  readonly enableSkills?: boolean;
}): readonly AgentToolSpec[] {
  const profile: ToolProfile = options?.toolProfile ?? 'compact';
  const specs: AgentToolSpec[] = [];

  if (profile === 'codeact') {
    specs.push(...SCRIPT_TOOL_SPECS, UPDATE_NOTES_SPEC);
    if (options?.enableSkills) specs.push(...SKILL_TOOL_SPECS);
    return specs;
  }

  if (profile === 'granular') {
    specs.push(...AGENT_TOOLS);
  } else {
    specs.push(...COMPACT_TOOL_SPECS, UPDATE_NOTES_SPEC);
  }

  if (options?.enableScripts) specs.push(...SCRIPT_TOOL_SPECS);
  if (options?.enableSkills) specs.push(...SKILL_TOOL_SPECS);
  return specs;
}

/** Converts our tool registry directly into OpenAI Chat Completions `tools` format (defaults to `compact`). */
export function listOpenAiTools(options?: {
  readonly toolProfile?: ToolProfile;
  readonly enableScripts?: boolean;
  readonly enableSkills?: boolean;
}): ReadonlyArray<{
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: AgentToolJsonSchema;
  };
}> {
  return listToolsForProfile(options).map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    },
  }));
}

export interface ToolProfileStats {
  readonly toolProfile: ToolProfile;
  readonly toolCount: number;
  readonly schemaChars: number;
  readonly estimatedTokens: number;
}

export function estimateToolProfileStats(options?: {
  readonly toolProfile?: ToolProfile;
  readonly enableScripts?: boolean;
  readonly enableSkills?: boolean;
}): ToolProfileStats {
  const profile: ToolProfile = options?.toolProfile ?? 'compact';
  const tools = listOpenAiTools(options);
  const schemaChars = JSON.stringify(tools).length;
  return {
    toolProfile: profile,
    toolCount: tools.length,
    schemaChars,
    estimatedTokens: Math.ceil(schemaChars / 4),
  };
}

interface NormalizedToolInvocation {
  readonly ok: boolean;
  readonly normalizedArgs?: Record<string, unknown>;
  readonly errorCode?: string;
  readonly errorReason?: string;
}

function normalizeSmartToolArgs(
  toolName: string,
  args: Record<string, unknown>,
  vm: GameViewModel
): NormalizedToolInvocation {
  if (toolName === 'scavenge' || toolName === 'hunt') {
    const rawPlace = String(args.placeId ?? '').trim();
    const placeId = rawPlace || (vm.scene.current === 'place' && vm.scene.placeId ? vm.scene.placeId : '');
    return { ok: true, normalizedArgs: { ...args, placeId } };
  }

  if (toolName === 'collect') {
    const rawPlace = String(args.placeId ?? '').trim();
    const placeId = rawPlace || (vm.scene.current === 'place' && vm.scene.placeId ? vm.scene.placeId : '');
    const times =
      args.times !== undefined
        ? Number(args.times)
        : args.count !== undefined
          ? Number(args.count)
          : 1;

    let resourceId = String(args.resourceId ?? '').trim();
    const fallbackItemId = String(args.itemId ?? '').trim();

    const matchResourceByItemOrId = (candidate: string): string | null => {
      if (!candidate) return null;
      const exact = vm.placeResources.find((r) => r.resourceId === candidate);
      if (exact) return exact.resourceId;
      const byYieldCollectable = vm.placeResources.find(
        (r) => r.canCollect && r.yields.some((y) => y.itemId === candidate || y.name === candidate)
      );
      if (byYieldCollectable) return byYieldCollectable.resourceId;
      const byYieldAny = vm.placeResources.find(
        (r) => r.yields.some((y) => y.itemId === candidate || y.name === candidate)
      );
      return byYieldAny ? byYieldAny.resourceId : null;
    };

    if (!resourceId && fallbackItemId) {
      resourceId = matchResourceByItemOrId(fallbackItemId) ?? fallbackItemId;
    } else if (resourceId && !vm.placeResources.some((r) => r.resourceId === resourceId)) {
      const resolved = matchResourceByItemOrId(resourceId);
      if (resolved) resourceId = resolved;
    }

    return {
      ok: true,
      normalizedArgs: {
        ...args,
        placeId,
        resourceId,
        times,
      },
    };
  }

  if (toolName === 'plant_crop') {
    const rawCrop = String(args.cropId ?? args.itemId ?? args.recipeId ?? '').trim();
    const crops = vm.facilities.farm.crops;
    if (rawCrop && !crops.some((c) => c.cropId === rawCrop)) {
      const byOutput = crops.find((c) => c.outputItemId === rawCrop || c.name === rawCrop);
      if (byOutput) {
        return { ok: true, normalizedArgs: { ...args, cropId: byOutput.cropId } };
      }
    }
    return { ok: true, normalizedArgs: { ...args, cropId: rawCrop } };
  }

  if (toolName === 'identify_item') {
    const rawItem = String(args.itemId ?? args.token ?? args.recipeId ?? '').trim();
    if (!rawItem && vm.remix && vm.remix.assay.candidates.length > 0) {
      return { ok: true, normalizedArgs: { ...args, itemId: vm.remix.assay.candidates[0]!.publicId } };
    }
    return { ok: true, normalizedArgs: { ...args, itemId: rawItem } };
  }

  if (toolName === 'upgrade_building_chain') {
    const rawBld = String(args.buildingId ?? '').trim();
    const rawChain = String(args.chainId ?? '').trim();
    const rawUpg = String(args.upgradeId ?? '').trim();

    if (rawUpg) {
      const byNextUpg = vm.upgrades.find((u) => u.nextUpgrade?.upgradeId === rawUpg);
      if (byNextUpg && (!rawChain || rawChain === byNextUpg.baseBuildingId || rawChain === byNextUpg.chainId)) {
        return {
          ok: true,
          normalizedArgs: {
            ...args,
            chainId: byNextUpg.chainId,
            upgradeId: rawUpg,
          },
        };
      }
    }

    const candidates = [rawChain, rawBld, rawUpg].filter(Boolean);
    for (const cand of candidates) {
      const chain = vm.upgrades.find((u) => u.chainId === cand || u.baseBuildingId === cand);
      if (chain && (!rawUpg || rawUpg === chain.baseBuildingId || rawUpg === chain.chainId)) {
        if (!chain.nextUpgrade) {
          return {
            ok: false,
            errorCode: 'UPGRADE_ALREADY_MAXED',
            errorReason: `设施「${chain.baseBuildingName}」已升至最高等级（Lv.${chain.currentLevel}/${chain.maxLevel}），无需继续升级`,
          };
        }
        return {
          ok: true,
          normalizedArgs: {
            ...args,
            chainId: chain.chainId,
            upgradeId: chain.nextUpgrade.upgradeId,
          },
        };
      }
    }

    for (const cand of candidates) {
      const nonUpgradable = vm.camp.find((b) => !b.hasUpgradeChain && b.buildingId === cand);
      if (nonUpgradable) {
        const reason =
          nonUpgradable.role === 'farm'
            ? `该建筑（${nonUpgradable.name}）没有升级链（农田容量由科研扩建，播种请用 plant）`
            : `该建筑（${nonUpgradable.name}）没有升级链（仅 ${vm.upgrades.map((u) => u.baseBuildingId).join('/')} 支持 upgrade；如需扩建功能请查科研或 facilities）`;
        return {
          ok: false,
          errorCode: 'BUILDING_HAS_NO_UPGRADE_CHAIN',
          errorReason: reason,
        };
      }
    }

    if (rawChain) {
      const chain = vm.upgrades.find((u) => u.baseBuildingId === rawChain);
      if (chain) {
        return { ok: true, normalizedArgs: { ...args, chainId: chain.chainId, upgradeId: rawUpg } };
      }
    }
  }

  return { ok: true, normalizedArgs: args };
}

function buildCommandFromTool(toolName: string, args: Record<string, unknown>): GameCommand | null {
  switch (toolName) {
    case 'travel':
      return { type: 'TRAVEL_TO', placeId: String(args.placeId ?? '') };
    case 'return_home':
      return { type: 'RETURN_HOME' };
    case 'collect':
      return {
        type: 'COLLECT_RESOURCE',
        placeId: String(args.placeId ?? ''),
        resourceId: String(args.resourceId ?? ''),
        times: args.times !== undefined ? Number(args.times) : 1,
      };
    case 'scavenge':
      return { type: 'SCAVENGE', placeId: String(args.placeId ?? '') };
    case 'hunt':
      return { type: 'HUNT', placeId: String(args.placeId ?? '') };
    case 'take_ground_loot':
      return {
        type: 'TAKE_GROUND_LOOT',
        itemId: String(args.itemId ?? 'all'),
        count: args.count !== undefined ? Number(args.count) : 'all',
      };
    case 'drop_bag_item':
      return {
        type: 'DROP_BAG_ITEM',
        itemId: String(args.itemId ?? ''),
        count: args.count !== undefined ? Number(args.count) : 'all',
      };
    case 'craft':
      return {
        type: 'CRAFT_ITEM',
        station: String(args.station ?? 'make') as 'make' | 'alchemy' | 'magic',
        recipeId: String(args.recipeId ?? ''),
        count: args.count !== undefined ? Number(args.count) : 1,
        ...(args.catalystItemId ? { catalystItemId: String(args.catalystItemId) } : {}),
      };
    case 'cook':
      return {
        type: 'COOK_RECIPE',
        outputItemId: String(args.outputItemId ?? ''),
        count: args.count !== undefined ? Number(args.count) : 1,
        ...(args.recipeIndex !== undefined ? { recipeIndex: Number(args.recipeIndex) } : {}),
      };
    case 'research_science':
      return { type: 'RESEARCH_SCIENCE', scienceId: String(args.scienceId ?? '') };
    case 'identify_item':
      return { type: 'IDENTIFY_ITEM', itemId: String(args.itemId ?? '') };
    case 'learn_skill':
      return { type: 'LEARN_SKILL', skillId: String(args.skillId ?? '') };
    case 'build':
      return { type: 'BUILD_OR_UPGRADE', buildingId: String(args.buildingId ?? '') };
    case 'upgrade_building_chain':
      return {
        type: 'UPGRADE_BUILDING_CHAIN',
        chainId: String(args.chainId ?? ''),
        upgradeId: String(args.upgradeId ?? ''),
      };
    case 'plant_crop':
      return { type: 'PLANT_CROP', cropId: String(args.cropId ?? '') };
    case 'harvest_crop':
      return { type: 'HARVEST_CROP', slotId: String(args.slotId ?? '') };
    case 'set_trap':
      return { type: 'SET_TRAP', trapId: String(args.trapId ?? '') };
    case 'harvest_trap':
      return { type: 'HARVEST_TRAP', slotId: String(args.slotId ?? '') };
    case 'remove_trap':
      return { type: 'REMOVE_TRAP', slotId: String(args.slotId ?? '') };
    case 'start_brewing':
      return { type: 'START_BREWING', recipeId: String(args.recipeId ?? '') };
    case 'harvest_brewing':
      return { type: 'HARVEST_BREWING', slotId: String(args.slotId ?? '') };
    case 'draw_well_water':
      return { type: 'DRAW_WELL_WATER', amount: args.amount !== undefined ? Number(args.amount) : 1 };
    case 'use_toilet':
      return { type: 'USE_TOILET', action: String(args.action ?? 'excrete') as 'excrete' | 'shower' };
    case 'trade':
      return {
        type: 'TRADE',
        tradeId: String(args.tradeId ?? ''),
        count: args.count !== undefined ? Number(args.count) : 1,
        ...(args.payItemId ? { payItemId: String(args.payItemId) } : {}),
      };
    case 'barter':
      return {
        type: 'EXECUTE_BARTER',
        tradeId: String(args.tradeId ?? ''),
        count: Number(args.count ?? 1),
        offerItems: (args.offerItems && typeof args.offerItems === 'object' ? args.offerItems : {}) as Record<string, number>,
      };
    case 'feed_tramp':
      return { type: 'FEED_TRAMP', foodItemId: String(args.foodItemId ?? '') };
    case 'trigger_town_event':
      return { type: 'TRIGGER_TOWN_EVENT' };
    case 'resolve_event':
      return { type: 'RESOLVE_EVENT', eventId: String(args.eventId ?? '') };
    case 'choose_faction':
      return { type: 'CHOOSE_FACTION', factionId: String(args.factionId ?? '') };
    case 'attempt_theft':
      return { type: 'ATTEMPT_THEFT' };
    case 'use_item':
      return { type: 'USE_ITEM', itemId: String(args.itemId ?? '') };
    case 'equip_item':
      return { type: 'EQUIP_ITEM', itemId: String(args.itemId ?? '') };
    case 'unequip_slot':
      return {
        type: 'UNEQUIP_SLOT',
        slot: String(args.slot ?? 'weapon') as 'weapon' | 'head' | 'body' | 'hand' | 'foot' | 'neck',
      };
    case 'transfer_item':
      return {
        type: 'TRANSFER_ITEM',
        fromBox: String(args.fromBox ?? 'bag') as 'bag' | 'bigBox',
        toBox: String(args.toBox ?? 'bigBox') as 'bag' | 'bigBox',
        itemId: String(args.itemId ?? ''),
        count: args.count !== undefined ? Number(args.count) : 'all',
      };
    case 'transfer_materials_to_box':
      return { type: 'TRANSFER_MATERIALS_TO_BOX' };
    case 'transfer_all_to_box':
      return { type: 'TRANSFER_ALL_TO_BOX' };
    case 'sort_container':
      return { type: 'SORT_CONTAINER', boxId: String(args.boxId ?? 'bag') as 'bag' | 'bigBox' };
    case 'toggle_security_item':
      return { type: 'TOGGLE_SECURITY_ITEM', itemId: String(args.itemId ?? '') };
    case 'sleep':
      return { type: 'SLEEP', hours: Number(args.hours ?? 6) };
    case 'start_combat':
      return { type: 'START_COMBAT', monsterId: String(args.monsterId ?? '') };
    case 'combat_action':
      return {
        type: 'COMBAT_ACTION',
        action: String(args.action ?? 'attack') as 'attack' | 'flee' | 'use_item',
        ...(args.itemId ? { itemId: String(args.itemId) } : {}),
        ...(args.weaponId ? { weaponId: String(args.weaponId) } : {}),
      };
    case 'set_quick_weapons':
      return {
        type: 'SET_QUICK_WEAPONS',
        weaponIds: Array.isArray(args.weaponIds) ? args.weaponIds.map(String) : [],
      };
    case 'dungeon_step':
      return {
        type: 'DUNGEON_STEP',
        action: String(args.action ?? 'enter') as 'enter' | 'next_room' | 'next_stair' | 'leave' | 'boss',
      };
    case 'reincarnate':
      return {
        type: 'REINCARNATE',
        ...(Array.isArray(args.keepItemIds) ? { keepItemIds: args.keepItemIds.map(String) } : {}),
        ...(Array.isArray(args.keepSkillIds) ? { keepSkillIds: args.keepSkillIds.map(String) } : {}),
      };
    default:
      return null;
  }
}

export function invokeAgentTool(
  ctx: PluginContext,
  toolName: string,
  args: Record<string, unknown> = {},
  options?: AgentToolInvokeOptions
): AgentToolResult {
  const logs = options?.getRecentLogs ? options.getRecentLogs() : [];
  const lastIdx = options?.lastLogIndex ?? 0;

  const snapHot = (vm: GameViewModel): HotObservation => buildHotObservation(vm, logs, lastIdx, options?.obsConfig);

  // -1. Transparently route any of the 9 compact semantic tools to its underlying granular tool
  const compactRoute = resolveCompactToolCall(toolName, args);
  if (compactRoute) {
    if (!compactRoute.ok || !compactRoute.targetTool) {
      return {
        ok: false,
        errorCode: 'INVALID_TOOL_ACTION',
        errorReason: compactRoute.errorReason ?? '工具参数无效',
        hotObservation: snapHot(ctx.getViewModel()),
      };
    }
    return invokeAgentTool(ctx, compactRoute.targetTool, compactRoute.targetArgs ?? {}, options);
  }

  // 0. Handle self-managed scratchpad notes (zero game time, no world mutation)
  if (toolName === 'update_notes') {
    const notes = String(args.notes ?? '');
    options?.onUpdateNotes?.(notes);
    return {
      ok: true,
      data: { notes },
      hotObservation: snapHot(ctx.getViewModel()),
    };
  }

  // 1. Handle 6 Cold Read-Only Tools (allowed even when human-paused)
  if (READ_ONLY_TOOL_NAMES.has(toolName)) {
    const vm = ctx.getViewModel();
    const hot = snapHot(vm);
    if (toolName === 'get_state') {
      return { ok: true, hotObservation: hot };
    }
    if (toolName === 'inspect_storage') {
      return { ok: true, data: queryColdStorage(vm), hotObservation: hot };
    }
    if (toolName === 'list_recipes') {
      return {
        ok: true,
        data: queryColdRecipes(vm, {
          station: (args.station as 'make' | 'cook' | 'alchemy' | 'magic' | 'all' | undefined) ?? 'all',
          craftableOnly: Boolean(args.craftableOnly),
        }),
        hotObservation: hot,
      };
    }
    if (toolName === 'list_tech_and_skills') {
      return { ok: true, data: queryColdTechAndSkills(vm), hotObservation: hot };
    }
    if (toolName === 'list_places') {
      return { ok: true, data: queryColdPlaces(vm), hotObservation: hot };
    }
    if (toolName === 'list_facilities') {
      return { ok: true, data: queryColdFacilities(vm), hotObservation: hot };
    }
  }

  // 2. Human pause guardrail intercepts all write commands
  if (options?.isHumanPaused?.()) {
    return {
      ok: false,
      errorCode: 'PAUSED_BY_HUMAN',
      errorReason: describeErrorCode('PAUSED_BY_HUMAN'),
      hotObservation: snapHot(ctx.getViewModel()),
    };
  }

  // 3. Smart argument defaults & alias resolution
  const preVm = ctx.getViewModel();
  const normalized = normalizeSmartToolArgs(toolName, args, preVm);
  if (!normalized.ok) {
    return {
      ok: false,
      errorCode: normalized.errorCode ?? 'INVALID_TOOL_ACTION',
      errorReason: normalized.errorReason ?? describeErrorCode(normalized.errorCode, preVm),
      hotObservation: snapHot(preVm),
    };
  }
  const effectiveArgs = normalized.normalizedArgs ?? args;

  // 4. Multi-use batch consumption for use_item (`count > 1`)
  if (toolName === 'use_item' && effectiveArgs.count !== undefined) {
    const rawCount = Math.floor(Number(effectiveArgs.count));
    if (!Number.isFinite(rawCount) || rawCount < 1) {
      return {
        ok: false,
        errorCode: 'INVALID_COUNT',
        errorReason: describeErrorCode('INVALID_COUNT', preVm),
        hotObservation: snapHot(preVm),
      };
    }
    const targetCount = Math.min(50, rawCount);
    const itemId = String(effectiveArgs.itemId ?? '');
    let usedCount = 0;
    let stoppedErrorCode: string | undefined;

    for (let i = 0; i < targetCount; i++) {
      const stepRes = ctx.dispatch({ type: 'USE_ITEM', itemId });
      if (!stepRes.ok) {
        stoppedErrorCode = stepRes.errorCode ?? 'COMMAND_REJECTED';
        break;
      }
      usedCount += 1;
      if (ctx.getViewModel().dead) break;
    }

    const freshVm = ctx.getViewModel();
    const freshLogs = options?.getRecentLogs ? options.getRecentLogs() : logs;
    const freshHot = buildHotObservation(freshVm, freshLogs, lastIdx, options?.obsConfig);

    if (usedCount === 0) {
      return {
        ok: false,
        errorCode: stoppedErrorCode ?? 'COMMAND_REJECTED',
        errorReason: describeErrorCode(stoppedErrorCode, freshVm),
        hotObservation: freshHot,
      };
    }
    return {
      ok: true,
      data: {
        itemId,
        requestedCount: targetCount,
        usedCount,
        ...(stoppedErrorCode ? { stoppedReason: stoppedErrorCode } : {}),
      },
      hotObservation: freshHot,
    };
  }

  // 5. Dispatch GameCommand and immediately attach fresh hotObservation
  const cmd = buildCommandFromTool(toolName, effectiveArgs);
  if (!cmd) {
    const errorCode = `UNKNOWN_AGENT_TOOL:${toolName}`;
    return {
      ok: false,
      errorCode,
      errorReason: `未知工具名称：${toolName}`,
      hotObservation: snapHot(preVm),
    };
  }

  const res = ctx.dispatch(cmd);
  const freshVm = ctx.getViewModel();
  const freshLogs = options?.getRecentLogs ? options.getRecentLogs() : logs;
  const freshHot = buildHotObservation(freshVm, freshLogs, lastIdx, options?.obsConfig);
  if (!res.ok) {
    return {
      ok: false,
      errorCode: res.errorCode ?? 'COMMAND_REJECTED',
      errorReason: describeErrorCode(res.errorCode, freshVm),
      hotObservation: freshHot,
    };
  }

  const identifiedEv = res.events.find((e): e is Extract<typeof e, { type: 'ITEM_IDENTIFIED' }> => e.type === 'ITEM_IDENTIFIED');
  const forgedEv = res.events.find((e): e is Extract<typeof e, { type: 'ITEM_FORGED_WITH_AFFIX' }> => e.type === 'ITEM_FORGED_WITH_AFFIX');
  const structuredData: Record<string, unknown> | undefined = identifiedEv
    ? {
        identified: {
          itemId: identifiedEv.itemId,
          realName: identifiedEv.realName,
          disguiseName: identifiedEv.disguiseName,
          method: identifiedEv.method,
        },
      }
    : forgedEv
      ? {
          forged: {
            outputItemId: forgedEv.outputItemId,
            baseItemId: forgedEv.baseItemId,
            affixId: forgedEv.affixId,
            affixName: forgedEv.affixName,
            catalystItemId: forgedEv.catalystItemId,
            count: forgedEv.count,
          },
        }
      : undefined;

  return {
    ok: true,
    ...(structuredData ? { data: structuredData } : {}),
    hotObservation: freshHot,
  };
}
