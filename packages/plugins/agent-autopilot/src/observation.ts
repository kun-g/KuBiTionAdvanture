import type { GameViewModel } from '@kubition/application';

export type ObservationMode = 'numeric' | 'narrative';

export interface ObservationPerturbation {
  readonly hideExactEnemyHp?: boolean;
  readonly hideResourceRemaining?: boolean;
}

export interface ObservationConfig {
  readonly observationMode?: ObservationMode;
  readonly perturbation?: ObservationPerturbation;
}

export type NumericVitals = {
  readonly hp: readonly [number, number];
  readonly full: readonly [number, number];
  readonly moist: readonly [number, number];
  readonly ps: readonly [number, number];
  readonly san: readonly [number, number];
  readonly temp: number;
};

export type NarrativeVitals = {
  readonly hp: string;
  readonly full: string;
  readonly moist: string;
  readonly ps: string;
  readonly san: string;
  readonly temp: string;
};

export interface HotBagItem {
  readonly id: string;
  readonly name: string;
  readonly count?: number;
  readonly quantity?: string;
  readonly unidentified?: boolean;
  readonly affix?: string;
}

export interface HotObservation {
  readonly worldMode?: 'classic' | 'remix';
  readonly observationMode?: ObservationMode;
  readonly remix?: {
    readonly gracePeriod: boolean;
    readonly activationDay: number;
    readonly daysUntilActivation: number;
    readonly mutators: ReadonlyArray<{
      readonly id: string;
      readonly name: string;
      readonly positive: string;
      readonly negative: string;
      readonly penaltyActive: boolean;
    }>;
    readonly identifiedPotions: string;
  };
  readonly time: {
    readonly day: number;
    readonly hour: number;
    readonly season: string;
    readonly timeOfDay: string;
    readonly weather: string;
    readonly tempStatus: string;
    readonly bodyTemp?: number;
    readonly bodyTempDesc?: string;
    readonly scene: string;
    readonly placeId: string | null;
    readonly placeName: string;
  };
  readonly player: {
    readonly dead: boolean;
    readonly deathCause: string | null;
    readonly vitals: NumericVitals | NarrativeVitals;
    readonly gold?: number;
    readonly goldDesc?: string;
    readonly equip: Readonly<Record<string, string | null>>;
  };
  readonly bag: {
    readonly used?: number;
    readonly capacity?: number;
    readonly loadDesc?: string;
    readonly items: readonly HotBagItem[];
  };
  readonly groundLoot?: readonly HotBagItem[];
  readonly focus: Record<string, unknown>;
  readonly recentLogs: readonly string[];
  readonly nextLogIndex: number;
}

function resolveCurrencyCount(vm: GameViewModel): number {
  return vm.skills[0]?.costHave ?? 0;
}

function describeRatioBand(cur: number, max: number, labels: readonly [string, string, string, string]): string {
  const pct = (cur / Math.max(1, max)) * 100;
  if (pct >= 75) return labels[0];
  if (pct >= 45) return labels[1];
  if (pct >= 20) return labels[2];
  return labels[3];
}

function describeBodyTempFuzzy(temp: number): string {
  if (temp <= -25) return '严寒刺骨（面临失温冻伤）';
  if (temp <= -10) return '寒冷发抖（体力加速流失）';
  if (temp < -2) return '体感微凉';
  if (temp <= 10) return '温暖舒适';
  if (temp <= 22) return '体感偏热';
  return '酷热难耐（水分加速流失）';
}

function describeQuantityFuzzy(count: number): string {
  if (count <= 1) return '单件/极少';
  if (count <= 4) return '少量';
  if (count <= 12) return '若干';
  if (count <= 30) return '充足';
  return '大量';
}

function describeEnemyHpCondition(hp: number, maxHp: number): string {
  const pct = (hp / Math.max(1, maxHp)) * 100;
  if (pct >= 85) return '完好无损';
  if (pct >= 50) return '轻伤尚稳';
  if (pct >= 22) return '半血重创';
  return '重伤濒死';
}

function describeResourceAbundance(remaining: number, cap: number): string {
  if (remaining <= 0) return '已采空';
  const pct = (remaining / Math.max(1, cap)) * 100;
  if (pct <= 25) return '稀少';
  if (pct <= 65) return '尚可';
  return '充沛';
}

/**
 * Builds a compact, scene-cropped Hot Observation (~300-600 tokens) for LLM / MCP / Gym Agents.
 * Default (`numeric` + perturbations off) returns 100% pure exact values.
 * In Remix mode, unidentified potions strictly expose ONLY their masked disguise token (`mystery_elixir_XX`) and disguise name.
 */
