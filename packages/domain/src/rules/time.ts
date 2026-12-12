import type { DomainCatalogView, DomainEvent, PlaceState, RegenSpeedInfo, Season, TempStatus, TradeState, WeatherState, WorldState } from '../state/world-state.js';
import { computePassiveBonuses } from './inventory.js';
import {
  aggregateEquippedAffixes,
  computeEffectiveMutatorModifiers,
  getActiveMutatorDefs,
  getRemixProtectionDays,
  hasRemixItemTag,
  isRemixMode,
  MIN_SPEED_OR_COST_MULTIPLIER,
} from './remix.js';

const SEASON_ORDER: readonly Season[] = ['spring', 'summer', 'autumn', 'winter'];
const COMFORT_TEMP = 20;

export function describeTimeOfDay(hour: number): string {
  const h = Math.floor(((hour % 24) + 24) % 24);
  if (h < 2) return '半夜';
  if (h < 5) return '凌晨';
  if (h < 10) return '早晨';
  if (h < 13) return '中午';
  if (h < 17) return '下午';
  if (h < 19) return '傍晚';
  if (h < 22) return '晚上';
  return '深夜';
}

export function describeRegenSpeed(circle: number, season: Season): RegenSpeedInfo {
  if (season === 'winter' || circle <= 0) {
    return { level: 'stopped', label: '停止', color: '#64748B' };
  }
  if (circle <= 0.1) {
    return { level: 'very_slow', label: '非常慢', color: '#38BDF8' };
  }
  if (circle <= 0.25) {
    return { level: 'slow', label: '较慢', color: '#2DD4BF' };
  }
  if (circle <= 0.4) {
    return { level: 'normal', label: '一般', color: '#C4D96E' };
  }
  return { level: 'fast', label: '很快', color: '#F5C451' };
}

export function computeTravelTime(state: WorldState, baseHours: number, catalog: DomainCatalogView): number {
  const passives = computePassiveBonuses(state, catalog);
  let equipMul = 1;
  for (const itemId of Object.values(state.player.equip)) {
    if (!itemId) continue;
    const def = catalog.getItem(itemId);
    if (typeof def?.travelTimeMul === 'number' && def.travelTimeMul > 0 && def.travelTimeMul < 1) {
      equipMul *= def.travelTimeMul;
    }
  }
  if (!isRemixMode(state)) {
    return Math.max(0.1, Math.round(baseHours * equipMul * passives.travelSpeedMul * 100) / 100);
  }
  const eqAffixes = aggregateEquippedAffixes(state, catalog);
  const combinedMul = Math.max(
    MIN_SPEED_OR_COST_MULTIPLIER,
    equipMul * passives.travelSpeedMul * eqAffixes.staminaAndTravelMul * eqAffixes.actionTimeMul
  );
  return Math.max(0.1, Math.round(baseHours * combinedMul * 100) / 100);
}

export function isNightHour(hour: number, catalog: DomainCatalogView): boolean {
  const h = ((hour % 24) + 24) % 24;
  return h >= catalog.balance.NIGHT_BEGIN || h < catalog.balance.NIGHT_END;
}

export function getTimeInNight(from: number, to: number, catalog: DomainCatalogView): number {
  if (to <= from) return 0;
  const nightBegin = catalog.balance.NIGHT_BEGIN;
  const nightEnd = catalog.balance.NIGHT_END;
  let total = 0;
  let cursor = from;
  while (cursor < to - 1e-9) {
    const dayStart = Math.floor(cursor / 24) * 24;
    const dayEnd = dayStart + 24;
    const segEnd = Math.min(to, dayEnd);
    const localStart = cursor - dayStart;
    const localEnd = segEnd - dayStart;
    const earlyOverlap = Math.max(0, Math.min(localEnd, nightEnd) - Math.max(localStart, 0));
    const lateOverlap = Math.max(0, Math.min(localEnd, 24) - Math.max(localStart, nightBegin));
    total += earlyOverlap + lateOverlap;
    cursor = segEnd;
  }
  return Math.round(total * 100) / 100;
}

export function computeSeason(day: number, startSeason: 'spring' | 'autumn', seasonCircle: number): Season {
  const startIdx = startSeason === 'spring' ? 0 : 2;
  const cycle = Math.max(1, seasonCircle);
  const offset = Math.floor((day - 1) / cycle);
  return SEASON_ORDER[(startIdx + offset) % 4]!;
}

