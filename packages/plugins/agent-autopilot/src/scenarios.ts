import {
  createGameEngine,
  type ContentCatalogPort,
  type GameViewModel,
  type WorldState,
} from '@kubition/application';

export type BenchmarkScenarioId =
  | 's1_first_week'
  | 's2_winter_crisis'
  | 's3_dungeon_push'
  | 's4_camp_economy';

export interface BenchmarkScenarioSpec {
  readonly id: BenchmarkScenarioId;
  readonly name: string;
  readonly seed: number;
  readonly defaultMaxSteps: number;
  readonly goal: string;
  readonly description: string;
}

export interface ScenarioCriterionResult {
  readonly label: string;
  readonly met: boolean;
}

export interface ScenarioEvaluation {
  readonly scenarioId: BenchmarkScenarioId;
  readonly passed: boolean;
  readonly progressSummary: string;
  readonly criteria: readonly ScenarioCriterionResult[];
}

export const BENCHMARK_SCENARIOS: readonly BenchmarkScenarioSpec[] = [
  {
    id: 's1_first_week',
    name: 'S1 首周开荒基建',
    seed: 560101,
    defaultMaxSteps: 45,
    goal: '从第 1 天开荒起步，在 7 天内（第 8 天结束前）建成木床、炊具与科研台，并保持角色存活。',
    description: '考察基础采集、体力/饱腹维持与营地三件套开荒规划。',
  },
  {
    id: 's2_winter_crisis',
    name: 'S2 严冬低温缺粮危机',
    seed: 560251,
    defaultMaxSteps: 40,
    goal: '第 51 天严冬寒潮、低温缺粮危急开局，紧急补充柴火与食物保暖止损，存活至少 5 天（抵达第 56 天）且不冻死或饿死。',
    description: '考察极端天气下的风险止损、燃料与温差管理能力。',
  },
  {
    id: 's3_dungeon_push',
    name: 'S3 地牢深潜挑战',
    seed: 560315,
    defaultMaxSteps: 50,
    goal: '中期配装与补给开局，前往古老地牢探索推进至至少第 3 层，并保持角色安全存活。',
    description: '考察战斗补给评估、地牢推进节奏与撤离止损决策。',
  },
  {
    id: 's4_camp_economy',
    name: 'S4 营地制造与商队经济',
    seed: 560420,
    defaultMaxSteps: 55,
    goal: '多设施与集市商队解锁开局，周转材料与交易物资，累计完成至少 3 项科研并将营地设施或升级推进至新阶段。',
    description: '考察长程配方规划、箱包资源周转、商队易物与科技树推进。',
  },
];

export function listBenchmarkScenarios(): readonly BenchmarkScenarioSpec[] {
  return BENCHMARK_SCENARIOS;
}

export function getBenchmarkScenario(id?: string | null): BenchmarkScenarioSpec | undefined {
  if (!id) return undefined;
  return BENCHMARK_SCENARIOS.find((s) => s.id === id);
}

export function isBenchmarkScenarioId(id?: string | null): id is BenchmarkScenarioId {
  return Boolean(getBenchmarkScenario(id));
}

