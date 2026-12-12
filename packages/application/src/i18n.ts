export type Locale = 'zh-CN' | 'en-US';

const ZH_CN = {
  // 6 Core Vitals (strictly aligned with legacy/src/data.js)
  'vital.hp': '生命',
  'vital.full': '满腹',
  'vital.moist': '水分',
  'vital.ps': '体力',
  'vital.san': '精神',
  'vital.temp': '体温',

  // High-frequency UI terms
  'ui.nightWarning': '🌙 野外夜幕降临 · 精神流失中',
  'ui.sleepDesc': '回复体力、生命与精神',
  'ui.toiletShower': '淋浴（回精神）',
  'ui.sleepFloor': '地板',
  'season.spring': '春',
  'season.summer': '夏',
  'season.autumn': '秋',
  'season.winter': '冬',
  'res.tier.0': '很少',
  'res.tier.1': '较少',
  'res.tier.2': '一般',
  'res.tier.3': '较多',
  'res.tier.4': '大量',
  'ui.trampHint': '（每次施舍回复精神；饮品按 0.5 折算；满 50 解锁银溪镇）',
  'ui.sanityCollapse': '精神崩溃',
  'ui.insufficientSan': '精神不足',
  'ui.actionRejectedFallback': '操作未满足执行条件',
  'ui.winterAlcoBanner': '❄️ 啤酒桶结冰了，无法发酵（冬季暂停酿造）。',
  'ui.winterFarmBanner': '❄️ 在冬天，所有农作物将停止生长（冬季暂停种植）。',
  'ui.winterSleepBanner': '❄️ 冬季严寒，需先在科研台研发 [火炕] 后才可入睡。',
  'ui.btnWinterAlco': '冬季停酿',
  'ui.btnWinterFarm': '冬季停种',
  'ui.btnSlotsFull': '槽位已满',
  'ui.btnMissingMaterials': '材料不足',

  // Log templates
  'log.itemGained': '获得物资：{name} ×{count}',
  'log.itemConsumed': '消耗物资：{name} ×{count}',
  'log.actionRejected': '无法执行该操作（{reason}）',

  // Full Engine Error Codes (zero uppercase English leakage)
  'error.ALCO_NOT_BUILT': '尚未建造酿酒桶',
  'error.ALCO_NOT_READY': '酿酒尚未发酵完成',
  'error.ALCO_SLOTS_FULL': '酿酒槽位已满',
  'error.ALREADY_IDENTIFIED': '该秘药已鉴定完毕，无需重复化验',
  'error.BAG_FULL': '背包已满',
  'error.BARTER_REJECTED': '交易出价或库存不满足条件',
  'error.BASE_BUILDING_NOT_OWNED': '需先建造基础建筑',
  'error.BIG_BOX_NOT_BUILT': '尚未建造大箱子',
  'error.BUILDING_ALREADY_BUILT': '该建筑已建成，无需重复建造；如需升级设施请调用 upgrade 或查询 facilities',
  'error.BUILDING_LOCKED': '需先建造前置建筑',
  'error.BUILDING_PREREQUISITE_LOCKED': '尚未满足建筑前置条件',
  'error.CATALYST_UNIDENTIFIED': '未鉴定的秘药无法直接作为锻造触媒，请先在科研台化验或试饮揭晓',
  'error.COOLDOWN_ACTIVE': '该行动正在冷却中',
  'error.CROP_NOT_READY': '作物尚未成熟',
  'error.DUNGEON_MAX_FLOOR': '已抵达地牢最深层',
  'error.EVENT_ALREADY_RESOLVED': '该事件已完成',
  'error.EVENT_LOCKED': '需先完成前置事件',
  'error.EVENT_PREREQUISITE_LOCKED': '尚未满足事件前置条件',
  'error.FACTION_ALREADY_CHOSEN': '已加入其他阵营',
  'error.FARM_NOT_BUILT': '尚未建造农田',
  'error.FARM_SLOTS_FULL': '农田槽位已满',
  'error.INSUFFICIENT_FUEL': '生火燃料不足',
  'error.INSUFFICIENT_ITEMS': '物品数量不足',
  'error.INSUFFICIENT_MATERIALS': '材料不足',
  'error.INSUFFICIENT_PAYMENT': '支付物资不足',
  'error.INSUFFICIENT_PS': '体力不足',
  'error.INSUFFICIENT_SANITY': '精神不足',
  'error.INSUFFICIENT_STAMINA': '体力不足',
  'error.INVALID_CATALYST': '该物品不能作为锻造触媒',
  'error.INVALID_CONTAINER': '无效的存储容器',
  'error.INVALID_COUNT': '数量无效',
  'error.INVALID_WEAPON': '无效的武器',
  'error.ITEM_NOT_IN_BAG': '背包中无此物品',
  'error.MISSING_ITEM_ID': '未指定物品',
  'error.EMPTY_TACTIC': '请填写一句话战术方案',
  'error.INVALID_WAGER_COUNT': '需从背包选择 1–3 种真实道具作为筹码',
  'error.MISSING_TOOL': '背包缺少所需采集工具',
  'error.MUST_BE_AT_HOME': '需返回营地才可执行',
  'error.NOTHING_TO_SCAVENGE': '此处无可拾荒物资',
  'error.NOT_AT_PLACE': '当前不在该野外地点',
  'error.NOT_AT_THEFT_PLACE': '当前地点无法执行潜行偷窃',
  'error.NOT_AT_TRADE_PLACE': '当前不在交易地点',
  'error.NOT_IN_COMBAT': '当前未处于战斗中',
  'error.NOT_IN_DUNGEON': '当前未处于地牢中',
  'error.NOT_REMIX_MODE': '该功能仅在异变挑战 (Remix) 模式下开放',
  'error.NOT_UNIDENTIFIED_POTION': '该物品不是未鉴定的炼金秘药',
  'error.NO_GROUND_LOOT': '临时拾取区为空',
  'error.NO_MONSTERS_HERE': '该区域暂无野兽出没',
  'error.NO_WATER_ITEM': '背包中没有可饮用的水',
  'error.OUT_OF_AMMO': '弹药不足',
  'error.PREREQUISITE_SCIENCE_LOCKED': '需先研发前置科技',
  'error.PREREQUISITE_UPGRADE_LOCKED': '需先完成前置升级',
  'error.RECIPE_NOT_FORGEABLE': '仅武器或防具配方支持掺入锻造触媒',
  'error.RESOURCE_DEPLETED': '该资源点已枯竭',
  'error.RESOURCE_EVENT_LOCKED': '需先完成前置事件解锁该资源点',
  'error.SAME_CONTAINER': '源容器与目标容器相同',
  'error.SCIENCE_ALREADY_COMPLETED': '该科技已研发完成',
  'error.SCIENCE_LOCKED': '需先研发前置科技',
  'error.SECURITY_BOX_FULL': '保险箱槽位已满',
  'error.SHOWER_NOT_UPGRADED': '需先升级大水缸解锁淋浴',
  'error.SKILL_MAX_LEVEL': '该技能已达最高等级',
  'error.TARGET_CONTAINER_FULL': '目标容器空间不足',
  'error.THEFT_ITEM_REQUIRED': '缺少潜行偷窃所需道具',
  'error.THEFT_ON_COOLDOWN': '潜行偷窃冷却中',
  'error.THEFT_UNAVAILABLE': '当前无法潜行偷窃',
  'error.TOILET_NOT_BUILT': '尚未建造卫生间',
  'error.TRADE_DAY_LOCKED': '该商队尚未抵达',
  'error.TRADE_OUT_OF_STOCK': '商人库存不足',
  'error.TRADE_SEASON_LOCKED': '当前季节未开放该交易',
  'error.TRAMP_WANTS_FOOD': '流浪汉需要食物或饮品',
  'error.TRAP_NOT_BUILT': '尚未建造陷阱',
  'error.TRAP_NOT_TRIGGERED': '陷阱尚未捕获猎物',
  'error.TRAP_SLOTS_FULL': '陷阱槽位已满',
  'error.UNKNOWN_ALCO_RECIPE': '未知酿酒配方',
  'error.UNKNOWN_ALCO_SLOT': '无效的酿酒槽位',
  'error.UNKNOWN_BOSS': '未知首领目标',
  'error.UNKNOWN_BUILDING': '未知建筑',
  'error.UNKNOWN_CONTAINER': '未知容器',
  'error.UNKNOWN_COOK_RECIPE': '未知食谱',
  'error.UNKNOWN_CROP': '未知作物',
  'error.UNKNOWN_DUNGEON_FLOOR': '无效的地牢层数',
  'error.UNKNOWN_EVENT': '未知事件',
  'error.UNKNOWN_FACTION': '未知阵营',
  'error.UNKNOWN_FARM_SLOT': '无效的农田槽位',
  'error.UNKNOWN_ITEM': '未知物品',
  'error.UNKNOWN_MONSTER': '未知怪物',
  'error.UNKNOWN_RECIPE': '未知配方',
  'error.UNKNOWN_RESOURCE': '未知资源点',
  'error.UNKNOWN_SCIENCE': '未知科技',
  'error.UNKNOWN_SKILL': '未知技能',
  'error.UNKNOWN_TRADE': '未知交易项',
  'error.UNKNOWN_TRAP': '未知陷阱',
  'error.UNKNOWN_TRAP_SLOT': '无效的陷阱槽位',
  'error.UNKNOWN_UPGRADE': '未知升级项',
  'error.UPGRADE_ALREADY_OWNED': '该升级已完成',
  'error.USE_DEDICATED_HANDLER': '请通过专属交互界面操作',
  'error.WEAPON_NOT_OWNED': '背包中没有该武器',
  'error.WELL_EMPTY': '水井蓄水不足',
  'error.WELL_NOT_BUILT': '尚未建造水井',
  'error.WINTER_ALCO_FROZEN': '冬季严寒，酿酒桶已冻结',
  'error.WINTER_FARM_FROZEN': '冬季严寒，农田无法耕种',
  'error.WINTER_REQUIRES_HEATED_BED': '冬季睡觉需先研发 [火炕]',
} as const;

