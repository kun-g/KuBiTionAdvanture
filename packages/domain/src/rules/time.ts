import type { DomainCatalogView, DomainEvent, PlaceState, RegenSpeedInfo, Season, TempStatus, TradeState, WeatherState, WorldState } from '../state/world-state.js';
import { computePassiveBonuses } from './inventory.js';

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
  return Math.max(0.1, Math.round(baseHours * equipMul * passives.travelSpeedMul * 100) / 100);
}

export function isNightHour(hour: number, catalog: DomainCatalogView): boolean {
  return hour >= catalog.balance.NIGHT_BEGIN || hour < catalog.balance.NIGHT_END;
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
    spring: [18, 10],
    summer: [30, 22],
    autumn: [14, 6],
    winter: [-4, -14],
  };
  return (night ? base[season][1] : base[season][0]) + weatherTempDelta;
}

export function computeBodyTemperature(state: WorldState, catalog: DomainCatalogView, envTempOverride?: number): number {
  const night = isNightHour(state.time.hour, catalog);
  const baseEnv = envTempOverride ?? computeEnvTemperature(state.season, night, state.weather?.tempDelta ?? 0);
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
  if (bodyTemp >= 36) return { id: 'veryHot', label: '酷暑', desc: '迅速地流失大量水分。' };
  if (bodyTemp >= 29) return { id: 'hot', label: '炎热', desc: '轻易地流失水分。' };
  if (bodyTemp >= 24) return { id: 'warm', label: '温暖', desc: '开始感觉到温热了。' };
  if (bodyTemp >= 12) return { id: 'nice', label: '舒适', desc: '这是最为舒适的温度。' };
  if (bodyTemp >= 4) return { id: 'cool', label: '微凉', desc: '开始感觉到凉意了。' };
  if (bodyTemp >= -4) return { id: 'cold', label: '寒冷', desc: '开始流失体力值，之后便会侵蚀生命。' };
  return { id: 'veryCold', label: '极寒', desc: '迅速流失体力值，之后便会侵蚀生命。' };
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

function advanceFacilitiesAndTrades(
  state: WorldState,
  hours: number,
  season: Season,
  catalog: DomainCatalogView
): {
  readonly facilities: NonNullable<WorldState['facilities']>;
  readonly cooldowns: Readonly<Record<string, number>>;
  readonly trades: Readonly<Record<string, TradeState>>;
} {
  const passives = computePassiveBonuses(state, catalog);
  const fac = state.facilities ?? { farm: [], traps: [], alco: [], wellWater: 10 };

  const farm = fac.farm.map((p) => {
    if (p.ready || season === 'winter') return p;
    const elapsedHours = Math.round((p.elapsedHours + hours) * 100) / 100;
    return { ...p, elapsedHours, ready: elapsedHours >= p.timeMax };
  });

  const alco = fac.alco.map((a) => {
    if (a.ready || season === 'winter') return a;
    const elapsedHours = Math.round((a.elapsedHours + hours) * 100) / 100;
    return { ...a, elapsedHours, ready: elapsedHours >= a.timeMax };
  });

  const traps = fac.traps.map((t) => {
    if (t.triggered) return t;
    const def = catalog.getTrap?.(t.trapId);
    const effChance = Math.max(0.1, (def?.chance ?? 0.2) + passives.trapChanceBonus);
    const triggerHours = Math.max(6, Math.round(6 / effChance));
    const elapsedHours = Math.round((t.elapsedHours + hours) * 100) / 100;
    return { ...t, elapsedHours, triggered: elapsedHours >= triggerHours };
  });

  const wellCap = 10 + passives.wellBonus * 5;
  const wellRate = 0.5 + passives.wellBonus * 0.25;
  const wellWater = Math.min(wellCap, Math.round((fac.wellWater + hours * wellRate) * 100) / 100);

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

  const nextCooldown = Math.max(1, baseInterval + passives.lockBonusDays);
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
  catalog: DomainCatalogView
): { readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (hours <= 0) return { nextState: state, events: [] };

  const events: DomainEvent[] = [];
  const totalHours = state.time.hour + hours;
  const addedDays = Math.floor(totalHours / 24);
  const nextDay = state.time.day + addedDays;
  const nextHour = Math.round((totalHours % 24) * 100) / 100;
  const night = isNightHour(nextHour, catalog);
  const nextSeason = computeSeason(nextDay, state.startSeason, catalog.balance.SEASON_CIRCLE);

  events.push({ type: 'TIME_ADVANCED', hours, day: nextDay, hour: nextHour, isNight: night });
  if (nextSeason !== state.season) {
    events.push({ type: 'SEASON_CHANGED', from: state.season, to: nextSeason });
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

  const envTemp = computeEnvTemperature(nextSeason, night, nextWeather.tempDelta);
  const bodyTemp = computeBodyTemperature(
    { ...state, time: { day: nextDay, hour: nextHour }, season: nextSeason, weather: nextWeather },
    catalog,
    envTemp
  );
  const tempStatus = describeBodyTemperature(bodyTemp);

  const max = catalog.balance.MAX_STATE;
  const fullLoss = hours * catalog.balance.FULL_DESC_PER_HOUR;
  const heatMoistExtra = tempStatus.id === 'veryHot' ? hours * 3 : tempStatus.id === 'hot' ? hours * 1.5 : 0;
  const moistLoss = hours * catalog.balance.MOIST_DESC_PER_HOUR + heatMoistExtra;
  const weatherSanExtra = state.scene.current !== 'home' ? hours * nextWeather.sanDeltaPerHour : 0;
  const sanLoss = (night && state.scene.current !== 'home' ? hours * catalog.balance.SAN_DESC_PER_HOUR : 0) + weatherSanExtra;
  const coldPsExtra = tempStatus.id === 'veryCold' ? hours * 5 : tempStatus.id === 'cold' ? hours * 2.5 : 0;

  let nextFull = clampVital(state.player.vitals.full - fullLoss, max);
  let nextMoist = clampVital(state.player.vitals.moist - moistLoss, max);
  let nextSan = clampVital(state.player.vitals.san - sanLoss, max);
  let nextPs = clampVital(state.player.vitals.ps - coldPsExtra, max);
  let nextHp = state.player.vitals.hp;

  let deathCause: string | null = null;
  if (tempStatus.id === 'veryCold') {
    nextHp = clampVital(nextHp - hours * 4, max);
    if (nextHp <= 0) deathCause = 'hypothermia';
  } else if (tempStatus.id === 'cold') {
    nextHp = clampVital(nextHp - hours * 2, max);
    if (nextHp <= 0) deathCause = 'hypothermia';
  }
  if (nextFull <= 0) {
    nextHp = clampVital(nextHp - hours * 6, max);
    if (nextHp <= 0 && !deathCause) deathCause = 'starvation';
  }
  if (nextMoist <= 0) {
    nextHp = clampVital(nextHp - hours * 8, max);
    if (nextHp <= 0 && !deathCause) deathCause = 'dehydration';
  }
  if (nextSan <= 0) {
    nextHp = clampVital(nextHp - hours * 4, max);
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

  const prog = advanceFacilitiesAndTrades(state, hours, nextSeason, catalog);

  let nextState: WorldState = {
    ...state,
    dead,
    deathCause: dead ? (deathCause ?? 'exhaustion') : state.deathCause,
    time: { day: nextDay, hour: nextHour },
    season: nextSeason,
    weather: nextWeather,
    places: regen.nextPlaces,
    facilities: prog.facilities,
    trades: prog.trades,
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