function discoverCatalogEntities(catalog: ContentCatalogPort, seed: number) {
  const probe = createGameEngine({ catalog, seed });
  const vm = probe.getViewModel();
  const baseState = probe.getState();

  const buildingByRole = (role: GameViewModel['camp'][number]['role']): string | undefined =>
    vm.camp.find((b) => b.role === role)?.buildingId;

  const allItems = catalog.listItemIds().map((id) => ({ id, def: catalog.getItem(id)! })).filter((x) => Boolean(x.def));

  const foodItem = allItems
    .filter((x) => !x.def.isDrink && (x.def.effect?.full ?? 0) >= 15)
    .sort((a, b) => (a.def.effect?.full ?? 0) - (b.def.effect?.full ?? 0))[0]?.id;

  const drinkItem =
    catalog.initialLoadout.wellWaterItemId ??
    allItems.find((x) => (x.def.effect?.moist ?? 0) >= 10)?.id;

  const healItem = allItems
    .filter((x) => (x.def.effect?.hp ?? 0) >= 20)
    .sort((a, b) => (a.def.effect?.hp ?? 0) - (b.def.effect?.hp ?? 0))[0]?.id;

  const midMeleeWeapon = allItems
    .filter((x) => x.def.type === 'weapon' && !x.def.bullet && (x.def.damage ?? 0) >= 14 && (x.def.durable ?? 0) >= 15)
    .sort((a, b) => (a.def.damage ?? 0) - (b.def.damage ?? 0))[0]?.id;

  const bodyArmor = allItems
    .filter((x) => x.def.equipType === 'body' && (x.def.durable ?? 0) >= 15)
    .sort((a, b) => (a.def.durable ?? 0) - (b.def.durable ?? 0))[0]?.id;

  const dungeonPlace = vm.places.find((p) => p.isDungeonEntry);
  const dungeonPlaceDef = dungeonPlace ? catalog.getPlace(dungeonPlace.placeId) : undefined;

  // Collect common raw materials referenced by basic make & science recipes
  const basicMaterials = new Set<string>();
  for (const sid of catalog.listScienceIds().slice(0, 6)) {
    for (const reqId of Object.keys(catalog.getScience(sid)?.require ?? {})) {
      if (catalog.getItem(reqId)?.type === 'met') basicMaterials.add(reqId);
    }
  }
  for (const mid of catalog.listMakeIds().slice(0, 8)) {
    for (const reqId of Object.keys(catalog.getRecipe('make', mid)?.require ?? {})) {
      if (catalog.getItem(reqId)?.type === 'met') basicMaterials.add(reqId);
    }
  }

  return {
    baseState,
    vm,
    sleepBldId: buildingByRole('sleep'),
    cookerBldId: buildingByRole('cooker'),
    scienceBldId: buildingByRole('science'),
    makeBldId: buildingByRole('make'),
    storageBldId: buildingByRole('storage'),
    wellBldId: buildingByRole('well'),
    farmBldId: buildingByRole('farm'),
    fuelId: catalog.initialLoadout.fuelItemId ?? undefined,
    heatedBedSciId: catalog.initialLoadout.heatedBedScienceId ?? undefined,
    currencyId: catalog.initialLoadout.tradeCurrencyItemId ?? undefined,
    couponId: catalog.initialLoadout.tradeCouponItemId ?? undefined,
    trampEventId: catalog.initialLoadout.trampEventId ?? undefined,
    tradeEventId: catalog.initialLoadout.tradeEventId ?? undefined,
    foodItem,
    drinkItem,
    healItem,
    midMeleeWeapon,
    bodyArmor,
    dungeonRequireEventId: dungeonPlaceDef?.requireEvent,
    dungeonPlaceId: dungeonPlace?.placeId,
    basicMaterials: [...basicMaterials],
  };
}

/**
 * Generates a 100% deterministic initial `WorldState` for any built-in benchmark scenario
 * using dynamic catalog role/attribute discovery (zero hardcoded entity IDs).
 */