export type I18nKey = keyof typeof ZH_CN;

const EN_US: Partial<Record<I18nKey, string>> = {
  'vital.hp': 'HP',
  'vital.full': 'Fullness',
  'vital.moist': 'Hydration',
  'vital.ps': 'Stamina',
  'vital.san': 'Spirit',
  'vital.temp': 'Temp',
  'ui.nightWarning': '🌙 Nightfall in wilderness · Spirit draining',
  'ui.sleepDesc': 'Restore Stamina, HP & Spirit',
  'ui.toiletShower': 'Shower (Restore Spirit)',
  'ui.sleepFloor': 'Floor',
  'season.spring': 'Spring',
  'season.summer': 'Summer',
  'season.autumn': 'Autumn',
  'season.winter': 'Winter',
  'res.tier.0': 'Scarce',
  'res.tier.1': 'Low',
  'res.tier.2': 'Moderate',
  'res.tier.3': 'Plentiful',
  'res.tier.4': 'Abundant',
  'ui.sanityCollapse': 'Spirit Collapse',
  'ui.insufficientSan': 'Insufficient Spirit',
  'ui.actionRejectedFallback': 'Requirements not met',
  'ui.winterAlcoBanner': '❄️ The brewing barrel is frozen and cannot ferment in winter.',
  'ui.winterFarmBanner': '❄️ All crops stop growing in winter (planting paused).',
  'ui.winterSleepBanner': '❄️ Freezing winter: research [Heated Bed] before sleeping.',
  'ui.btnWinterAlco': 'Frozen',
  'ui.btnWinterFarm': 'Winter',
  'ui.btnSlotsFull': 'Slots Full',
  'ui.btnMissingMaterials': 'No Mats',
  'log.itemGained': 'Gained: {name} ×{count}',
  'log.itemConsumed': 'Consumed: {name} ×{count}',
  'log.actionRejected': 'Action blocked ({reason})',
  'error.MISSING_TOOL': 'Required tool missing from bag',
  'error.OUT_OF_AMMO': 'Out of ammo',
  'error.INSUFFICIENT_ITEMS': 'Insufficient items',
  'error.INSUFFICIENT_MATERIALS': 'Insufficient materials',
  'error.INSUFFICIENT_PS': 'Insufficient stamina',
  'error.INSUFFICIENT_STAMINA': 'Insufficient stamina',
  'error.INSUFFICIENT_SANITY': 'Insufficient spirit',
  'error.BAG_FULL': 'Bag is full',
  'error.MUST_BE_AT_HOME': 'Must return to camp first',
  'error.BUILDING_ALREADY_BUILT': 'Building is already built; use upgrade or query facilities',
  'error.EMPTY_TACTIC': 'Please enter a short tactic',
  'error.INVALID_WAGER_COUNT': 'Select 1 to 3 valid bag items to wager',
  'error.NOT_REMIX_MODE': 'Only available in Remix mode',
  'error.NOT_UNIDENTIFIED_POTION': 'Item is not an unidentified potion',
  'error.ALREADY_IDENTIFIED': 'Potion is already identified',
  'error.RECIPE_NOT_FORGEABLE': 'Only weapon or armor recipes support forging catalysts',
  'error.INVALID_CATALYST': 'Item cannot be used as a forging catalyst',
  'error.CATALYST_UNIDENTIFIED': 'Unidentified potions must be assayed or tested before forging',
};

