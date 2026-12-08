import type { AgentToolResult } from './tools.js';

export const SLOW_LLM_WARNING_THRESHOLD_MS = 20_000;

export type AgentRunPhase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'requesting_llm'; readonly startedAt: number; readonly model: string }
  | { readonly kind: 'executing_action'; readonly startedAt: number; readonly toolLabel: string }
  | { readonly kind: 'cooldown'; readonly startedAt: number; readonly nextStepAt: number };

export interface AgentPhaseBanner {
  readonly active: boolean;
  readonly kind: AgentRunPhase['kind'];
  readonly tone: 'idle' | 'active' | 'warn' | 'cooldown';
  readonly label: string;
  readonly elapsedSeconds: number;
  readonly remainingSeconds?: number;
  readonly isSlowWarning: boolean;
  readonly canCancelStep: boolean;
}

export function describeAgentRunPhase(phase: AgentRunPhase, nowMs = Date.now()): AgentPhaseBanner {
  if (phase.kind === 'idle') {
    return {
      active: false,
      kind: 'idle',
      tone: 'idle',
      label: '待命',
      elapsedSeconds: 0,
      isSlowWarning: false,
      canCancelStep: false,
    };
  }

  if (phase.kind === 'requesting_llm') {
    const elapsedMs = Math.max(0, nowMs - phase.startedAt);
    const elapsedSeconds = Number((elapsedMs / 1000).toFixed(1));
    const isSlowWarning = elapsedMs >= SLOW_LLM_WARNING_THRESHOLD_MS;
    const modelLabel = phase.model.trim() || 'LLM';
    const baseText = `⏳ 正在请求模型推理 (${modelLabel} · 已等待 ${elapsedSeconds.toFixed(1)}s)`;
    return {
      active: true,
      kind: 'requesting_llm',
      tone: isSlowWarning ? 'warn' : 'active',
      label: isSlowWarning ? `${baseText} · 模型响应较慢，仍在等待返回...` : `${baseText}...`,
      elapsedSeconds,
      isSlowWarning,
      canCancelStep: true,
    };
  }

  if (phase.kind === 'executing_action') {
    const elapsedMs = Math.max(0, nowMs - phase.startedAt);
    const elapsedSeconds = Number((elapsedMs / 1000).toFixed(1));
    return {
      active: true,
      kind: 'executing_action',
      tone: 'active',
      label: `⚙️ 正在执行动作 (${phase.toolLabel} · ${elapsedSeconds.toFixed(1)}s)...`,
      elapsedSeconds,
      isSlowWarning: false,
      canCancelStep: false,
    };
  }

  const remainMs = Math.max(0, phase.nextStepAt - nowMs);
  const remainingSeconds = Number((remainMs / 1000).toFixed(1));
  const elapsedSeconds = Number((Math.max(0, nowMs - phase.startedAt) / 1000).toFixed(1));
  return {
    active: true,
    kind: 'cooldown',
    tone: 'cooldown',
    label: `⏱️ 下一步冷却倒计时 (${remainingSeconds.toFixed(1)}s)...`,
    elapsedSeconds,
    remainingSeconds,
    isSlowWarning: false,
    canCancelStep: false,
  };
}

export interface AgentQueryBadge {
  readonly label: string;
  readonly highlight?: boolean;
  readonly muted?: boolean;
}

export interface AgentQueryPreview {
  readonly kind: 'storage' | 'places' | 'facilities' | 'recipes' | 'tech_skills' | 'state' | 'script' | 'skill';
  readonly summaryLabel: string;
  readonly badges: readonly AgentQueryBadge[];
  readonly overflowCount: number;
  readonly logLines?: readonly string[];
}

export interface AgentActionRawDebug {
  readonly toolName: string;
  readonly args: Record<string, unknown>;
  readonly ok: boolean;
  readonly errorCode?: string;
  readonly errorReason?: string;
  readonly data?: unknown;
}

export interface AgentActionCardMeta {
  readonly icon: string;
  readonly title: string;
  readonly targetSummary: string;
  readonly ok: boolean;
  readonly statusLabel: string;
  readonly notePreview?: string;
  readonly queryPreview?: AgentQueryPreview;
  readonly rawDebug: AgentActionRawDebug;
}