export function buildHotObservation(
  vm: GameViewModel,
  allLogs: readonly string[] = [],
  lastLogIndex = 0,
  obsConfig?: ObservationConfig
): HotObservation {
  const mode: ObservationMode = obsConfig?.observationMode ?? 'numeric';
  const isNarrative = mode === 'narrative';
  const hideEnemyHp = Boolean(obsConfig?.perturbation?.hideExactEnemyHp) || isNarrative;
  const hideResRem = Boolean(obsConfig?.perturbation?.hideResourceRemaining) || isNarrative;

  const safeStart = Math.max(0, Math.min(lastLogIndex, allLogs.length));
  const deltaLogs = allLogs.slice(safeStart);
  const recentLogs = deltaLogs.slice(-8);

  const equipSummary: Record<string, string | null> = {};
  for (const s of vm.character.slots) {
    equipSummary[s.slot] = s.item ? `${s.item.itemId}(${s.item.name})` : null;
  }

  const activeEco = vm.remix?.activeEcology
    ? {
        id: vm.remix.activeEcology.id,
        name: vm.remix.activeEcology.name,
        resist: vm.remix.activeEcology.resistDesc,
        weakness: vm.remix.activeEcology.weaknessDesc,
      }
    : undefined;

  let focus: Record<string, unknown>;
  if (vm.battle) {
    const monsterObj: Record<string, unknown> = {
      id: vm.battle.monsterId,
      name: vm.battle.monsterName ?? vm.battle.monsterId,
      ...(hideEnemyHp
        ? { hpCondition: describeEnemyHpCondition(vm.battle.monsterHp, vm.battle.monsterMaxHp) }
        : { hp: vm.battle.monsterHp, maxHp: vm.battle.monsterMaxHp }),
      ...(isNarrative
        ? { threatDesc: vm.battle.monsterDamage >= 25 ? '致命强敌' : vm.battle.monsterDamage >= 12 ? '颇具威胁' : '普通威胁' }
        : { damage: vm.battle.monsterDamage }),
      distance: vm.battle.distance ?? 0,
      isBoss: Boolean(vm.battle.isBoss),
      isElite: Boolean(vm.battle.isElite),
      ...(activeEco ? { ecology: activeEco } : {}),
    };
    focus = {
      mode: 'battle',
      monster: monsterObj,
      weapons: vm.quickWeapons.map((w) => ({
        id: w.itemId,
        name: w.name,
        ...(isNarrative ? {} : { dmg: w.damage }),
        range: w.range,
        hasAmmo: w.hasAmmo,
      })),
      availableActions: ['attack', 'flee', 'use_item'],
    };
  } else if (vm.dungeon.active) {
    focus = {
      mode: 'dungeon',
      floor: vm.dungeon.stairCount,
      maxFloor: vm.dungeon.maxFloor,
      room: vm.dungeon.roomCount,
      deepest: vm.dungeon.deepest,
      ...(activeEco ? { ecology: activeEco } : {}),
      availableActions: ['next_room', 'next_stair', 'leave', 'boss'],
    };
  } else {
    const triggerableEvents = vm.events
      .filter((e) => e.canResolve && !e.experienced)
      .map((e) => ({ id: e.eventId, title: e.name }));

    if (vm.scene.current === 'home') {
      const upgradeChainByBase = new Map(vm.upgrades.map((u) => [u.baseBuildingId, u]));
      const ownedBuildings = vm.camp
        .filter((b) => b.owned)
        .map((b) => {
          const chain = upgradeChainByBase.get(b.buildingId);
          if (chain) {
            return {
              id: b.buildingId,
              name: b.name,
              lv: chain.currentLevel,
              maxLv: chain.maxLevel,
            };
          }
          return {
            id: b.buildingId,
            name: b.name,
            built: true as const,
          };
        });
      const buildable = vm.camp
        .filter((b) => !b.owned && b.unlocked && b.canBuild)
        .map((b) => ({ id: b.buildingId, name: b.displayLabel }));
      focus = {
        mode: 'camp',
        ownedBuildings,
        buildableNow: buildable,
        facilities: {
          farmReady: vm.facilities.farm.slots.filter((s) => s.ready).map((s) => s.id),
          trapsReady: vm.facilities.traps.slots.filter((s) => s.triggered).map((s) => s.id),
          alcoReady: vm.facilities.alco.slots.filter((s) => s.ready).map((s) => s.id),
          ...(isNarrative
            ? { wellWaterDesc: vm.facilities.well.owned ? describeQuantityFuzzy(Math.floor(vm.facilities.well.water)) : '未建水井' }
            : { wellWater: vm.facilities.well.owned ? Math.floor(vm.facilities.well.water) : 0 }),
          toiletExcreteReady: vm.facilities.toilet.owned && vm.facilities.toilet.excreteCooldown <= 0,
          toiletShowerReady: vm.facilities.toilet.owned && vm.facilities.toilet.hasShower && vm.facilities.toilet.showerCooldown <= 0,
        },
        canSleep: vm.sleepSummary.canSleep,
        marketUnlocked: vm.market.unlocked,
        ...(vm.remix && vm.remix.assay.candidates.length > 0
          ? {
              assayCandidates: vm.remix.assay.candidates.map((c) => ({
                itemId: c.publicId,
                name: c.disguiseName,
                count: c.count,
                canAssay: c.canAssay,
              })),
            }
          : {}),
        ...(vm.market.unlocked
          ? {
              marketPreview: vm.market.trades.slice(0, 6).map((t) => ({
                tradeId: t.tradeId,
                item: t.giveItemName,
                ...(isNarrative ? { stockDesc: describeQuantityFuzzy(t.stock) } : { stock: t.stock, val: t.giveItemValue }),
              })),
            }
          : {}),
        ...(triggerableEvents.length > 0 ? { pendingEvents: triggerableEvents } : {}),
      };
    } else {
      focus = {
        mode: vm.atAcademy ? 'academy' : 'place',
        placeId: vm.scene.placeId,
        placeName: vm.scene.placeName,
        returnHomeHours: vm.scene.returnHomeHours,
        ...(activeEco ? { ecology: activeEco } : {}),
        resources: vm.placeResources.map((r) => ({
          id: r.resourceId,
          name: r.name,
          ...(hideResRem ? { abundance: describeResourceAbundance(r.remaining, r.cap) } : { rem: r.remaining }),
          canCollect: r.canCollect,
        })),
        canScavenge: vm.placeExploration.canScavenge,
        canHunt: vm.placeExploration.canHunt,
        ...(vm.placeExploration.hasTramp
          ? {
              tramp: {
                fedValue: vm.placeExploration.tramp.foodValue,
                targetValue: vm.placeExploration.tramp.targetValue,
                unlockedTown: vm.placeExploration.tramp.unlockedTown,
              },
            }
          : {}),
        ...(vm.townProgress.atTradePlace
          ? {
              trades: vm.market.trades.slice(0, 8).map((t) => ({
                tradeId: t.tradeId,
                item: t.giveItemName,
                ...(isNarrative ? { stockDesc: describeQuantityFuzzy(t.stock) } : { stock: t.stock, val: t.giveItemValue }),
              })),
            }
          : {}),
        ...(vm.thief.atTheftPlace && vm.thief.unlocked ? { canAttemptTheft: vm.thief.canAttempt } : {}),
        ...(triggerableEvents.length > 0 ? { pendingEvents: triggerableEvents } : {}),
      };
    }
  }

  const gold = resolveCurrencyCount(vm);
  const vitals: NumericVitals | NarrativeVitals = isNarrative
    ? {
        hp: describeRatioBand(vm.player.vitals.hp, vm.player.maxVitals.hp, ['健康充沛', '轻度受伤', '伤势较重', '生命垂危']),
        full: describeRatioBand(vm.player.vitals.full, vm.player.maxVitals.full, ['腹中饱足', '略有饥意', '饥肠辘辘', '饥荒濒死']),
        moist: describeRatioBand(vm.player.vitals.moist, vm.player.maxVitals.moist, ['水分充盈', '略感口渴', '口干舌燥', '严重脱水']),
        ps: describeRatioBand(vm.player.vitals.ps, vm.player.maxVitals.ps, ['精力充沛', '体力尚可', '疲惫乏力', '精疲力竭']),
        san: describeRatioBand(vm.player.vitals.san, vm.player.maxVitals.san, ['神志清明', '精神紧绷', '焦虑恍惚', '濒临崩溃']),
        temp: describeBodyTempFuzzy(vm.player.vitals.temp),
      }
    : {
        hp: [Math.round(vm.player.vitals.hp), Math.round(vm.player.maxVitals.hp)],
        full: [Math.round(vm.player.vitals.full), Math.round(vm.player.maxVitals.full)],
        moist: [Math.round(vm.player.vitals.moist), Math.round(vm.player.maxVitals.moist)],
        ps: [Math.round(vm.player.vitals.ps), Math.round(vm.player.maxVitals.ps)],
        san: [Math.round(vm.player.vitals.san), Math.round(vm.player.maxVitals.san)],
        temp: vm.player.vitals.temp,
      };

  const bagLoadRatio = vm.bag.used / Math.max(1, vm.bag.capacity);
  const loadDesc =
    bagLoadRatio >= 1 ? '背包已满' : bagLoadRatio >= 0.75 ? '接近满载' : bagLoadRatio >= 0.35 ? '半载尚有余位' : '空间宽裕';

  return {
    ...(vm.worldMode === 'remix' ? { worldMode: 'remix' as const } : {}),
    ...(isNarrative ? { observationMode: 'narrative' as const } : {}),
    ...(vm.remix
      ? {
          remix: {
            gracePeriod: vm.remix.gracePeriod,
            activationDay: vm.remix.activationDay,
            daysUntilActivation: vm.remix.daysUntilActivation,
            mutators: vm.remix.mutators.map((m) => ({
              id: m.id,
              name: m.name,
              positive: m.positiveLabel,
              negative: m.negativeLabel,
              penaltyActive: m.penaltyActive,
            })),
            identifiedPotions: `${vm.remix.identifiedCount}/${vm.remix.totalPotions}`,
          },
        }
      : {}),
    time: {
      day: vm.clock.day,
      hour: Math.floor(vm.clock.hour),
      season: vm.clock.season,
      timeOfDay: vm.clock.timeOfDayLabel,
      weather: vm.clock.weather.label,
      tempStatus: vm.clock.tempStatus.label,
      ...(isNarrative ? { bodyTempDesc: describeBodyTempFuzzy(vm.clock.bodyTemp) } : { bodyTemp: vm.clock.bodyTemp }),
      scene: vm.scene.current,
      placeId: vm.scene.placeId,
      placeName: vm.scene.placeName,
    },
    player: {
      dead: vm.dead,
      deathCause: vm.deathCause,
      vitals,
      ...(isNarrative ? { goldDesc: gold <= 0 ? '身无分文' : describeQuantityFuzzy(gold) } : { gold }),
      equip: equipSummary,
    },
    bag: {
      ...(isNarrative ? { loadDesc } : { used: vm.bag.used, capacity: vm.bag.capacity }),
      items: vm.bag.items.map((i) => ({
        id: i.itemId,
        name: i.name,
        ...(isNarrative ? { quantity: describeQuantityFuzzy(i.count) } : { count: i.count }),
        ...(i.unidentified ? { unidentified: true } : {}),
        ...(i.affixBadge ? { affix: i.affixBadge } : {}),
      })),
    },
    ...(vm.groundLoot.length > 0
      ? {
          groundLoot: vm.groundLoot.map((g) => ({
            id: g.itemId,
            name: g.name,
            ...(isNarrative ? { quantity: describeQuantityFuzzy(g.count) } : { count: g.count }),
            ...(g.unidentified ? { unidentified: true } : {}),
          })),
        }
      : {}),
    focus,
    recentLogs,
    nextLogIndex: allLogs.length,
  };
}