export function rollNextWeather(seed: number, day: number, hour: number, season: Season): WeatherState {
  const mixed = ((seed ^ Math.imul(day + 17, 2654435761) ^ Math.imul(Math.floor(hour * 10) + 31, 2246822519)) >>> 0);
  const r = (mixed % 1000) / 1000;
  const duration = 6 + (mixed % 13);
  if (season === 'winter') {
    if (r < 0.4) return { type: 'cold_snap', label: '寒潮', tempDelta: -8, sanDeltaPerHour: 0.5, remainingHours: duration };
    if (r < 0.7) return { type: 'wind', label: '凛风', tempDelta: -4, sanDeltaPerHour: 0.2, remainingHours: duration };
    return { type: 'clear', label: '晴朗', tempDelta: 0, sanDeltaPerHour: 0, remainingHours: duration };
  }
  if (season === 'autumn') {
    if (r < 0.35) return { type: 'wind', label: '大风', tempDelta: -4, sanDeltaPerHour: 0.2, remainingHours: duration };
    if (r < 0.65) return { type: 'rain', label: '暴雨', tempDelta: -5, sanDeltaPerHour: 0.8, remainingHours: duration };
    return { type: 'clear', label: '晴朗', tempDelta: 0, sanDeltaPerHour: 0, remainingHours: duration };
  }
  if (season === 'summer') {
    if (r < 0.35) return { type: 'heatwave', label: '热浪', tempDelta: 6, sanDeltaPerHour: 0.3, remainingHours: duration };
    if (r < 0.6) return { type: 'rain', label: '雷雨', tempDelta: -3, sanDeltaPerHour: 0.4, remainingHours: duration };
    return { type: 'clear', label: '晴朗', tempDelta: 0, sanDeltaPerHour: 0, remainingHours: duration };
  }
  if (r < 0.3) return { type: 'rain', label: '细雨', tempDelta: -3, sanDeltaPerHour: 0.3, remainingHours: duration };
  if (r < 0.55) return { type: 'wind', label: '微风', tempDelta: -2, sanDeltaPerHour: 0, remainingHours: duration };
  return { type: 'clear', label: '晴朗', tempDelta: 0, sanDeltaPerHour: 0, remainingHours: duration };
}

export function computeEnvTemperature(season: Season, night: boolean, weatherTempDelta = 0): number {
  const base: Record<Season, [number, number]> = {
    spring: [0, -8],
    summer: [24, 14],
    autumn: [-4, -12],
    winter: [-24, -34],
  };
  return (night ? base[season][1] : base[season][0]) + weatherTempDelta;
}

export function computeBodyTemperature(state: WorldState, catalog: DomainCatalogView, envTempOverride?: number): number {
  const night = isNightHour(state.time.hour, catalog);
  const mutMods = computeEffectiveMutatorModifiers(state, catalog);
  const baseEnv =
    envTempOverride ??
    computeEnvTemperature(state.season, night, state.weather?.tempDelta ?? 0) + mutMods.envTempDelta;
  const campfireWarmth = state.scene.current === 'home' && baseEnv < COMFORT_TEMP ? Math.min(10, COMFORT_TEMP - baseEnv) : 0;

  let tempBuff = 0;
  let downMul = 1;
  let upMul = 1;

  for (const itemId of Object.values(state.player.equip)) {
    if (!itemId) continue;
    const def = catalog.getItem(itemId);
    if (!def) continue;
    if (typeof def.tempBuff === 'number') tempBuff += def.tempBuff;
    if (typeof def.tempDownMul === 'number' && def.tempDownMul > 0 && def.tempDownMul < 1) {
      downMul *= def.tempDownMul;
    }
    if (typeof def.tempUpMul === 'number' && def.tempUpMul > 0 && def.tempUpMul < 1) {
      upMul *= def.tempUpMul;
    }
  }

  const shifted = baseEnv + campfireWarmth + tempBuff;
  const perceived =
    shifted < COMFORT_TEMP
      ? COMFORT_TEMP - (COMFORT_TEMP - shifted) * downMul
      : COMFORT_TEMP + (shifted - COMFORT_TEMP) * upMul;

  return Math.round(perceived * 10) / 10;
}