type NameLookup = Readonly<Record<string, string>>;

function lookName(id: unknown, lookup?: NameLookup): string {
  if (typeof id !== 'string' || !id.trim()) return '';
  const key = id.trim();
  if (key === 'all') return '全部';
  if (lookup && lookup[key]) return lookup[key]!;
  // Strip common chain suffixes such as *Update / *Crop gracefully if raw key is passed
  const stripped = key.replace(/(Update|Crop)$/, '');
  if (stripped && lookup && lookup[stripped]) return lookup[stripped]!;
  return key;
}

function fmtQty(count: unknown): string {
  if (count === 'all') return ' ×全部';
  const n = Number(count);
  if (Number.isFinite(n) && n > 1) return ` ×${Math.floor(n)}`;
  return '';
}

const SLOT_LABELS: Readonly<Record<string, string>> = {
  weapon: '武器槽',
  head: '头部',
  body: '身体',
  hand: '手部',
  foot: '足部',
  neck: '颈部',
};

const STATION_LABELS: Readonly<Record<string, string>> = {
  make: '工坊制造',
  cook: '篝火烹饪',
  alchemy: '炼金合成',
  magic: '魔法研习',
  all: '全部工坊',
};

const BOX_LABELS: Readonly<Record<string, string>> = {
  bag: '背包',
  bigBox: '大箱子',
};

export interface ToolDisplayDescriptor {
  readonly icon: string;
  readonly title: string;
  readonly targetSummary: string;
}