export function queryColdStorage(vm: GameViewModel): Record<string, unknown> {
  return {
    owned: vm.bigBox.owned,
    accessible: vm.bigBox.accessible,
    used: vm.bigBox.used,
    capacity: vm.bigBox.capacity,
    items: vm.bigBox.items.map((i) => ({
      id: i.itemId,
      name: i.name,
      count: i.count,
      ...(i.unidentified ? { unidentified: true } : {}),
      ...(i.affixBadge ? { affix: i.affixBadge } : {}),
    })),
  };
}

export function queryColdRecipes(
  vm: GameViewModel,
  options?: { readonly station?: 'make' | 'cook' | 'alchemy' | 'magic' | 'all'; readonly craftableOnly?: boolean }
): Record<string, unknown> {
  const station = options?.station ?? 'all';
  const craftableOnly = Boolean(options?.craftableOnly);
  const stations: Array<'make' | 'cook' | 'alchemy' | 'magic'> =
    station === 'all' ? ['make', 'cook', 'alchemy', 'magic'] : [station];

  const out: Record<string, unknown[]> = {};
  for (const st of stations) {
    const list = vm.studio[st] ?? [];
    out[st] = list
      .filter((r) => !craftableOnly || r.canExecute)
      .map((r) => ({
        id: r.id,
        name: r.name,
        canCraft: r.canExecute,
        timeHours: r.timeCostHours,
        req: r.requirements.map((q) => `${q.itemId}:${q.have}/${q.need}`),
        ...(r.unidentified ? { unidentified: true } : {}),
        ...(r.canForgeAffix ? { canForgeAffix: true } : {}),
        ...(r.recipeIndex !== undefined ? { recipeIndex: r.recipeIndex } : {}),
      }));
  }
  return {
    station,
    craftableOnly,
    recipes: out,
    ...(vm.remix && (station === 'all' || station === 'make' || station === 'magic')
      ? {
          forgingCatalysts: vm.remix.forging.catalysts.map((c) => ({
            catalystItemId: c.catalystItemId,
            name: c.catalystName,
            have: c.haveCount,
            affixId: c.affixId,
            affix: c.affixName,
            pos: c.positiveDesc,
            neg: c.negativeDesc,
          })),
        }
      : {}),
  };
}

