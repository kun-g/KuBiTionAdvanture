import type { GameViewModel } from '@kubition/application';

export interface HotObservation {
  readonly time: {
    readonly day: number;
    readonly hour: number;
    readonly season: string;
    readonly timeOfDay: string;
    readonly weather: string;
    readonly tempStatus: string;
    readonly bodyTemp: number;
    readonly scene: string;
    readonly placeId: string | null;
    readonly placeName: string;
  };
  readonly player: {
    readonly dead: boolean;
    readonly deathCause: string | null;
    readonly vitals: {
      readonly hp: readonly [number, number];
      readonly full: readonly [number, number];
      readonly moist: readonly [number, number];
      readonly ps: readonly [number, number];
      readonly san: readonly [number, number];
      readonly temp: number;
    };
    readonly gold: number;
    readonly equip: Readonly<Record<string, string | null>>;
  };
  readonly bag: {
    readonly used: number;
    readonly capacity: number;
    readonly items: ReadonlyArray<{ readonly id: string; readonly name: string; readonly count: number }>;
  };
  readonly groundLoot?: ReadonlyArray<{ readonly id: string; readonly name: string; readonly count: number }>;
  readonly focus: Record<string, unknown>;
  readonly recentLogs: readonly string[];
  readonly nextLogIndex: number;
}

function resolveCurrencyCount(vm: GameViewModel): number {
  return vm.skills[0]?.costHave ?? 0;
}

/**
 * Builds a compact, scene-cropped Hot Observation (~300-600 tokens) for LLM / MCP Agents.
 * Excludes long item descriptions, full recipe catalogs, and static tables (served on demand via cold tools).
 */
export function buildHotObservation(
  vm: GameViewModel,
  allLogs: readonly string[] = [],
  lastLogIndex = 0
): HotObservation {
  const safeStart = Math.max(0, Math.min(lastLogIndex, allLogs.length));
  const deltaLogs = allLogs.slice(safeStart);
  const recentLogs = deltaLogs.slice(-8);

  const equipSummary: Record<string, string | null> = {};
  for (const s of vm.character.slots) {
    equipSummary[s.slot] = s.item ? `${s.item.itemId}(${s.item.name})` : null;
  }

  let focus: Record<string, unknown>;
  if (vm.battle) {
    focus = {
      mode: 'battle',
      monster: {
        id: vm.battle.monsterId,
        name: vm.battle.monsterName ?? vm.battle.monsterId,
        hp: vm.battle.monsterHp,
        maxHp: vm.battle.monsterMaxHp,
        damage: vm.battle.monsterDamage,
        distance: vm.battle.distance ?? 0,
        isBoss: Boolean(vm.battle.isBoss),
        isElite: Boolean(vm.battle.isElite),
      },
      weapons: vm.quickWeapons.map((w) => ({
        id: w.itemId,
        name: w.name,
        dmg: w.damage,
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
      availableActions: ['next_room', 'next_stair', 'leave', 'boss'],
    };
  } else {
    const triggerableEvents = vm.events
      .filter((e) => e.canResolve && !e.experienced)
      .map((e) => ({ id: e.eventId, title: e.name }));

    if (vm.scene.current === 'home') {
      const ownedBuildings = vm.camp
        .filter((b) => b.owned)
        .map((b) => ({ id: b.buildingId, name: b.displayLabel, lv: b.upgradeLevel ?? b.level }));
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
          wellWater: vm.facilities.well.owned ? Math.floor(vm.facilities.well.water) : 0,
          toiletExcreteReady: vm.facilities.toilet.owned && vm.facilities.toilet.excreteCooldown <= 0,
          toiletShowerReady: vm.facilities.toilet.owned && vm.facilities.toilet.hasShower && vm.facilities.toilet.showerCooldown <= 0,
        },
        canSleep: vm.sleepSummary.canSleep,
        marketUnlocked: vm.market.unlocked,
        ...(vm.market.unlocked
          ? {
              marketPreview: vm.market.trades.slice(0, 6).map((t) => ({
                tradeId: t.tradeId,
                item: t.giveItemName,
                stock: t.stock,
                val: t.giveItemValue,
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
        resources: vm.placeResources.map((r) => ({
          id: r.resourceId,
          name: r.name,
          rem: r.remaining,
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
                stock: t.stock,
                val: t.giveItemValue,
              })),
            }
          : {}),
        ...(vm.thief.atTheftPlace && vm.thief.unlocked ? { canAttemptTheft: vm.thief.canAttempt } : {}),
        ...(triggerableEvents.length > 0 ? { pendingEvents: triggerableEvents } : {}),
      };
    }
  }

  return {
    time: {
      day: vm.clock.day,
      hour: Math.floor(vm.clock.hour),
      season: vm.clock.season,
      timeOfDay: vm.clock.timeOfDayLabel,
      weather: vm.clock.weather.label,
      tempStatus: vm.clock.tempStatus.label,
      bodyTemp: vm.clock.bodyTemp,
      scene: vm.scene.current,
      placeId: vm.scene.placeId,
      placeName: vm.scene.placeName,
    },
    player: {
      dead: vm.dead,
      deathCause: vm.deathCause,
      vitals: {
        hp: [Math.round(vm.player.vitals.hp), Math.round(vm.player.maxVitals.hp)],
        full: [Math.round(vm.player.vitals.full), Math.round(vm.player.maxVitals.full)],
        moist: [Math.round(vm.player.vitals.moist), Math.round(vm.player.maxVitals.moist)],
        ps: [Math.round(vm.player.vitals.ps), Math.round(vm.player.maxVitals.ps)],
        san: [Math.round(vm.player.vitals.san), Math.round(vm.player.maxVitals.san)],
        temp: vm.player.vitals.temp,
      },
      gold: resolveCurrencyCount(vm),
      equip: equipSummary,
    },
    bag: {
      used: vm.bag.used,
      capacity: vm.bag.capacity,
      items: vm.bag.items.map((i) => ({ id: i.itemId, name: i.name, count: i.count })),
    },
    ...(vm.groundLoot.length > 0
      ? { groundLoot: vm.groundLoot.map((g) => ({ id: g.itemId, name: g.name, count: g.count })) }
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
    items: vm.bigBox.items.map((i) => ({ id: i.itemId, name: i.name, count: i.count })),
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
        ...(r.recipeIndex !== undefined ? { recipeIndex: r.recipeIndex } : {}),
      }));
  }
  return { station, craftableOnly, recipes: out };
}

export function queryColdTechAndSkills(vm: GameViewModel): Record<string, unknown> {
  return {
    science: vm.studio.science.map((s) => ({
      id: s.id,
      name: s.name,
      researched: Boolean(s.completed),
      canResearch: s.canExecute,
      req: s.requirements.map((q) => `${q.itemId}:${q.have}/${q.need}`),
    })),
    skills: vm.skills.map((sk) => ({
      id: sk.skillId,
      name: sk.name,
      level: sk.level,
      isTalent: sk.isTalent,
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
      })),
  };
}