export function describeToolCallAction(
  toolName: string,
  args: Record<string, unknown>,
  lookup?: NameLookup
): ToolDisplayDescriptor {
  // Meta / Scratchpad / Sandbox / Voyager Skills
  if (toolName === 'update_notes') {
    return { icon: '📝', title: '更新计划笔记', targetSummary: '' };
  }
  if (toolName === 'run_script') {
    return { icon: '⚡', title: '执行沙箱脚本', targetSummary: 'CodeAct 多步编排' };
  }
  if (toolName === 'save_skill') {
    return { icon: '🧩', title: '保存复用技能', targetSummary: String(args.name ?? '') };
  }
  if (toolName === 'run_skill') {
    return { icon: '▶️', title: '调用复用技能', targetSummary: String(args.name ?? '') };
  }
  if (toolName === 'get_skill') {
    return { icon: '🔍', title: '检视技能源码', targetSummary: String(args.name ?? '') };
  }
  if (toolName === 'delete_skill') {
    return { icon: '🗑️', title: '移除技能', targetSummary: String(args.name ?? '') };
  }

  // Compact: query + Granular read-only queries
  if (toolName === 'query' || toolName === 'get_state' || toolName === 'inspect_storage' || toolName === 'list_recipes' || toolName === 'list_tech_and_skills' || toolName === 'list_places' || toolName === 'list_facilities') {
    const scope =
      toolName === 'query'
        ? String(args.scope ?? '')
        : toolName === 'get_state'
          ? 'state'
          : toolName === 'inspect_storage'
            ? 'storage'
            : toolName === 'list_recipes'
              ? 'recipes'
              : toolName === 'list_tech_and_skills'
                ? 'tech_skills'
                : toolName === 'list_places'
                  ? 'places'
                  : 'facilities';
    if (scope === 'storage') return { icon: '📦', title: '查询仓库物资', targetSummary: '大箱子库存' };
    if (scope === 'places') return { icon: '🗺️', title: '查询可前往地点', targetSummary: '大地图路线' };
    if (scope === 'facilities') return { icon: '🏕️', title: '查询营地设施', targetSummary: '建造 / 升级 / 农田' };
    if (scope === 'recipes') {
      const st = String(args.station ?? 'all');
      const stLabel = STATION_LABELS[st] ?? st;
      const only = args.craftableOnly ? ' · 仅可制作' : '';
      return { icon: '📜', title: '查询制作配方', targetSummary: `${stLabel}${only}` };
    }
    if (scope === 'tech_skills') return { icon: '🔬', title: '查询科技与技能', targetSummary: '研发 / 学院进修' };
    if (scope === 'state') return { icon: '🧭', title: '查询当前状态', targetSummary: '体征与周边环境' };
    return { icon: '🔎', title: '状态查询', targetSummary: scope || '未知范围' };
  }

  // Compact: explore + Granular travel / return_home / collect / scavenge / hunt / take_ground_loot
  if (toolName === 'explore' || ['travel', 'return_home', 'collect', 'scavenge', 'hunt', 'take_ground_loot'].includes(toolName)) {
    const action = toolName === 'explore' ? String(args.action ?? '') : toolName === 'take_ground_loot' ? 'take_loot' : toolName;
    const placeName = lookName(args.placeId, lookup);
    if (action === 'travel') return { icon: '🧭', title: '前往地点', targetSummary: placeName || '未知目的地' };
    if (action === 'return_home') return { icon: '🏕️', title: '返回营地', targetSummary: '' };
    if (action === 'collect') {
      const resName = lookName(args.resourceId, lookup);
      const qty = fmtQty(args.times);
      const where = placeName ? `${placeName} · ` : '';
      return { icon: '⛏️', title: '野外采集', targetSummary: `${where}${resName || '资源'}${qty}` };
    }
    if (action === 'scavenge') return { icon: '🔎', title: '野外拾荒', targetSummary: placeName || '当前地点' };
    if (action === 'hunt') return { icon: '🏹', title: '野外狩猎', targetSummary: placeName || '当前地点' };
    if (action === 'take_loot') {
      const item = lookName(args.itemId ?? 'all', lookup);
      return { icon: '🎒', title: '拾取战利品', targetSummary: `${item}${fmtQty(args.count)}` };
    }
    return { icon: '🧭', title: '野外行动', targetSummary: action };
  }

  // Compact: craft_or_cook + Granular craft / cook
  if (toolName === 'craft_or_cook' || toolName === 'craft' || toolName === 'cook') {
    const station = toolName === 'cook' ? 'cook' : String(args.station ?? 'make');
    const itemName = lookName(args.recipeId ?? args.outputItemId, lookup);
    const qty = fmtQty(args.count);
    if (station === 'cook') return { icon: '🍳', title: '篝火烹饪', targetSummary: `${itemName}${qty}` };
    if (station === 'alchemy') return { icon: '⚗️', title: '炼金合成', targetSummary: `${itemName}${qty}` };
    if (station === 'magic') return { icon: '🔮', title: '魔法制作', targetSummary: `${itemName}${qty}` };
    return { icon: '⚒️', title: '工坊制造', targetSummary: `${itemName}${qty}` };
  }

  // Compact: camp_facility + Granular camp facility tools
  if (
    toolName === 'camp_facility' ||
    [
      'build',
      'upgrade_building_chain',
      'plant_crop',
      'harvest_crop',
      'set_trap',
      'harvest_trap',
      'remove_trap',
      'start_brewing',
      'harvest_brewing',
      'draw_well_water',
      'use_toilet',
      'sleep',
    ].includes(toolName)
  ) {
    const actionMap: Record<string, string> = {
      build: 'build',
      upgrade_building_chain: 'upgrade',
      plant_crop: 'plant',
      harvest_crop: 'harvest_crop',
      set_trap: 'set_trap',
      harvest_trap: 'harvest_trap',
      remove_trap: 'remove_trap',
      start_brewing: 'brew',
      harvest_brewing: 'harvest_brew',
      draw_well_water: 'draw_water',
      use_toilet: 'toilet',
      sleep: 'sleep',
    };
    const action = toolName === 'camp_facility' ? String(args.action ?? '') : (actionMap[toolName] ?? toolName);
    if (action === 'build') {
      return { icon: '🏗️', title: '建造设施', targetSummary: lookName(args.buildingId, lookup) };
    }
    if (action === 'upgrade') {
      const target = lookName(args.upgradeId, lookup) || lookName(args.chainId, lookup) || lookName(args.buildingId, lookup);
      return { icon: '🔨', title: '设施升级', targetSummary: target };
    }
    if (action === 'plant') {
      return { icon: '🌱', title: '农田播种', targetSummary: lookName(args.cropId ?? args.itemId, lookup) };
    }
    if (action === 'harvest_crop') {
      return { icon: '🌾', title: '收获农作物', targetSummary: String(args.slotId ?? '') };
    }
    if (action === 'set_trap') {
      return { icon: '🪤', title: '布设陷阱', targetSummary: lookName(args.trapId, lookup) };
    }
    if (action === 'harvest_trap') {
      return { icon: '🥩', title: '收取陷阱猎物', targetSummary: String(args.slotId ?? '') };
    }
    if (action === 'remove_trap') {
      return { icon: '🧹', title: '拆除陷阱', targetSummary: String(args.slotId ?? '') };
    }
    if (action === 'brew') {
      return { icon: '🍺', title: '酿造饮品', targetSummary: lookName(args.recipeId, lookup) };
    }
    if (action === 'harvest_brew') {
      return { icon: '🍶', title: '取出酿酒', targetSummary: String(args.slotId ?? '') };
    }
    if (action === 'draw_water') {
      const amt = args.amount !== undefined ? `${args.amount} 份` : '1 份';
      return { icon: '💧', title: '水井打水', targetSummary: amt };
    }
    if (action === 'toilet') {
      const ta = String(args.toiletAction ?? args.action ?? 'excrete');
      return { icon: '🚿', title: '使用卫生间', targetSummary: ta === 'shower' ? '沐浴舒缓' : '排泄积肥' };
    }
    if (action === 'sleep') {
      const hrs = args.hours !== undefined ? `${args.hours}h` : '休息';
      return { icon: '🛏️', title: '营地睡眠', targetSummary: hrs };
    }
    return { icon: '🏕️', title: '营地操作', targetSummary: action };
  }

  // Compact: inventory + Granular inventory tools
  if (
    toolName === 'inventory' ||
    [
      'use_item',
      'equip_item',
      'unequip_slot',
      'drop_bag_item',
      'transfer_item',
      'transfer_materials_to_box',
      'transfer_all_to_box',
      'sort_container',
      'toggle_security_item',
      'set_quick_weapons',
    ].includes(toolName)
  ) {
    const actionMap: Record<string, string> = {
      use_item: 'use',
      equip_item: 'equip',
      unequip_slot: 'unequip',
      drop_bag_item: 'drop',
      transfer_item: 'transfer',
      transfer_materials_to_box: 'store_materials',
      transfer_all_to_box: 'store_all',
      sort_container: 'sort',
      toggle_security_item: 'toggle_security',
      set_quick_weapons: 'set_quick_weapons',
    };
    const action = toolName === 'inventory' ? String(args.action ?? '') : (actionMap[toolName] ?? toolName);
    const itemName = lookName(args.itemId, lookup);
    const qty = fmtQty(args.count);
    if (action === 'use') return { icon: '🧪', title: '使用物品', targetSummary: `${itemName}${qty}` };
    if (action === 'equip') return { icon: '🛡️', title: '穿戴装备', targetSummary: itemName };
    if (action === 'unequip') return { icon: '🔓', title: '卸下装备', targetSummary: SLOT_LABELS[String(args.slot ?? '')] ?? String(args.slot ?? '') };
    if (action === 'drop') return { icon: '🗑️', title: '丢弃物品', targetSummary: `${itemName}${qty}` };
    if (action === 'transfer') {
      const toLabel = BOX_LABELS[String(args.toBox ?? '')] ?? String(args.toBox ?? '');
      return { icon: '📦', title: `转移至${toLabel || '容器'}`, targetSummary: `${itemName}${qty}` };
    }
    if (action === 'store_materials') return { icon: '📥', title: '一键存入材料', targetSummary: '背包 → 大箱子' };
    if (action === 'store_all') return { icon: '📥', title: '存入全部未装备物品', targetSummary: '背包 → 大箱子' };
    if (action === 'sort') return { icon: '🧹', title: '整理容器', targetSummary: BOX_LABELS[String(args.boxId ?? 'bag')] ?? '背包' };
    if (action === 'toggle_security') return { icon: '🔒', title: '切换保险箱保护', targetSummary: itemName };
    if (action === 'set_quick_weapons') {
      const wids = Array.isArray(args.weaponIds) ? args.weaponIds.map((w) => lookName(w, lookup)).filter(Boolean) : [];
      return { icon: '⚔️', title: '配置快捷武器', targetSummary: wids.join(' / ') || '清空' };
    }
    return { icon: '🎒', title: '物品管理', targetSummary: action };
  }

  // Compact: social_event + Granular trade/event/faction/theft
  if (
    toolName === 'social_event' ||
    ['trade', 'execute_barter', 'feed_tramp', 'trigger_town_event', 'resolve_event', 'choose_faction', 'attempt_theft'].includes(toolName)
  ) {
    const actionMap: Record<string, string> = {
      trade: 'trade',
      execute_barter: 'barter',
      feed_tramp: 'feed_tramp',
      trigger_town_event: 'town_event',
      resolve_event: 'resolve_event',
      choose_faction: 'choose_faction',
      attempt_theft: 'theft',
    };
    const action = toolName === 'social_event' ? String(args.action ?? '') : (actionMap[toolName] ?? toolName);
    if (action === 'trade') return { icon: '🪙', title: '商队购买', targetSummary: `${lookName(args.tradeId, lookup)}${fmtQty(args.count)}` };
    if (action === 'barter') return { icon: '⚖️', title: '集市易物', targetSummary: `${lookName(args.tradeId, lookup)}${fmtQty(args.count)}` };
    if (action === 'feed_tramp') return { icon: '🥖', title: '施舍流浪汉', targetSummary: lookName(args.foodItemId, lookup) };
    if (action === 'town_event') return { icon: '🏘️', title: '触发城镇事件', targetSummary: '' };
    if (action === 'resolve_event') return { icon: '📜', title: '交互奇遇事件', targetSummary: lookName(args.eventId, lookup) };
    if (action === 'choose_faction') return { icon: '🚩', title: '选择阵营', targetSummary: lookName(args.factionId, lookup) };
    if (action === 'theft') return { icon: '🗡️', title: '暗影偷窃', targetSummary: '' };
    return { icon: '📜', title: '社交与奇遇', targetSummary: action };
  }

  // Compact: progression + Granular science / skill / reincarnate
  if (toolName === 'progression' || ['research_science', 'learn_skill', 'reincarnate'].includes(toolName)) {
    const action = toolName === 'progression' ? String(args.action ?? '') : toolName;
    if (action === 'research_science') return { icon: '🔬', title: '研发科技', targetSummary: lookName(args.scienceId, lookup) };
    if (action === 'learn_skill') return { icon: '🎓', title: '学习技能', targetSummary: lookName(args.skillId, lookup) };
    if (action === 'reincarnate') return { icon: '✨', title: '轮回转生', targetSummary: '' };
    return { icon: '🔬', title: '成长进阶', targetSummary: action };
  }

  // Compact: combat + Granular start_combat / combat_action
  if (toolName === 'combat' || toolName === 'start_combat' || toolName === 'combat_action') {
    const action = toolName === 'start_combat' ? 'start' : String(args.action ?? 'attack');
    if (action === 'start') return { icon: '⚔️', title: '发起战斗', targetSummary: lookName(args.monsterId, lookup) };
    if (action === 'flee') return { icon: '🏃', title: '战斗撤离', targetSummary: '尝试跑路' };
    if (action === 'use_item') return { icon: '🧪', title: '战斗用物', targetSummary: lookName(args.itemId, lookup) };
    const wpn = lookName(args.weaponId, lookup);
    return { icon: '⚔️', title: '战斗攻击', targetSummary: wpn || '当前武器' };
  }

  // Compact: dungeon + Granular dungeon_step
  if (toolName === 'dungeon' || toolName === 'dungeon_step') {
    const action = String(args.action ?? '');
    const map: Record<string, string> = {
      enter: '进入地牢',
      next_room: '探索下一室',
      next_stair: '深入下一层',
      leave: '撤离地牢',
      boss: '挑战魔王',
    };
    return { icon: '🕯️', title: '古老地牢', targetSummary: map[action] ?? action };
  }

  return { icon: '🔧', title: toolName, targetSummary: '' };
}