export function queryColdTechAndSkills(vm: GameViewModel): Record<string, unknown> {
  const completedScienceIds = vm.studio.science
    .filter((s) => Boolean(s.completed))
    .map((s) => s.id);
  const science = vm.studio.science
    .filter((s) => !s.completed)
    .map((s) => ({
      id: s.id,
      name: s.name,
      unlocked: s.unlocked,
      canResearch: s.canExecute,
      require: s.requirements.map((q) => `${q.itemId}:${q.have}/${q.need}`),
    }));
  return {
    completedScienceIds,
    science,
    skills: vm.skills.map((sk) => ({
      id: sk.skillId,
      name: sk.name,
      level: sk.level,
      ...(sk.isTalent ? { isTalent: true } : {}),
      costItem: sk.costItemName,
      costCount: sk.costCount,
      canLearn: sk.canLearn,
      desc: sk.desc,
    })),
  };
}

export function queryColdPlaces(vm: GameViewModel): Record<string, unknown> {
  return {
    currentPlaceId: vm.scene.placeId,
    places: vm.places
      .filter((p) => p.unlocked)
      .map((p) => ({
        placeId: p.placeId,
        name: p.name,
        visited: p.visited,
        travelHours: p.timeNeed,
        resourceSummary: p.resourceSummary,
        ...(p.ecology
          ? {
              ecology: {
                id: p.ecology.id,
                name: p.ecology.name,
                resist: p.ecology.resistDesc,
                weakness: p.ecology.weaknessDesc,
              },
            }
          : {}),
      })),
  };
}