export function describeBodyTemperature(bodyTemp: number): TempStatus {
  if (bodyTemp > 30) return { id: 'veryHot', label: '酷暑', desc: '迅速地流失大量水分。' };
  if (bodyTemp > 20) return { id: 'hot', label: '炎热', desc: '轻易地流失水分。' };
  if (bodyTemp > 10) return { id: 'warm', label: '温暖', desc: '开始感觉到温热了。' };
  if (bodyTemp >= -10) return { id: 'nice', label: '舒适', desc: '这是最为舒适的温度。' };
  if (bodyTemp >= -20) return { id: 'cool', label: '微凉', desc: '开始感觉到凉意了。' };
  if (bodyTemp >= -30) return { id: 'cold', label: '寒冷', desc: '开始流失体力值，之后便会侵蚀生命。' };
  return { id: 'veryCold', label: '极寒', desc: '迅速流失体力值，之后便会侵蚀生命。' };
}

export type VitalAttr = 'hp' | 'full' | 'moist' | 'ps' | 'san';

export function getMaxState(
  state: WorldState,
  attr: VitalAttr,
  catalog: DomainCatalogView
): number {
  const baseMax = catalog.balance.MAX_STATE;
  const skills = state.player.skills;
  if (attr === 'ps' || attr === 'san') {
    const lvl = skills.durable ?? 0;
    const buff = catalog.getSkill?.('durable')?.buff ?? 1;
    return Math.round(baseMax * (1 + lvl * buff) * 100) / 100;
  }
  const lvl = skills.physique ?? 0;
  const buff = catalog.getSkill?.('physique')?.buff ?? 1;
  return Math.round(baseMax * (1 + lvl * buff) * 100) / 100;
}

export function clampVital(value: number, max: number): number {
  return Math.max(0, Math.min(max, Math.round(value * 100) / 100));
}

function regeneratePlaceResources(
  places: Readonly<Record<string, PlaceState>>,
  addedDays: number,
  season: Season,
  catalog: DomainCatalogView
): { readonly nextPlaces: Readonly<Record<string, PlaceState>>; readonly placesUpdated: number } {
  if (addedDays <= 0 || season === 'winter') {
    return { nextPlaces: places, placesUpdated: 0 };
  }
  const nextPlaces: Record<string, PlaceState> = { ...places };
  let placesUpdated = 0;

  for (const [placeId, pState] of Object.entries(places)) {
    const def = catalog.getPlace(placeId);
    if (!def?.resource) continue;
    let changed = false;
    const nextRem: Record<string, number> = { ...pState.remainingResources };
    for (const [resId, resDef] of Object.entries(def.resource)) {
      const cap = resDef.initAmount ?? 15;
      const circle = resDef.circle ?? 0;
      const cur = nextRem[resId] ?? cap;
      if (circle > 0 && cur < cap) {
        const gain = Math.max(1, Math.round(circle * 2 * addedDays));
        const updated = Math.min(cap, cur + gain);
        if (updated !== cur) {
          nextRem[resId] = updated;
          changed = true;
        }
      }
    }
    if (changed) {
      nextPlaces[placeId] = { ...pState, remainingResources: nextRem };
      placesUpdated += 1;
    }
  }

  return { nextPlaces, placesUpdated };
}

export const TRAP_CYCLE_HOURS = 6;

export function resolveTrapCycleRoll(seed: number, slotId: string, cycleIndex: number): number {
  let h = (seed ^ (cycleIndex * 2654435761)) >>> 0;
  for (let i = 0; i < slotId.length; i++) {
    h = Math.imul(h ^ slotId.charCodeAt(i), 16777619) >>> 0;
  }
  h = (h ^ (h >>> 16)) >>> 0;
  return (h % 10000) / 10000;
}