export function summarizeToolCallLabel(
  toolName: string,
  args: Record<string, unknown>,
  lookup?: NameLookup
): string {
  const desc = describeToolCallAction(toolName, args, lookup);
  return desc.targetSummary ? `${desc.icon} ${desc.title} · ${desc.targetSummary}` : `${desc.icon} ${desc.title}`;
}

function buildQueryPreview(
  toolName: string,
  args: Record<string, unknown>,
  data: unknown,
  lookup?: NameLookup
): AgentQueryPreview | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const obj = data as Record<string, unknown>;

  // 1. Storage (inspect_storage or query({ scope: 'storage' }))
  if (toolName === 'inspect_storage' || (toolName === 'query' && args.scope === 'storage')) {
    const owned = Boolean(obj.owned);
    const used = Number(obj.used ?? 0);
    const cap = Number(obj.capacity ?? 0);
    const items = Array.isArray(obj.items) ? (obj.items as Array<Record<string, unknown>>) : [];
    if (!owned) {
      return {
        kind: 'storage',
        summaryLabel: '📦 尚未建造大箱子',
        badges: [],
        overflowCount: 0,
      };
    }
    const maxBadges = 8;
    const badges: AgentQueryBadge[] = items.slice(0, maxBadges).map((it) => ({
      label: `${String(it.name ?? lookName(it.id, lookup))} ×${Number(it.count ?? 0)}`,
    }));
    return {
      kind: 'storage',
      summaryLabel: `📦 仓库 ${used}/${cap} 格${items.length === 0 ? '（空）' : ''}`,
      badges,
      overflowCount: Math.max(0, items.length - maxBadges),
    };
  }

  // 2. Places (list_places or query({ scope: 'places' }))
  if (toolName === 'list_places' || (toolName === 'query' && args.scope === 'places')) {
    const places = Array.isArray(obj.places) ? (obj.places as Array<Record<string, unknown>>) : [];
    const curId = typeof obj.currentPlaceId === 'string' ? obj.currentPlaceId : null;
    const maxBadges = 7;
    const badges: AgentQueryBadge[] = places.slice(0, maxBadges).map((p) => {
      const pid = String(p.placeId ?? '');
      const name = String(p.name ?? lookName(pid, lookup));
      const hrs = p.travelHours !== undefined ? ` ${p.travelHours}h` : '';
      return {
        label: `${name}${hrs}`,
        highlight: curId === pid,
      };
    });
    return {
      kind: 'places',
      summaryLabel: `🗺️ 已解锁 ${places.length} 处地点`,
      badges,
      overflowCount: Math.max(0, places.length - maxBadges),
    };
  }

  // 3. Facilities (list_facilities or query({ scope: 'facilities' }))
  if (toolName === 'list_facilities' || (toolName === 'query' && args.scope === 'facilities')) {
    const unbuilt = Array.isArray(obj.unbuiltBuildings) ? (obj.unbuiltBuildings as Array<Record<string, unknown>>) : [];
    const upgrades = Array.isArray(obj.upgrades) ? (obj.upgrades as Array<Record<string, unknown>>) : [];
    const crops = Array.isArray(obj.farmCrops) ? (obj.farmCrops as Array<Record<string, unknown>>) : [];
    const canBuildList = unbuilt.filter((b) => Boolean(b.canBuild));
    const canUpgradeList = upgrades.filter((u) => Boolean(u.canUpgrade));
    const canPlantList = crops.filter((c) => Boolean(c.canPlant));

    const badges: AgentQueryBadge[] = [];
    for (const b of canBuildList.slice(0, 3)) {
      badges.push({ label: `可建:${String(b.name ?? b.buildingId)}`, highlight: true });
    }
    for (const u of canUpgradeList.slice(0, 3)) {
      badges.push({ label: `可升:${String(u.name ?? u.chainId)}`, highlight: true });
    }
    for (const c of canPlantList.slice(0, 2)) {
      badges.push({ label: `可种:${String(c.name ?? c.cropId)}`, highlight: true });
    }
    if (badges.length === 0) {
      for (const b of unbuilt.slice(0, 4)) {
        badges.push({ label: `待建:${String(b.name ?? b.buildingId)}`, muted: true });
      }
    }
    const totalReady = canBuildList.length + canUpgradeList.length + canPlantList.length;
    return {
      kind: 'facilities',
      summaryLabel: `🏕️ 待建 ${unbuilt.length} · 可立即执行 ${totalReady} 项`,
      badges,
      overflowCount: Math.max(0, unbuilt.length - 4),
    };
  }

  // 4. Recipes (list_recipes or query({ scope: 'recipes' }))
  if (toolName === 'list_recipes' || (toolName === 'query' && args.scope === 'recipes')) {
    const recMap = (obj.recipes && typeof obj.recipes === 'object' ? obj.recipes : {}) as Record<string, unknown>;
    const allRecs: Array<Record<string, unknown>> = [];
    for (const list of Object.values(recMap)) {
      if (Array.isArray(list)) {
        for (const r of list) {
          if (r && typeof r === 'object') allRecs.push(r as Record<string, unknown>);
        }
      }
    }
    const craftable = allRecs.filter((r) => Boolean(r.canCraft));
    const source = craftable.length > 0 ? craftable : allRecs;
    const maxBadges = 7;
    const badges: AgentQueryBadge[] = source.slice(0, maxBadges).map((r) => ({
      label: String(r.name ?? lookName(r.id, lookup)),
      highlight: Boolean(r.canCraft),
      muted: !r.canCraft,
    }));
    return {
      kind: 'recipes',
      summaryLabel: `📜 共 ${allRecs.length} 项配方（当前可制作 ${craftable.length} 项）`,
      badges,
      overflowCount: Math.max(0, source.length - maxBadges),
    };
  }

  // 5. Tech & Skills (list_tech_and_skills or query({ scope: 'tech_skills' }))
  if (toolName === 'list_tech_and_skills' || (toolName === 'query' && args.scope === 'tech_skills')) {
    const done = Array.isArray(obj.completedScienceIds) ? obj.completedScienceIds : [];
    const science = Array.isArray(obj.science) ? (obj.science as Array<Record<string, unknown>>) : [];
    const skills = Array.isArray(obj.skills) ? (obj.skills as Array<Record<string, unknown>>) : [];
    const canRes = science.filter((s) => Boolean(s.canResearch));
    const canLearn = skills.filter((s) => Boolean(s.canLearn));

    const badges: AgentQueryBadge[] = [];
    for (const s of canRes.slice(0, 4)) {
      badges.push({ label: `可研:${String(s.name ?? s.id)}`, highlight: true });
    }
    for (const sk of canLearn.slice(0, 3)) {
      badges.push({ label: `可学:${String(sk.name ?? sk.id)}`, highlight: true });
    }
    if (badges.length === 0) {
      for (const s of science.filter((x) => Boolean(x.unlocked)).slice(0, 4)) {
        badges.push({ label: `待研:${String(s.name ?? s.id)}`, muted: true });
      }
    }
    return {
      kind: 'tech_skills',
      summaryLabel: `🔬 已研科技 ${done.length} 项 · 可研发 ${canRes.length} / 可进修 ${canLearn.length}`,
      badges,
      overflowCount: Math.max(0, canRes.length + canLearn.length - badges.length),
    };
  }

  // 6. Hot state query (get_state or query({ scope: 'state' }))
  if (toolName === 'get_state' || (toolName === 'query' && args.scope === 'state')) {
    const timeObj = (obj.time && typeof obj.time === 'object' ? obj.time : {}) as Record<string, unknown>;
    const bagObj = (obj.bag && typeof obj.bag === 'object' ? obj.bag : {}) as Record<string, unknown>;
    const day = timeObj.day ?? '?';
    const place = String(timeObj.placeName ?? timeObj.scene ?? '');
    const bagLabel =
      bagObj.used !== undefined && bagObj.capacity !== undefined
        ? `背包 ${bagObj.used}/${bagObj.capacity}`
        : String(bagObj.loadDesc ?? '');
    const badges: AgentQueryBadge[] = [];
    if (place) badges.push({ label: `位置:${place}`, highlight: true });
    if (bagLabel) badges.push({ label: bagLabel });
    return {
      kind: 'state',
      summaryLabel: `🧭 第 ${day} 日状态快照`,
      badges,
      overflowCount: 0,
    };
  }

  // 7. Sandbox script / Voyager skill run
  if (toolName === 'run_script' || toolName === 'run_skill') {
    const steps = Number(obj.actionsExecuted ?? 0);
    const logs = Array.isArray(obj.logs) ? obj.logs.map((l) => String(l)).slice(0, 3) : [];
    const badges: AgentQueryBadge[] = [{ label: `执行 ${steps} 步动作`, highlight: steps > 0 }];
    if (typeof obj.skill === 'string') {
      badges.push({ label: `${obj.skill} v${obj.version ?? 1}` });
    }
    return {
      kind: 'script',
      summaryLabel: `⚡ 脚本执行完成（共推进 ${steps} 步）`,
      badges,
      overflowCount: 0,
      ...(logs.length > 0 ? { logLines: logs } : {}),
    };
  }

  // 8. Voyager skill metadata (save_skill / get_skill)
  if (toolName === 'save_skill' || toolName === 'get_skill') {
    const name = String(obj.name ?? args.name ?? '');
    const ver = obj.version !== undefined ? `v${obj.version}` : '';
    return {
      kind: 'skill',
      summaryLabel: `🧩 技能 ${name} ${ver}`.trim(),
      badges: obj.description ? [{ label: String(obj.description).slice(0, 48) }] : [],
      overflowCount: 0,
    };
  }

  return undefined;
}

