import type { RandomPort } from '../prng.js';
import type { DomainCatalogView, DomainEvent, WorldState } from '../state/world-state.js';
import { createInitialWorldState } from '../state/world-state.js';
import { addItemsToBox } from './inventory.js';
import { advanceTime, clampVital } from './time.js';

export function startCombat(
  state: WorldState,
  monsterId: string,
  catalog: DomainCatalogView,
  rng: RandomPort,
  forcedPrefixId?: string | null
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const mst = catalog.getMonster(monsterId);
  if (!mst) return { ok: false, errorCode: 'UNKNOWN_MONSTER', nextState: state, events: [] };

  let prefixId: string | null = null;
  if (forcedPrefixId !== undefined) {
    prefixId = forcedPrefixId;
  } else {
    const prefixes = catalog.listPrefixIds().filter((p) => p !== 'upper');
    if (prefixes.length > 0 && rng.next() < 0.35) {
      prefixId = prefixes[rng.int(0, prefixes.length - 1)] ?? null;
    }
  }

  const prefix = prefixId ? catalog.getPrefix(prefixId) : undefined;
  const buff = prefix?.buff ?? 0;
  const maxHp = Math.round(mst.maxHp * (prefixId === 'fat' || prefixId === 'def' ? 1 + buff : 1));
  const damage = Math.round(mst.damage * (prefixId === 'atk' ? 1 + buff : 1));
  const monsterName = `${prefix?.name ?? ''}${mst.name}`;

  const nextState: WorldState = {
    ...state,
    rngState: rng.getState(),
    scene: { ...state.scene, current: 'battle' },
    battle: {
      active: true,
      monsterId,
      monsterName,
      prefixId,
      monsterHp: maxHp,
      monsterMaxHp: maxHp,
      monsterDamage: damage,
    },
  };

  return {
    ok: true,
    nextState,
    events: [
      { type: 'SCENE_CHANGED', from: state.scene.current, to: 'battle', placeId: state.scene.placeId },
      { type: 'COMBAT_STARTED', monsterId, prefixId, monsterName },
    ],
  };
}

export function resolveCombatAction(
  state: WorldState,
  action: 'attack' | 'flee',
  catalog: DomainCatalogView,
  rng: RandomPort
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (!state.battle.active || !state.battle.monsterId) {
    return { ok: false, errorCode: 'NOT_IN_COMBAT', nextState: state, events: [] };
  }

  if (action === 'flee') {
    const timed = advanceTime(
      {
        ...state,
        rngState: rng.getState(),
        scene: { current: 'home', placeId: null, activeEventId: null },
        battle: { ...state.battle, active: false },
      },
      1,
      catalog
    );
    return {
      ok: true,
      nextState: timed.nextState,
      events: [
        { type: 'COMBAT_ENDED', outcome: 'fled' },
        { type: 'SCENE_CHANGED', from: 'battle', to: 'home', placeId: null },
        ...timed.events,
      ],
    };
  }

  const events: DomainEvent[] = [];
  const weaponId = state.player.equip.hand;
  const weaponDef = weaponId ? catalog.getItem(weaponId) : undefined;
  const basePlayerDmg = weaponDef?.damage ?? 12;
  const defMult = state.battle.prefixId === 'def' ? 0.8 : 1.0;
  const playerDmg = Math.max(1, Math.round(basePlayerDmg * defMult));

  const nextMstHp = Math.max(0, state.battle.monsterHp - playerDmg);
  events.push({ type: 'COMBAT_HIT', actor: 'player', damage: playerDmg, remainingHp: nextMstHp });

  const nextDurable = { ...state.player.durable };
  if (weaponId && nextDurable[weaponId] !== undefined) {
    nextDurable[weaponId] = Math.max(0, nextDurable[weaponId]! - 1);
    events.push({ type: 'DURABILITY_CHANGED', itemId: weaponId, remaining: nextDurable[weaponId]! });
  }

  let cur: WorldState = {
    ...state,
    rngState: rng.getState(),
    player: { ...state.player, durable: nextDurable },
    battle: { ...state.battle, monsterHp: nextMstHp },
  };

  if (nextMstHp <= 0) {
    const mstDef = catalog.getMonster(state.battle.monsterId);
    const loot: Record<string, number> = { ...(mstDef?.reward ?? {}) };
    for (const [itemId, chance] of Object.entries(mstDef?.chanceGet ?? {})) {
      if (rng.next() < chance) loot[itemId] = (loot[itemId] ?? 0) + 1;
    }
    const added = addItemsToBox(cur, 'bag', loot);
    cur = {
      ...added.nextState,
      rngState: rng.getState(),
      scene: { current: 'home', placeId: null, activeEventId: null },
      battle: { ...cur.battle, active: false },
    };
    return {
      ok: true,
      nextState: cur,
      events: [
        ...events,
        ...added.events,
        { type: 'COMBAT_ENDED', outcome: 'victory', loot },
        { type: 'SCENE_CHANGED', from: 'battle', to: 'home', placeId: null },
      ],
    };
  }

  // Monster counter-attack
  const mstDmg = Math.max(1, state.battle.monsterDamage);
  const nextPlayerHp = clampVital(cur.player.vitals.hp - mstDmg, catalog.balance.MAX_STATE);
  events.push({ type: 'COMBAT_HIT', actor: 'monster', damage: mstDmg, remainingHp: nextPlayerHp });

  const dead = nextPlayerHp <= 0;
  if (dead) {
    events.push({ type: 'COMBAT_ENDED', outcome: 'defeat' });
    events.push({ type: 'PLAYER_DIED', cause: `combat:${state.battle.monsterId}`, day: cur.time.day });
  }

  return {
    ok: true,
    nextState: {
      ...cur,
      dead,
      deathCause: dead ? `combat:${state.battle.monsterId}` : cur.deathCause,
      battle: dead ? { ...cur.battle, active: false } : cur.battle,
      player: {
        ...cur.player,
        vitals: { ...cur.player.vitals, hp: nextPlayerHp },
      },
    },
    events,
  };
}

export function reincarnateWorld(
  state: WorldState,
  catalog: DomainCatalogView
): { readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const nextGen = state.generation + 1;
  const fresh = createInitialWorldState(state.seed + nextGen, catalog, {
    generation: nextGen,
    startSeason: state.startSeason,
  });
  return {
    nextState: fresh,
    events: [{ type: 'REINCARNATED', generation: nextGen }],
  };
}