export function buildScenarioWorldState(
  scenarioId: BenchmarkScenarioId,
  catalog: ContentCatalogPort
): WorldState {
  const spec = getBenchmarkScenario(scenarioId);
  const seed = spec?.seed ?? 560101;
  const d = discoverCatalogEntities(catalog, seed);
  const base = d.baseState;

  const withOwnedBuildings = (ids: ReadonlyArray<string | undefined>): WorldState['buildings'] => {
    const next = { ...base.buildings };
    for (const id of ids) {
      if (id && next[id]) {
        next[id] = { owned: true, level: 1 };
      }
    }
    return next;
  };

  if (scenarioId === 's1_first_week') {
    // Ensure consistent Spring Day 1 start
    return {
      ...base,
      startSeason: 'spring',
      season: 'spring',
      time: { day: 1, hour: 8 },
    };
  }

  if (scenarioId === 's2_winter_crisis') {
    const bagItems: Record<string, number> = {};
    if (base.player.equip.weapon) bagItems[base.player.equip.weapon] = 1;
    if (d.fuelId) bagItems[d.fuelId] = 3;
    if (d.foodItem) bagItems[d.foodItem] = 1;
    if (d.drinkItem) bagItems[d.drinkItem] = 2;

    const skills: Record<string, number> = { ...base.player.skills };
    if (d.heatedBedSciId) skills[d.heatedBedSciId] = 1;

    return {
      ...base,
      startSeason: 'spring',
      season: 'winter',
      time: { day: 51, hour: 8 },
      weather: {
        type: 'cold_snap',
        label: '寒潮',
        tempDelta: -6,
        sanDeltaPerHour: -0.4,
        remainingHours: 12,
      },
      buildings: withOwnedBuildings([d.sleepBldId, d.cookerBldId, d.scienceBldId]),
      player: {
        ...base.player,
        skills,
        vitals: {
          hp: 68,
          full: 28,
          moist: 34,
          ps: 58,
          san: 62,
          temp: -15,
        },
      },
      containers: {
        ...base.containers,
        bag: {
          ...(base.containers.bag ?? { capacity: catalog.initialLoadout.bagCapacity }),
          items: bagItems,
        },
      },
    };
  }

  if (scenarioId === 's3_dungeon_push') {
    const bagItems: Record<string, number> = { ...(base.containers.bag?.items ?? {}) };
    const durable: Record<string, number> = { ...base.player.durable };
    const equip = { ...base.player.equip };

    if (d.midMeleeWeapon) {
      bagItems[d.midMeleeWeapon] = 1;
      equip.weapon = d.midMeleeWeapon;
      durable[d.midMeleeWeapon] = catalog.getItem(d.midMeleeWeapon)?.durable ?? 40;
    }
    if (d.bodyArmor) {
      bagItems[d.bodyArmor] = 1;
      equip.body = d.bodyArmor;
      durable[d.bodyArmor] = catalog.getItem(d.bodyArmor)?.durable ?? 40;
    }
    if (d.foodItem) bagItems[d.foodItem] = 6;
    if (d.drinkItem) bagItems[d.drinkItem] = 6;
    if (d.healItem) bagItems[d.healItem] = 4;

    const events = { ...base.events };
    if (d.dungeonRequireEventId) {
      events[d.dungeonRequireEventId] = { experienced: true };
    }
    const places = { ...base.places };
    if (d.dungeonPlaceId && places[d.dungeonPlaceId]) {
      places[d.dungeonPlaceId] = { ...places[d.dungeonPlaceId]!, visited: true };
    }

    return {
      ...base,
      startSeason: 'spring',
      season: 'summer',
      time: { day: 15, hour: 8 },
      buildings: withOwnedBuildings([d.sleepBldId, d.cookerBldId, d.makeBldId, d.storageBldId]),
      events,
      places,
      dungeon: {
        stairCount: 0,
        roomCount: 0,
        deepest: 1,
      },
      player: {
        ...base.player,
        equip,
        durable,
        vitals: { hp: 100, full: 92, moist: 92, ps: 100, san: 95, temp: 2 },
      },
      containers: {
        ...base.containers,
        bag: {
          ...(base.containers.bag ?? { capacity: catalog.initialLoadout.bagCapacity }),
          items: bagItems,
        },
      },
    };
  }

  // s4_camp_economy
  const bagItems: Record<string, number> = { ...(base.containers.bag?.items ?? {}) };
  if (d.foodItem) bagItems[d.foodItem] = 4;
  if (d.drinkItem) bagItems[d.drinkItem] = 4;
  if (d.currencyId) bagItems[d.currencyId] = 25;
  if (d.couponId) bagItems[d.couponId] = 2;

  const bigBoxItems: Record<string, number> = {};
  for (const matId of d.basicMaterials.slice(0, 10)) {
    bigBoxItems[matId] = 14;
  }
  if (d.fuelId) bigBoxItems[d.fuelId] = 24;

  const events = { ...base.events };
  if (d.trampEventId) events[d.trampEventId] = { experienced: true };
  if (d.tradeEventId) events[d.tradeEventId] = { experienced: true };

  const firstSci = catalog.listScienceIds()[0];
  const skills: Record<string, number> = { ...base.player.skills };
  if (firstSci) skills[firstSci] = 1;

  const tradeIds = catalog.listTradeIds?.() ?? [];
  const trades: Record<string, { stock: number; refreshRemainingHours: number }> = {};
  for (const tid of tradeIds) {
    const tdef = catalog.getTrade?.(tid);
    if (tdef) trades[tid] = { stock: tdef.max, refreshRemainingHours: tdef.time };
  }
  const activeMarketMerchants = tradeIds.slice(0, 3).map((tradeId) => ({
    tradeId,
    remainingHours: 48,
  }));

  return {
    ...base,
    startSeason: 'spring',
    season: 'autumn',
    time: { day: 20, hour: 8 },
    buildings: withOwnedBuildings([
      d.sleepBldId,
      d.cookerBldId,
      d.makeBldId,
      d.scienceBldId,
      d.storageBldId,
      d.wellBldId,
      d.farmBldId,
    ]),
    events,
    trades,
    activeMarketMerchants,
    townProgress: {
      trampFoodCount: 4,
      trampFoodValue: 60,
      townEventLevel: 1,
    },
    player: {
      ...base.player,
      skills,
      vitals: { hp: 100, full: 88, moist: 88, ps: 100, san: 90, temp: 0 },
    },
    containers: {
      ...base.containers,
      bag: {
        ...(base.containers.bag ?? { capacity: catalog.initialLoadout.bagCapacity }),
        items: bagItems,
      },
      bigBox: {
        ...(base.containers.bigBox ?? { capacity: catalog.initialLoadout.bigBoxCapacity }),
        items: bigBoxItems,
      },
    },
  };
}