const DICTIONARIES: Record<Locale, Partial<Record<I18nKey, string>>> = {
  'zh-CN': ZH_CN,
  'en-US': EN_US,
};

let activeLocale: Locale = 'zh-CN';

export function setLocale(locale: Locale): void {
  activeLocale = locale;
}

export function getLocale(): Locale {
  return activeLocale;
}

export function t(
  key: I18nKey,
  params?: Readonly<Record<string, string | number>>,
  locale: Locale = activeLocale
): string {
  const template = DICTIONARIES[locale]?.[key] ?? ZH_CN[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, k: string) =>
    params[k] !== undefined ? String(params[k]) : `{${k}}`
  );
}

export function getSeasonLabel(season: 'spring' | 'summer' | 'autumn' | 'winter', locale: Locale = activeLocale): string {
  return t(`season.${season}` as I18nKey, undefined, locale);
}

export function getResourceTierLabel(tierIndex: number, locale: Locale = activeLocale): string {
  const clamped = Math.max(0, Math.min(4, Math.floor(tierIndex)));
  return t(`res.tier.${clamped}` as I18nKey, undefined, locale);
}

export function translateErrorCode(code: string, locale: Locale = activeLocale): string {
  const key = `error.${code}` as I18nKey;
  if (key in ZH_CN) {
    return t(key, undefined, locale);
  }
  return t('ui.actionRejectedFallback', undefined, locale);
}