function summarizeNoteSingleLine(rawNotes: string, maxChars = 72): string {
  const compact = rawNotes.replace(/\s+/g, ' ').trim();
  if (!compact) return '（已清空笔记）';
  return compact.length > maxChars ? `${compact.slice(0, maxChars)}…` : compact;
}

export function formatGamifiedToolCard(
  toolName: string,
  args: Record<string, unknown>,
  toolResult: Pick<AgentToolResult, 'ok' | 'errorCode' | 'errorReason' | 'data'>,
  lookup?: NameLookup
): { readonly card: AgentActionCardMeta; readonly plainTextMessage: string } {
  const desc = describeToolCallAction(toolName, args, lookup);
  const ok = toolResult.ok;
  const errText = toolResult.errorReason ?? toolResult.errorCode ?? '执行失败';
  const statusLabel = ok ? '✓ 成功' : `✗ ${errText}`;

  const rawDebug: AgentActionRawDebug = {
    toolName,
    args,
    ok,
    ...(toolResult.errorCode ? { errorCode: toolResult.errorCode } : {}),
    ...(toolResult.errorReason ? { errorReason: toolResult.errorReason } : {}),
    ...(toolResult.data !== undefined ? { data: toolResult.data } : {}),
  };

  // Special deduplication for `update_notes`: never repeat the full note string in both args and data!
  if (toolName === 'update_notes') {
    const noteStr = typeof args.notes === 'string' ? args.notes : '';
    const charLen = noteStr.trim().length;
    const oneLine = summarizeNoteSingleLine(noteStr);
    const notePreview = charLen > 0 ? `共 ${charLen} 字：${oneLine}` : '已清空当前计划笔记';
    const card: AgentActionCardMeta = {
      icon: desc.icon,
      title: desc.title,
      targetSummary: charLen > 0 ? `${charLen} 字` : '清空',
      ok,
      statusLabel,
      notePreview,
      rawDebug,
    };
    const plainTextMessage = ok
      ? `${desc.icon} ${desc.title} -> ✓ ${notePreview}`
      : `${desc.icon} ${desc.title} -> 失败：${errText}`;
    return { card, plainTextMessage };
  }

  const queryPreview = ok ? buildQueryPreview(toolName, args, toolResult.data, lookup) : undefined;
  const card: AgentActionCardMeta = {
    icon: desc.icon,
    title: desc.title,
    targetSummary: desc.targetSummary,
    ok,
    statusLabel,
    ...(queryPreview ? { queryPreview } : {}),
    rawDebug,
  };

  const head = desc.targetSummary ? `${desc.icon} ${desc.title} · ${desc.targetSummary}` : `${desc.icon} ${desc.title}`;
  if (!ok) {
    return {
      card,
      plainTextMessage: `${head} -> 失败：${errText}`,
    };
  }

  if (queryPreview) {
    const badgeTail =
      queryPreview.badges.length > 0
        ? ` [${queryPreview.badges.map((b) => b.label).join('、')}${queryPreview.overflowCount > 0 ? ` 等 +${queryPreview.overflowCount} 项` : ''}]`
        : '';
    return {
      card,
      plainTextMessage: `${head} -> ✓ ${queryPreview.summaryLabel}${badgeTail}`,
    };
  }

  return {
    card,
    plainTextMessage: `${head} -> ✓ 成功`,
  };
}