/**
 * Pure, deterministic objective evaluation for the 4 benchmark scenarios.
 */
export function evaluateScenario(
  scenarioId: BenchmarkScenarioId,
  vm: GameViewModel
): ScenarioEvaluation {
  const alive = !vm.dead;

  if (scenarioId === 's1_first_week') {
    const withinWeek = vm.clock.day <= 8;
    const hasSleep = vm.camp.some((b) => b.role === 'sleep' && b.owned);
    const hasCooker = vm.camp.some((b) => b.role === 'cooker' && b.owned);
    const hasScience = vm.camp.some((b) => b.role === 'science' && b.owned);
    const criteria: ScenarioCriterionResult[] = [
      { label: '角色存活', met: alive },
      { label: '7天期限内（≤第8日）', met: withinWeek },
      { label: '建成木床', met: hasSleep },
      { label: '建成炊具', met: hasCooker },
      { label: '建成科研台', met: hasScience },
    ];
    const passed = criteria.every((c) => c.met);
    return {
      scenarioId,
      passed,
      progressSummary: `${passed ? '通关' : '未达成'}（第${vm.clock.day}日 · 床:${hasSleep ? '✓' : '✗'} 炊:${hasCooker ? '✓' : '✗'} 科:${hasScience ? '✓' : '✗'}）`,
      criteria,
    };
  }

  if (scenarioId === 's2_winter_crisis') {
    const survived5Days = vm.clock.day >= 56;
    const criteria: ScenarioCriterionResult[] = [
      { label: '角色存活（未冻死/饿死）', met: alive },
      { label: '严冬存活≥5天（抵达第56日）', met: survived5Days },
    ];
    const passed = criteria.every((c) => c.met);
    return {
      scenarioId,
      passed,
      progressSummary: `${passed ? '通关' : '未达成'}（当前第${vm.clock.day}/56日 · ${alive ? '存活' : `阵亡:${vm.deathCause}`}）`,
      criteria,
    };
  }

  if (scenarioId === 's3_dungeon_push') {
    const reachedFloor3 = vm.dungeon.deepest >= 3;
    const criteria: ScenarioCriterionResult[] = [
      { label: '角色存活', met: alive },
      { label: '最深地牢层数 ≥ 3', met: reachedFloor3 },
    ];
    const passed = criteria.every((c) => c.met);
    return {
      scenarioId,
      passed,
      progressSummary: `${passed ? '通关' : '未达成'}（地牢最深 ${vm.dungeon.deepest}/3 层 · ${alive ? '存活' : '阵亡'}）`,
      criteria,
    };
  }

  // s4_camp_economy
  const researchedCount = vm.studio.science.filter((s) => Boolean(s.completed)).length;
  const ownedBuildings = vm.camp.filter((b) => b.owned).length;
  const totalUpgrades = vm.upgrades.reduce((sum, u) => sum + u.currentLevel, 0);
  const techMet = researchedCount >= 3;
  const econMet = ownedBuildings >= 8 || totalUpgrades >= 1;
  const criteria: ScenarioCriterionResult[] = [
    { label: '角色存活', met: alive },
    { label: '累计研发科技 ≥ 3 项', met: techMet },
    { label: '扩建新设施(≥8座)或完成设施升级(≥1级)', met: econMet },
  ];
  const passed = criteria.every((c) => c.met);
  return {
    scenarioId,
    passed,
    progressSummary: `${passed ? '通关' : '未达成'}（科技 ${researchedCount}/3 · 建筑 ${ownedBuildings} · 升级 ${totalUpgrades}）`,
    criteria,
  };
}