function advanceFacilitiesAndTrades(
  state: WorldState,
  hours: number,
  season: Season,
  catalog: DomainCatalogView,
  nextDay: number
): {
  readonly facilities: NonNullable<WorldState['facilities']>;
  readonly cooldowns: Readonly<Record<string, number>>;
  readonly trades: Readonly<Record<string, TradeState>>;
} {
  const passives = computePassiveBonuses(state, catalog);
  const mutMods = computeEffectiveMutatorModifiers(state, catalog, nextDay);
  const fac = state.facilities ?? { farm: [], traps: [], alco: [], wellWater: 10 };
  const manageMul = 1 + (state.player.skills.manage ?? 0) * (catalog.getSkill?.('manage')?.buff ?? 1);
  const prodHours = hours * manageMul;
  const alcoProdHours = prodHours * mutMods.alcoSpeedMul;

  const farm = fac.farm.map((p) => {
    if (p.ready || season === 'winter') return p;
    const elapsedHours = Math.round((p.elapsedHours + prodHours) * 100) / 100;
    return { ...p, elapsedHours, ready: elapsedHours >= p.timeMax };
  });

  const alco = fac.alco.map((a) => {
    if (a.ready || season === 'winter') return a;
    const elapsedHours = Math.round((a.elapsedHours + alcoProdHours) * 100) / 100;
    return { ...a, elapsedHours, ready: elapsedHours >= a.timeMax };
  });

  const traps = fac.traps.map((t) => {
    if (t.triggered) return t;
    const def = catalog.getTrap?.(t.trapId);
    const baseChance = def?.chance ?? catalog.balance.DEFAULT_TRAP_CHANCE ?? 0.2;
    if (baseChance <= 0) {
      // Sentry / anti-robber trap: stays armed in sentry mode, never triggers a hunting catch
      const elapsedHours = Math.round((t.elapsedHours + prodHours) * 100) / 100;
      return { ...t, elapsedHours, triggered: false };
    }
    const effChance = Math.min(1, Math.max(0.05, baseChance + passives.trapChanceBonus));
    const maxCycles = Math.max(1, Math.ceil(1 / effChance));
    let elapsed = Math.round((t.elapsedHours + prodHours) * 100) / 100;
    let cycleCount = t.cycleCount ?? 0;
    while (elapsed >= TRAP_CYCLE_HOURS) {
      elapsed = Math.round((elapsed - TRAP_CYCLE_HOURS) * 100) / 100;
      cycleCount += 1;
      const roll = resolveTrapCycleRoll(state.seed, t.id, cycleCount);
      if (roll < effChance || cycleCount >= maxCycles) {
        return { ...t, elapsedHours: 0, cycleCount, triggered: true };
      }
    }
    return { ...t, elapsedHours: Math.max(0, elapsed), cycleCount, triggered: false };
  });

  const wellCap = 10 + passives.wellBonus * 5;
  const wellRate = (0.5 + passives.wellBonus * 0.25) * mutMods.wellRegenMul;
  const wellWater = Math.min(wellCap, Math.round((fac.wellWater + prodHours * wellRate) * 100) / 100);

  const cooldowns: Record<string, number> = {};
  for (const [k, v] of Object.entries(state.player.cooldowns)) {
    cooldowns[k] = Math.max(0, Math.round((v - hours) * 100) / 100);
  }

  const trades: Record<string, TradeState> = { ...(state.trades ?? {}) };
  for (const tid of catalog.listTradeIds?.() ?? []) {
    const def = catalog.getTrade?.(tid);
    if (!def) continue;
    const maxStock = Math.max(1, Math.round(def.max * passives.tradeMaxMul));
    const cur = trades[tid] ?? { stock: maxStock, refreshRemainingHours: def.time };
    const nextTimer = cur.refreshRemainingHours - hours;
    if (nextTimer <= 0) {
      trades[tid] = { stock: maxStock, refreshRemainingHours: def.time };
    } else {
      trades[tid] = { ...cur, refreshRemainingHours: Math.round(nextTimer * 100) / 100 };
    }
  }

  return {
    facilities: { farm, traps, alco, wellWater },
    cooldowns,
    trades,
  };
}