export function queryColdFacilities(vm: GameViewModel): Record<string, unknown> {
  return {
    unbuiltBuildings: vm.camp
      .filter((b) => !b.owned && b.unlocked)
      .map((b) => ({
        buildingId: b.buildingId,
        name: b.name,
        require: b.requirements.map((q) => `${q.itemId}:${q.have}/${q.need}`),
        canBuild: b.canBuild,
      })),
    upgrades: vm.upgrades.map((u) => ({
      chainId: u.chainId,
      baseBuildingId: u.baseBuildingId,
      baseOwned: u.baseOwned,
      currentLevel: u.currentLevel,
      maxLevel: u.maxLevel,
      nextUpgradeId: u.nextUpgrade?.upgradeId ?? null,
      name: u.nextUpgrade?.name ?? `${u.baseBuildingName}（已满级）`,
      require: u.nextUpgrade ? u.nextUpgrade.requirements.map((q) => `${q.itemId}:${q.have}/${q.need}`) : [],
      scienceReq: u.nextUpgrade?.scienceReq ?? null,
      canUpgrade: Boolean(u.nextUpgrade?.canUpgrade),
    })),
    farmCrops: vm.facilities.farm.crops.map((c) => ({
      cropId: c.cropId,
      outputItemId: c.outputItemId,
      name: c.name,
      require: c.requirements.map((q) => `${q.itemId}:${q.have}/${q.need}`),
      canPlant: c.canPlant,
    })),
    traps: vm.facilities.traps.recipes.map((tr) => ({
      trapId: tr.trapId,
      name: tr.name,
      require: tr.requirements.map((q) => `${q.itemId}:${q.have}/${q.need}`),
      canSet: tr.canSet,
    })),
    brewing: vm.facilities.alco.recipes.map((al) => ({
      recipeId: al.recipeId,
      outputItemId: al.outputItemId,
      name: al.name,
      require: al.requirements.map((q) => `${q.itemId}:${q.have}/${q.need}`),
      canStart: al.canStart,
    })),
    ...(vm.remix
      ? {
          assay: {
            buildingOwned: vm.remix.assay.buildingOwned,
            timeHours: vm.remix.assay.timeHours,
            require: vm.remix.assay.requirements.map((q) => `${q.itemId}:${q.have}/${q.need}`),
            candidates: vm.remix.assay.candidates.map((c) => ({
              itemId: c.publicId,
              name: c.disguiseName,
              count: c.count,
              canAssay: c.canAssay,
            })),
          },
        }
      : {}),
  };
}
