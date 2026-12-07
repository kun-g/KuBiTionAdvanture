import type { DomainCatalogView, DomainEvent, Season, WorldState } from '../state/world-state.js';

const SEASON_ORDER: readonly Season[] = ['spring', 'summer', 'autumn', 'winter'];

export function isNightHour(hour: number, catalog: DomainCatalogView): boolean {
  return hour >= catalog.balance.NIGHT_BEGIN || hour < catalog.balance.NIGHT_END;
}

export function computeSeason(day: number, startSeason: 'spring' | 'autumn', seasonCircle: number): Season {
  const startIdx = startSeason === 'spring' ? 0 : 2;
  const cycle = Math.max(1, seasonCircle);
  const offset = Math.floor((day - 1) / cycle);
  return SEASON_ORDER[(startIdx + offset) % 4]!;
}

export function computeEnvTemperature(season: Season, night: boolean): number {
  const base: Record<Season, [number, number]> = {
    spring: [18, 10],
    summer: [30, 22],
    autumn: [14, 6],
    winter: [-4, -14],
  };
  return night ? base[season][1] : base[season][0];
}

export function clampVital(value: number, max: number): number {
  return Math.max(0, Math.min(max, Math.round(value * 100) / 100));
}

export function advanceTime(
  state: WorldState,
  hours: number,
  catalog: DomainCatalogView
): { readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (hours <= 0) return { nextState: state, events: [] };

  const events: DomainEvent[] = [];
  let totalHours = state.time.hour + hours;
  const addedDays = Math.floor(totalHours / 24);
  const nextDay = state.time.day + addedDays;
  const nextHour = Math.round((totalHours % 24) * 100) / 100;
  const night = isNightHour(nextHour, catalog);
  const nextSeason = computeSeason(nextDay, state.startSeason, catalog.balance.SEASON_CIRCLE);

  events.push({ type: 'TIME_ADVANCED', hours, day: nextDay, hour: nextHour, isNight: night });
  if (nextSeason !== state.season) {
    events.push({ type: 'SEASON_CHANGED', from: state.season, to: nextSeason });
  }

  const max = catalog.balance.MAX_STATE;
  const fullLoss = hours * catalog.balance.FULL_DESC_PER_HOUR;
  const moistLoss = hours * catalog.balance.MOIST_DESC_PER_HOUR;
  const sanLoss = night && state.scene.current !== 'home' ? hours * catalog.balance.SAN_DESC_PER_HOUR : 0;

  let nextFull = clampVital(state.player.vitals.full - fullLoss, max);
  let nextMoist = clampVital(state.player.vitals.moist - moistLoss, max);
  let nextSan = clampVital(state.player.vitals.san - sanLoss, max);
  let nextHp = state.player.vitals.hp;

  // Starvation / dehydration damages HP
  let deathCause: string | null = null;
  if (nextFull <= 0) {
    nextHp = clampVital(nextHp - hours * 6, max);
    if (nextHp <= 0) deathCause = 'starvation';
  }
  if (nextMoist <= 0) {
    nextHp = clampVital(nextHp - hours * 8, max);
    if (nextHp <= 0 && !deathCause) deathCause = 'dehydration';
  }
  if (nextSan <= 0) {
    nextHp = clampVital(nextHp - hours * 4, max);
    if (nextHp <= 0 && !deathCause) deathCause = 'insanity';
  }

  const envTemp = computeEnvTemperature(nextSeason, night);
  events.push({
    type: 'VITALS_CHANGED',
    delta: {
      full: Math.round((nextFull - state.player.vitals.full) * 100) / 100,
      moist: Math.round((nextMoist - state.player.vitals.moist) * 100) / 100,
      san: Math.round((nextSan - state.player.vitals.san) * 100) / 100,
      hp: Math.round((nextHp - state.player.vitals.hp) * 100) / 100,
    },
    reason: 'time_decay',
  });

  const dead = nextHp <= 0;
  if (dead) {
    events.push({ type: 'PLAYER_DIED', cause: deathCause ?? 'exhaustion', day: nextDay });
  }

  const nextState: WorldState = {
    ...state,
    dead,
    deathCause: dead ? (deathCause ?? 'exhaustion') : state.deathCause,
    time: { day: nextDay, hour: nextHour },
    season: nextSeason,
    player: {
      ...state.player,
      vitals: {
        ...state.player.vitals,
        hp: nextHp,
        full: nextFull,
        moist: nextMoist,
        san: nextSan,
        temp: envTemp,
      },
    },
  };

  return { nextState, events };
}