function resolveDailyCookedSpoilage(
  state: WorldState,
  prevDay: number,
  nextDay: number,
  catalog: DomainCatalogView
): { readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (!isRemixMode(state) || nextDay <= prevDay || state.dead) {
    return { nextState: state, events: [] };
  }
  const protectionDays = getRemixProtectionDays(catalog);
  if (nextDay <= protectionDays) {
    return { nextState: state, events: [] };
  }
  const mutMods = computeEffectiveMutatorModifiers(state, catalog, nextDay);
  if (mutMods.dailyCookedSpoilRate <= 0) {
    return { nextState: state, events: [] };
  }
  const spoilDays = Math.max(0, nextDay - Math.max(prevDay, protectionDays));
  if (spoilDays <= 0) {
    return { nextState: state, events: [] };
  }

  const effectiveRate = 1 - Math.pow(1 - mutMods.dailyCookedSpoilRate, spoilDays);
  const containers: Record<string, { items: Record<string, number>; capacity: number; isDone?: boolean }> = {};
  for (const [k, v] of Object.entries(state.containers)) {
    containers[k] = { ...v, items: { ...v.items } };
  }

  const spoiled: Record<string, number> = {};
  for (const boxId of ['bag', 'bigBox'] as const) {
    const box = containers[boxId];
    if (!box) continue;
    for (const [itemId, count] of Object.entries(box.items)) {
      if (count < 2) continue;
      if (!hasRemixItemTag(itemId, 'cooked_food', catalog)) continue;
      const loss = Math.min(count - 1, Math.max(1, Math.round(count * effectiveRate)));
      if (loss <= 0) continue;
      box.items[itemId] = count - loss;
      spoiled[itemId] = (spoiled[itemId] ?? 0) + loss;
    }
  }

  if (Object.keys(spoiled).length === 0) {
    return { nextState: state, events: [] };
  }

  return {
    nextState: { ...state, containers },
    events: [{ type: 'REMIX_FOOD_SPOILED', day: nextDay, spoiled }],
  };
}

function resolveDailyRobberCheck(
  state: WorldState,
  addedDays: number,
  nextDay: number,
  catalog: DomainCatalogView
): { readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (addedDays <= 0 || state.dead) {
    return { nextState: state, events: [] };
  }
  const passives = computePassiveBonuses(state, catalog);
  const mutMods = computeEffectiveMutatorModifiers(state, catalog, nextDay);
  const baseInterval = catalog.balance.ROBBER_DAY ?? 10;
  const cooldown = state.robber.cooldownDays - addedDays;
  if (cooldown > 0) {
    return {
      nextState: { ...state, robber: { ...state.robber, cooldownDays: cooldown } },
      events: [],
    };
  }

  const trapId = catalog.initialLoadout.campTrapBuildingId;
  const hasTrap = Boolean(trapId && state.buildings[trapId]?.owned);
  const defenseLevel = passives.lockBonusDays + (hasTrap ? 1 : 0);
  const theftRatio = computeRobberTheftRatio(state, catalog);

  const equippedIds = new Set(Object.values(state.player.equip).filter((x): x is string => Boolean(x)));
  const protectedSet = new Set(state.protectedItems ?? []);
  const clueId = catalog.initialLoadout.robberClueItemId ?? null;

  const containers: Record<string, { items: Record<string, number>; capacity: number; isDone?: boolean }> = {};
  for (const [k, v] of Object.entries(state.containers)) {
    containers[k] = { ...v, items: { ...v.items } };
  }

  const stolen: Record<string, number> = {};
  const targetOrder: Array<'bigBox' | 'bag'> = ['bigBox', 'bag'];
  for (const boxId of targetOrder) {
    const box = containers[boxId];
    if (!box) continue;
    for (const [itemId, count] of Object.entries(box.items)) {
      if (count <= 1) continue;
      if (equippedIds.has(itemId) || protectedSet.has(itemId) || itemId === clueId) continue;
      const def = catalog.getItem(itemId);
      if (def?.type === 'quest') continue;
      const take = Math.max(1, Math.floor(count * theftRatio));
      if (take <= 0) continue;
      const left = count - take;
      if (left <= 0) delete box.items[itemId];
      else box.items[itemId] = left;
      stolen[itemId] = (stolen[itemId] ?? 0) + take;
    }
    if (Object.keys(stolen).length > 0) break;
  }

  let clueCount = 0;
  if (clueId && containers.bag) {
    clueCount = 1;
    containers.bag.items[clueId] = (containers.bag.items[clueId] ?? 0) + clueCount;
  }

  const nextCooldown = Math.max(1, baseInterval + passives.lockBonusDays + mutMods.robberIntervalDelta);
  const events: DomainEvent[] = [
    {
      type: 'ROBBER_RAIDED',
      day: nextDay,
      stolen,
      clueItemId: clueId,
      clueCount,
      defenseLevel,
    },
  ];
  if (clueId && clueCount > 0) {
    events.push({ type: 'ITEM_GAINED', boxId: 'bag', itemId: clueId, count: clueCount });
  }

  return {
    nextState: {
      ...state,
      containers,
      robber: { active: true, cooldownDays: nextCooldown },
    },
    events,
  };
}

export function advanceTime(
  state: WorldState,
  hours: number,
  catalog: DomainCatalogView,
  options?: { readonly tempOverride?: number }
): { readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (hours <= 0) return { nextState: state, events: [] };

  const events: DomainEvent[] = [];
  const prevDay = state.time.day;
  const startHour = state.time.hour;
  const totalHours = startHour + hours;
  const timeInNight = getTimeInNight(startHour, totalHours, catalog);
  const addedDays = Math.floor(totalHours / 24);
  const nextDay = prevDay + addedDays;
  const nextHour = Math.round((totalHours % 24) * 100) / 100;
  const night = isNightHour(nextHour, catalog);
  const nextSeason = computeSeason(nextDay, state.startSeason, catalog.balance.SEASON_CIRCLE);

  events.push({ type: 'TIME_ADVANCED', hours, day: nextDay, hour: nextHour, isNight: night });
  if (nextSeason !== state.season) {
    events.push({ type: 'SEASON_CHANGED', from: state.season, to: nextSeason });
  }

  let nextMutatorsActivatedAlerted = state.mutatorsActivatedAlerted;
  if (
    isRemixMode(state) &&
    !state.mutatorsActivatedAlerted &&
    nextDay > getRemixProtectionDays(catalog)
  ) {
    const activeDefs = getActiveMutatorDefs(state, catalog);
    nextMutatorsActivatedAlerted = true;
    if (activeDefs.length > 0) {
      events.push({
        type: 'REMIX_MUTATORS_ACTIVATED',
        day: nextDay,
        mutatorIds: activeDefs.map((d) => d.id),
        mutatorNames: activeDefs.map((d) => d.name),
      });
    }
  }

  const prevWeather: WeatherState = state.weather ?? {
    type: 'clear',
    label: '晴朗',
    tempDelta: 0,
    sanDeltaPerHour: 0,
    remainingHours: 8,
  };
  let nextWeather: WeatherState = {
    ...prevWeather,
    remainingHours: Math.round((prevWeather.remainingHours - hours) * 100) / 100,
  };
  if (nextWeather.remainingHours <= 0) {
    nextWeather = rollNextWeather(state.rngState || state.seed, nextDay, nextHour, nextSeason);
    if (nextWeather.type !== prevWeather.type) {
      events.push({
        type: 'WEATHER_CHANGED',
        from: prevWeather.type,
        to: nextWeather.type,
        label: nextWeather.label,
        tempDelta: nextWeather.tempDelta,
      });
    }
  }

  const mutMods = computeEffectiveMutatorModifiers(state, catalog, nextDay);
  const eqAffixes = aggregateEquippedAffixes(state, catalog);

  const baseMax = catalog.balance.MAX_STATE;
  const maxHp = getMaxState(state, 'hp', catalog);
  const maxFull = getMaxState(state, 'full', catalog);
  const maxMoist = getMaxState(state, 'moist', catalog);
  const maxPs = getMaxState(state, 'ps', catalog);
  const maxSan = getMaxState(state, 'san', catalog);
  let nextHp = state.player.vitals.hp;
  let nextFull = state.player.vitals.full;
  let nextMoist = state.player.vitals.moist;
  let nextPs = state.player.vitals.ps;
  let nextSan = state.player.vitals.san;
  let nextTemp = state.player.vitals.temp;

  // 1. Equipped items: temp modifiers & hourly `rec` recovery (legacy/src/main.js addTime)
  let tempBuff = 0;
  const tempDownMuls: number[] = [];
  const tempUpMuls: number[] = [];
  for (const itemId of Object.values(state.player.equip)) {
    if (!itemId) continue;
    const def = catalog.getItem(itemId);
    if (!def) continue;
    if (typeof def.tempBuff === 'number') tempBuff += def.tempBuff;
    if (typeof def.tempDownMul === 'number' && def.tempDownMul > 0) tempDownMuls.push(def.tempDownMul);
    if (typeof def.tempUpMul === 'number' && def.tempUpMul > 0) tempUpMuls.push(def.tempUpMul);
    if (def.rec) {
      for (const [attr, perHour] of Object.entries(def.rec)) {
        const delta = hours * perHour;
        if (attr === 'hp') nextHp = Math.min(maxHp, nextHp + delta);
        else if (attr === 'full') nextFull = Math.min(maxFull, nextFull + delta);
        else if (attr === 'moist') nextMoist = Math.min(maxMoist, nextMoist + delta);
        else if (attr === 'ps') nextPs = Math.min(maxPs, nextPs + delta);
        else if (attr === 'san') nextSan = Math.min(maxSan, nextSan + delta);
      }
    }
  }

  // 2. 0-centered gradual temperature model with half-step overshoot guard
  const placeDef = state.scene.current === 'place' && state.scene.placeId ? catalog.getPlace(state.scene.placeId) : undefined;
  const baseEnvTemp = (options?.tempOverride ?? computeEnvTemperature(nextSeason, night, 0)) + mutMods.envTempDelta;
  const targetTemp = baseEnvTemp + tempBuff + (placeDef?.temp ?? 0);
  let tempChange = (targetTemp > nextTemp ? hours : -hours) * 2;
  if (tempChange < 0) {
    for (const mul of tempDownMuls) tempChange *= mul;
  } else if (tempChange > 0) {
    for (const mul of tempUpMuls) tempChange *= mul;
  }

  nextTemp += tempChange / 2;
  if ((tempChange > 0) === (nextTemp > targetTemp)) nextTemp = targetTemp;

  // 3. Cold / Heat penalties (exact v0.32 formula: no extra direct cold HP drain!)
  let frozeOverflow = false;
  if (nextTemp < -20) {
    nextPs -= Math.ceil((hours * (-20 - nextTemp)) / 10);
  }
  if (nextPs < 0) {
    nextHp += nextPs;
    nextPs = 0;
    if (nextTemp < -20) frozeOverflow = true;
  }
  if (nextTemp > 20) {
    nextMoist -= Math.ceil((hours * (nextTemp - 20)) / 10);
  }

  nextTemp += tempChange / 2;
  if ((tempChange > 0) === (nextTemp > targetTemp)) nextTemp = targetTemp;
  const bodyTemp = Math.round(nextTemp * 100) / 100;

  // 4. Full, Moist (plus affix furnace drain), and wilderness night / mist Sanity decay
  nextFull -= hours * catalog.balance.FULL_DESC_PER_HOUR;
  nextMoist -= hours * (catalog.balance.MOIST_DESC_PER_HOUR + eqAffixes.extraMoistDrainPerHour);
  if (state.scene.current !== 'home' && timeInNight > 0) {
    nextSan -= catalog.balance.SAN_DESC_PER_HOUR * timeInNight;
  }
  if (state.scene.current !== 'home' && mutMods.wildernessSanDrainPerHour > 0) {
    nextSan -= hours * mutMods.wildernessSanDrainPerHour;
  }

  // 5. Holistic state average dynamic sanity adjustment (legacy/src/main.js:6125-6139)
  const stateCurrentSum =
    nextHp / maxHp +
    nextFull / maxFull +
    nextMoist / maxMoist +
    nextPs / maxPs +
    nextSan / maxSan +
    (baseMax - 2 * Math.abs(bodyTemp)) / baseMax;
  const totalState = stateCurrentSum / 6;
  nextSan += (totalState - 0.7) * (maxSan / baseMax);

  nextFull = clampVital(nextFull, maxFull);
  nextMoist = clampVital(nextMoist, maxMoist);
  nextPs = clampVital(nextPs, maxPs);
  nextSan = clampVital(nextSan, maxSan);
  nextHp = clampVital(nextHp, maxHp);

  let deathCause: string | null = null;
  if (nextHp <= 0 && frozeOverflow) {
    deathCause = 'frozen';
  }
  if (nextFull <= 0) {
    nextHp = clampVital(nextHp - hours * 6, maxHp);
    if (nextHp <= 0 && !deathCause) deathCause = 'starvation';
  }
  if (nextMoist <= 0) {
    nextHp = clampVital(nextHp - hours * 8, maxHp);
    if (nextHp <= 0 && !deathCause) deathCause = 'dehydration';
  }
  if (nextSan <= 0) {
    nextHp = clampVital(nextHp - hours * 4, maxHp);
    if (nextHp <= 0 && !deathCause) deathCause = 'insanity';
  }

  events.push({
    type: 'VITALS_CHANGED',
    delta: {
      full: Math.round((nextFull - state.player.vitals.full) * 100) / 100,
      moist: Math.round((nextMoist - state.player.vitals.moist) * 100) / 100,
      san: Math.round((nextSan - state.player.vitals.san) * 100) / 100,
      ps: Math.round((nextPs - state.player.vitals.ps) * 100) / 100,
      hp: Math.round((nextHp - state.player.vitals.hp) * 100) / 100,
      temp: bodyTemp,
    },
    reason: 'time_decay',
  });

  const dead = nextHp <= 0;
  if (dead) {
    events.push({ type: 'PLAYER_DIED', cause: deathCause ?? 'exhaustion', day: nextDay });
  }

  const regen = regeneratePlaceResources(state.places, addedDays, nextSeason, catalog);
  if (regen.placesUpdated > 0) {
    events.push({ type: 'RESOURCES_REGENERATED', daysPassed: addedDays, placesUpdated: regen.placesUpdated });
  }

  const prog = advanceFacilitiesAndTrades(state, hours, nextSeason, catalog, nextDay);

  let nextState: WorldState = {
    ...state,
    ...(nextMutatorsActivatedAlerted !== undefined
      ? { mutatorsActivatedAlerted: nextMutatorsActivatedAlerted }
      : {}),
    dead,
    deathCause: dead ? (deathCause ?? 'exhaustion') : state.deathCause,
    time: { day: nextDay, hour: nextHour },
    season: nextSeason,
    weather: nextWeather,
    places: regen.nextPlaces,
    facilities: prog.facilities,
    trades: prog.trades,
    ...(state.activeMarketMerchants !== undefined
      ? {
          activeMarketMerchants: (() => {
            const survived = state.activeMarketMerchants
              .map((m) => ({ ...m, remainingHours: Math.round((m.remainingHours - hours) * 100) / 100 }))
              .filter((m) => m.remainingHours > 0);
            if (addedDays <= 0 || survived.length >= 4) return survived;
            const eligible = (catalog.listTradeIds?.() ?? []).filter((tid) => {
              const def = catalog.getTrade?.(tid);
              if (!def) return false;
              if (def.day && nextDay < def.day) return false;
              if (def.season && nextSeason !== def.season) return false;
              return !survived.some((s) => s.tradeId === tid);
            });
            const nextList = [...survived];
            const arrivals = Math.min(eligible.length, Math.min(2, 4 - nextList.length));
            const offset = eligible.length > 0 ? Math.abs((state.seed + nextDay * 13) % eligible.length) : 0;
            for (let i = 0; i < arrivals; i++) {
              const tid = eligible[(offset + i * 5) % eligible.length]!;
              const def = catalog.getTrade?.(tid);
              if (def && !nextList.some((m) => m.tradeId === tid)) {
                nextList.push({ tradeId: tid, remainingHours: def.time || 24 });
              }
            }
            return nextList;
          })(),
        }
      : {}),
    player: {
      ...state.player,
      cooldowns: prog.cooldowns,
      vitals: {
        ...state.player.vitals,
        hp: nextHp,
        full: nextFull,
        moist: nextMoist,
        ps: nextPs,
        san: nextSan,
        temp: bodyTemp,
      },
    },
  };

  if (addedDays > 0 && !dead) {
    const spoil = resolveDailyCookedSpoilage(nextState, prevDay, nextDay, catalog);
    nextState = spoil.nextState;
    events.push(...spoil.events);

    const raid = resolveDailyRobberCheck(nextState, addedDays, nextDay, catalog);
    nextState = raid.nextState;
    events.push(...raid.events);
  }

  return { nextState, events };
}

export function computeRobberTheftRatio(state: WorldState, catalog: DomainCatalogView): number {
  const passives = computePassiveBonuses(state, catalog);
  const secSciId = catalog.initialLoadout.securityBoxScienceId;
  const secLevel = Math.max(passives.securityBoxLevel, secSciId ? (state.player.skills[secSciId] ?? 0) : 0);
  const baseStole = (catalog.balance.STOLE ?? 0.3) * Math.pow(0.9, secLevel);
  return Math.round(baseStole * 10000) / 10000;
}
