import type { RandomPort } from '../prng.js';
import {
  ALL_EQUIP_SLOTS,
  type DomainCatalogView,
  type DomainEvent,
  type ImprovisedCombatEffectIntent,
  type ImprovisedEventEffectIntent,
  type ImprovisedModifier,
  type ImprovisedOutcomePayload,
  type ImprovisedPlausibility,
  type PlayerVitals,
  type WorldState,
} from '../state/world-state.js';
import { settleCombatVictory } from './combat.js';
import { addItemsToBagWithOverflow } from './inventory.js';
import { clampVital, getMaxState } from './time.js';

export const MAX_IMPROVISED_TACTIC_CHARS = 60;
export const MAX_IMPROVISED_WAGER_TYPES = 3;
export const MAX_IMPROVISED_SUCCESS_CHANCE_PCT = 95;
export const BOSS_IMPROVISED_MAX_DAMAGE_RATIO = 0.35;

export type {
  ImprovisedPlausibility,
  ImprovisedModifier,
  ImprovisedCombatEffectIntent,
  ImprovisedEventEffectIntent,
  ImprovisedOutcomePayload,
};

const VALID_PLAUSIBILITIES = new Set<ImprovisedPlausibility>([
  'brilliant',
  'reasonable',
  'stretch',
  'absurd',
]);

const DEDICATED_META_EVENT_TYPES = new Set(['boss', 'reincarnation', 'faction']);

function sanitizeModifiers(mods?: readonly ImprovisedModifier[]): readonly ImprovisedModifier[] {
  if (!Array.isArray(mods)) return [];
  return mods
    .slice(0, 6)
    .map((m) => ({
      label: String(m?.label ?? '').trim().slice(0, 48),
      bonusPct: Math.max(-95, Math.min(95, Math.round(Number(m?.bonusPct) || 0))),
    }))
    .filter((m) => m.label.length > 0);
}

/**
 * Pure deterministic engine-authoritative settlement for improvised AI DM tactics (`APPLY_IMPROVISED_OUTCOME`).
 * - Verifies all 1..3 wagered items exist strictly inside `state.containers.bag` (anti-bluff guard).
 * - Deducts wagered items from `bag` upon execution.
 * - Clamps `successChancePct` to `0..95` (`absurd` forced to `0%`) and rolls `0..99` on engine `SeededRng`.
 * - Enforces hard numeric budgets (Boss single-hit cap `<= 35%` max HP, legitimate monster/event drop tables only).
 */
export function applyImprovisedOutcome(
  state: WorldState,
  payload: ImprovisedOutcomePayload,
  catalog: DomainCatalogView,
  rng: RandomPort
): {
  readonly ok: boolean;
  readonly errorCode?: string;
  readonly nextState: WorldState;
  readonly events: DomainEvent[];
} {
  const cleanTactic = String(payload?.tactic ?? '').trim().slice(0, MAX_IMPROVISED_TACTIC_CHARS);
  if (!cleanTactic) {
    return { ok: false, errorCode: 'EMPTY_TACTIC', nextState: state, events: [] };
  }

  // 1. Validate wagered items (1..3 distinct real items in `bag` with integer quantities >= 1)
  const rawWagerEntries = Object.entries(payload?.wageredItems ?? {});
  if (rawWagerEntries.length < 1 || rawWagerEntries.length > MAX_IMPROVISED_WAGER_TYPES) {
    return { ok: false, errorCode: 'INVALID_WAGER_COUNT', nextState: state, events: [] };
  }

  const normalizedWagers: Record<string, number> = {};
  for (const [rawId, rawCount] of rawWagerEntries) {
    const itemId = rawId.trim();
    if (!itemId || !Number.isFinite(rawCount) || !Number.isInteger(rawCount) || rawCount < 1) {
      return { ok: false, errorCode: 'INVALID_WAGER_COUNT', nextState: state, events: [] };
    }
    if (!catalog.getItem(itemId)) {
      return { ok: false, errorCode: 'UNKNOWN_ITEM', nextState: state, events: [] };
    }
    normalizedWagers[itemId] = rawCount;
  }

  const bag = state.containers.bag;
  if (!bag) {
    return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state, events: [] };
  }
  for (const [itemId, need] of Object.entries(normalizedWagers)) {
    const haveInBag = bag.items[itemId] ?? 0;
    if (haveInBag < need) {
      return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state, events: [] };
    }
  }

  // 2. Validate target scene / event BEFORE deducting items
  if (payload.targetKind === 'combat') {
    if (!state.battle.active || !state.battle.monsterId) {
      return { ok: false, errorCode: 'NOT_IN_COMBAT', nextState: state, events: [] };
    }
  } else if (payload.targetKind === 'event') {
    const eventId = payload.eventId?.trim();
    if (!eventId) {
      return { ok: false, errorCode: 'MISSING_EVENT_ID', nextState: state, events: [] };
    }
    const evDef = catalog.getEvent(eventId);
    if (!evDef) {
      return { ok: false, errorCode: 'UNKNOWN_EVENT', nextState: state, events: [] };
    }
    if (
      (evDef.handlerType && DEDICATED_META_EVENT_TYPES.has(evDef.handlerType)) ||
      (evDef.interactionType && DEDICATED_META_EVENT_TYPES.has(evDef.interactionType))
    ) {
      return { ok: false, errorCode: 'USE_DEDICATED_HANDLER', nextState: state, events: [] };
    }
    const repeatable = Boolean(evDef.forever || evDef.interactionType === 'quest_repeatable');
    if (!repeatable && state.events[eventId]?.experienced) {
      return { ok: false, errorCode: 'EVENT_ALREADY_RESOLVED', nextState: state, events: [] };
    }
    if (evDef.event && !state.events[evDef.event]?.experienced) {
      return { ok: false, errorCode: 'EVENT_PREREQUISITE_LOCKED', nextState: state, events: [] };
    }
  } else {
    return { ok: false, errorCode: 'INVALID_TARGET_KIND', nextState: state, events: [] };
  }

  // 3. Deduct wagered items strictly from `bag` (cleaning up equipped slot if last copy in all containers is spent)
  const nextBagItems: Record<string, number> = { ...bag.items };
  const events: DomainEvent[] = [];
  for (const [itemId, count] of Object.entries(normalizedWagers)) {
    const left = (nextBagItems[itemId] ?? 0) - count;
    if (left <= 0) delete nextBagItems[itemId];
    else nextBagItems[itemId] = left;
    events.push({ type: 'ITEM_CONSUMED', boxId: 'bag', itemId, count });
  }

  const nextContainers = {
    ...state.containers,
    bag: { ...bag, items: nextBagItems },
  };
  const nextEquip = { ...state.player.equip };
  const nextDurable = { ...state.player.durable };
  for (const itemId of Object.keys(normalizedWagers)) {
    const remainingTotal = Object.values(nextContainers).reduce((sum, c) => sum + (c.items[itemId] ?? 0), 0);
    if (remainingTotal <= 0) {
      delete nextDurable[itemId];
      for (const slot of ALL_EQUIP_SLOTS) {
        if (nextEquip[slot] === itemId) {
          nextEquip[slot] = null;
        }
      }
    }
  }

  let cur: WorldState = {
    ...state,
    containers: nextContainers,
    player: {
      ...state.player,
      equip: nextEquip,
      durable: nextDurable,
    },
  };

  // 4. Engine-authoritative probability clamp & deterministic SeededRng roll (0..99)
  const plausibility: ImprovisedPlausibility = VALID_PLAUSIBILITIES.has(payload.plausibility)
    ? payload.plausibility
    : 'stretch';
  const rawChance = Number.isFinite(payload.successChancePct) ? Math.round(payload.successChancePct) : 0;
  const clampedChancePct =
    plausibility === 'absurd'
      ? 0
      : Math.max(0, Math.min(MAX_IMPROVISED_SUCCESS_CHANCE_PCT, rawChance));
  const roll = rng.int(0, 99);
  const succeeded = clampedChancePct > 0 && roll < clampedChancePct;
  const modifiers = sanitizeModifiers(payload.modifiers);
  const narrative =
    (succeeded ? payload.successNarrative : payload.failureNarrative)?.trim() ||
    (succeeded ? '奇策奏效，局势瞬间逆转。' : '谋划落空，非但折损了筹码，还露出了破绽。');

  // 5A. Combat settlement
  if (payload.targetKind === 'combat') {
    const monsterId = cur.battle.monsterId!;
    const isBoss = Boolean(cur.battle.isBoss || monsterId === catalog.initialLoadout.bossMonsterId);
    const monsterMaxHp = Math.max(1, cur.battle.monsterMaxHp);
    const targetName = cur.battle.monsterName ?? catalog.getMonster(monsterId)?.name ?? monsterId;

    if (succeeded) {
      const intent = payload.combatIntent;
      // Optional damage-free escape (disallowed against Boss)
      if (intent?.escapeCombat && !isBoss) {
        const ret = cur.battle.returnScene ?? { current: 'home' as const, placeId: null };
        const escapedState: WorldState = {
          ...cur,
          rngState: rng.getState(),
          scene: { current: ret.current, placeId: ret.placeId, activeEventId: null },
          battle: { ...cur.battle, active: false },
        };
        events.push(
          {
            type: 'IMPROVISED_TACTIC_RESOLVED',
            targetKind: 'combat',
            targetName,
            tactic: cleanTactic,
            plausibility,
            modifiers,
            successChancePct: clampedChancePct,
            roll,
            succeeded: true,
            narrative,
            wageredItems: normalizedWagers,
            escaped: true,
          },
          { type: 'COMBAT_ENDED', outcome: 'fled' },
          { type: 'SCENE_CHANGED', from: 'battle', to: ret.current, placeId: ret.placeId }
        );
        return { ok: true, nextState: escapedState, events };
      }

      const defaultRatio =
        plausibility === 'brilliant' ? 0.85 : plausibility === 'reasonable' ? 0.55 : 0.35;
      const requestedRatio =
        typeof intent?.damageRatio === 'number' && Number.isFinite(intent.damageRatio)
          ? intent.damageRatio
          : defaultRatio;

      let damageDealt: number;
      let bossDamageCapped = false;
      if (isBoss) {
        const clampedBossRatio = Math.min(
          BOSS_IMPROVISED_MAX_DAMAGE_RATIO,
          Math.max(0.15, requestedRatio)
        );
        const maxBossSingleHit = Math.max(
          1,
          Math.floor(monsterMaxHp * BOSS_IMPROVISED_MAX_DAMAGE_RATIO)
        );
        damageDealt = Math.min(maxBossSingleHit, Math.max(1, Math.round(monsterMaxHp * clampedBossRatio)));
        bossDamageCapped = requestedRatio > BOSS_IMPROVISED_MAX_DAMAGE_RATIO;
      } else {
        const clampedRatio = Math.max(0.25, Math.min(1.0, requestedRatio));
        damageDealt = Math.max(1, Math.round(monsterMaxHp * clampedRatio));
      }

      const nextMstHp = Math.max(0, cur.battle.monsterHp - damageDealt);
      events.push({
        type: 'COMBAT_HIT',
        actor: 'player',
        damage: damageDealt,
        remainingHp: nextMstHp,
      });

      let nextPoisonTurns = cur.battle.monsterPoisonTurns ?? 0;
      let nextPoisonDmg = cur.battle.monsterPoisonDmg ?? 0;
      let poisonTurnsApplied: number | undefined;
      if (
        nextMstHp > 0 &&
        typeof intent?.poisonTurns === 'number' &&
        Number.isFinite(intent.poisonTurns) &&
        intent.poisonTurns > 0
      ) {
        poisonTurnsApplied = Math.max(1, Math.min(4, Math.round(intent.poisonTurns)));
        nextPoisonTurns = Math.max(nextPoisonTurns, poisonTurnsApplied);
        const calcPoisonDmg = isBoss
          ? Math.max(4, Math.min(25, Math.round(monsterMaxHp * 0.05)))
          : Math.max(4, Math.min(35, Math.round(monsterMaxHp * 0.12)));
        nextPoisonDmg = Math.max(nextPoisonDmg, calcPoisonDmg);
      }

      cur = {
        ...cur,
        rngState: rng.getState(),
        battle: {
          ...cur.battle,
          monsterHp: nextMstHp,
          monsterPoisonTurns: nextPoisonTurns,
          monsterPoisonDmg: nextPoisonDmg,
        },
      };

      if (nextMstHp <= 0) {
        const victory = settleCombatVictory(cur, catalog, rng, []);
        const endEv = victory.events.find(
          (e): e is Extract<DomainEvent, { type: 'COMBAT_ENDED' }> => e.type === 'COMBAT_ENDED'
        );
        const loot = endEv?.loot && Object.keys(endEv.loot).length > 0 ? endEv.loot : undefined;
        events.push(
          {
            type: 'IMPROVISED_TACTIC_RESOLVED',
            targetKind: 'combat',
            targetName,
            tactic: cleanTactic,
            plausibility,
            modifiers,
            successChancePct: clampedChancePct,
            roll,
            succeeded: true,
            narrative,
            wageredItems: normalizedWagers,
            damageDealt,
            enemyDefeated: true,
            ...(bossDamageCapped ? { bossDamageCapped: true } : {}),
            ...(loot ? { rewardedItems: loot } : {}),
          },
          ...victory.events
        );
        return { ok: true, nextState: victory.nextState, events };
      }

      events.push({
        type: 'IMPROVISED_TACTIC_RESOLVED',
        targetKind: 'combat',
        targetName,
        tactic: cleanTactic,
        plausibility,
        modifiers,
        successChancePct: clampedChancePct,
        roll,
        succeeded: true,
        narrative,
        wageredItems: normalizedWagers,
        damageDealt,
        ...(poisonTurnsApplied ? { poisonTurnsApplied } : {}),
        ...(bossDamageCapped ? { bossDamageCapped: true } : {}),
      });
      return { ok: true, nextState: cur, events };
    }

    // Combat Failure: wagered items lost + clamped counterattack (10%..30% monsterDamage) + minor SAN drop
    const rawCounterRatio =
      typeof payload.combatIntent?.failCounterRatio === 'number' &&
      Number.isFinite(payload.combatIntent.failCounterRatio)
        ? payload.combatIntent.failCounterRatio
        : 0.25;
    const clampedCounterRatio = Math.max(0.1, Math.min(0.3, rawCounterRatio));
    const defLvl = cur.player.skills.def ?? 0;
    const defBuff = catalog.getSkill?.('def')?.buff ?? 0.9;
    const counterDmg = Math.max(
      1,
      Math.round(cur.battle.monsterDamage * clampedCounterRatio * Math.pow(defBuff, defLvl))
    );
    const maxHp = getMaxState(cur, 'hp', catalog);
    const maxSan = getMaxState(cur, 'san', catalog);
    const sanDrop = plausibility === 'absurd' ? 8 : 4;
    const nextHp = clampVital(cur.player.vitals.hp - counterDmg, maxHp);
    const nextSan = clampVital(cur.player.vitals.san - sanDrop, maxSan);
    const sanDelta = Math.round((nextSan - cur.player.vitals.san) * 100) / 100;
    const hpDelta = Math.round((nextHp - cur.player.vitals.hp) * 100) / 100;
    const dead = nextHp <= 0;

    events.push(
      {
        type: 'IMPROVISED_TACTIC_RESOLVED',
        targetKind: 'combat',
        targetName,
        tactic: cleanTactic,
        plausibility,
        modifiers,
        successChancePct: clampedChancePct,
        roll,
        succeeded: false,
        narrative,
        wageredItems: normalizedWagers,
        counterDamageTaken: counterDmg,
        vitalsDelta: { hp: hpDelta, ...(sanDelta !== 0 ? { san: sanDelta } : {}) },
      },
      { type: 'COMBAT_HIT', actor: 'monster', damage: counterDmg, remainingHp: nextHp }
    );
    if (sanDelta !== 0) {
      events.push({
        type: 'VITALS_CHANGED',
        delta: { san: sanDelta },
        reason: 'improvised_backfire',
      });
    }
    if (dead) {
      events.push(
        { type: 'COMBAT_ENDED', outcome: 'defeat' },
        { type: 'PLAYER_DIED', cause: `combat:${monsterId}`, day: cur.time.day }
      );
    }

    return {
      ok: true,
      nextState: {
        ...cur,
        rngState: rng.getState(),
        dead,
        deathCause: dead ? `combat:${monsterId}` : cur.deathCause,
        battle: dead ? { ...cur.battle, active: false } : cur.battle,
        player: {
          ...cur.player,
          vitals: { ...cur.player.vitals, hp: nextHp, san: nextSan },
        },
      },
      events,
    };
  }

  // 5B. World Event settlement
  const eventId = payload.eventId!.trim();
  const evDef = catalog.getEvent(eventId)!;
  const repeatable = Boolean(evDef.forever || evDef.interactionType === 'quest_repeatable');

  if (succeeded) {
    const shouldResolve = payload.eventIntent?.resolveEvent !== false;
    let postState = cur;
    let unlockedPlaces: string[] = [];
    let combinedGifts: Record<string, number> = {};

    if (shouldResolve) {
      combinedGifts = {
        ...(evDef.reward ?? {}),
        ...(evDef.get ?? evDef.giftItems ?? {}),
      };
      for (const [itemId, chance] of Object.entries(evDef.chanceGet ?? {})) {
        if (rng.next() < chance) {
          combinedGifts[itemId] = (combinedGifts[itemId] ?? 0) + 1;
        }
      }
      if (Object.keys(combinedGifts).length > 0) {
        const looted = addItemsToBagWithOverflow(postState, combinedGifts, catalog);
        postState = looted.nextState;
        events.push(...looted.events);
      }

      const nextEventsMap = repeatable
        ? postState.events
        : { ...postState.events, [eventId]: { experienced: true } };
      postState = {
        ...postState,
        events: nextEventsMap,
      };

      for (const pid of catalog.listPlaceIds()) {
        const pdef = catalog.getPlace(pid);
        if (pdef?.requireEvent === eventId) {
          unlockedPlaces.push(pdef.name);
        }
      }
      if (unlockedPlaces.length === 0 && evDef.place) {
        unlockedPlaces.push(evDef.place);
      }
    }

    // Optional clamped minor vitals recovery (0..20 per stat, never spawning uncataloged items)
    const rawBonus = payload.eventIntent?.bonusVitals ?? {};
    const appliedVitalsDelta: Partial<Record<'hp' | 'full' | 'moist' | 'ps' | 'san', number>> = {};
    let nextVitals: PlayerVitals = postState.player.vitals;
    for (const k of ['hp', 'full', 'moist', 'ps', 'san'] as const) {
      const val = rawBonus[k];
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        const clampedAdd = Math.min(20, Math.round(val));
        const maxV = getMaxState(postState, k, catalog);
        const updated = clampVital(nextVitals[k] + clampedAdd, maxV);
        const diff = Math.round((updated - nextVitals[k]) * 100) / 100;
        if (diff > 0) {
          nextVitals = { ...nextVitals, [k]: updated };
          appliedVitalsDelta[k] = diff;
        }
      }
    }
    if (Object.keys(appliedVitalsDelta).length > 0) {
      postState = {
        ...postState,
        player: { ...postState.player, vitals: nextVitals },
      };
      events.push({
        type: 'VITALS_CHANGED',
        delta: appliedVitalsDelta,
        reason: 'improvised_boon',
      });
    }

    postState = {
      ...postState,
      rngState: rng.getState(),
    };

    if (shouldResolve) {
      events.push({
        type: 'EVENT_RESOLVED',
        eventId,
        name: evDef.name,
        dialog: [narrative, ...(evDef.d_2 ?? [])],
        ...(unlockedPlaces.length > 0 ? { unlockedPlaces } : {}),
        ...(Object.keys(combinedGifts).length > 0 ? { giftItems: combinedGifts } : {}),
        ...(repeatable ? { repeatable: true } : {}),
        ...(evDef.mst ? { triggerMonsterId: evDef.mst } : {}),
      });
    }

    events.push({
      type: 'IMPROVISED_TACTIC_RESOLVED',
      targetKind: 'event',
      targetName: evDef.name,
      tactic: cleanTactic,
      plausibility,
      modifiers,
      successChancePct: clampedChancePct,
      roll,
      succeeded: true,
      narrative,
      wageredItems: normalizedWagers,
      eventId,
      eventResolved: shouldResolve,
      ...(unlockedPlaces.length > 0 ? { unlockedPlaces } : {}),
      ...(Object.keys(combinedGifts).length > 0 ? { rewardedItems: combinedGifts } : {}),
      ...(Object.keys(appliedVitalsDelta).length > 0 ? { vitalsDelta: appliedVitalsDelta } : {}),
    });

    return { ok: true, nextState: postState, events };
  }

  // Event Failure: wagered items lost + clamped non-lethal minor vitals cost
  const rawPen = payload.eventIntent?.failPenaltyVitals ?? {};
  const hpCost = Math.max(2, Math.min(15, Math.round(Math.abs(Number(rawPen.hp ?? 5)))));
  const sanCost = Math.max(
    3,
    Math.min(15, Math.round(Math.abs(Number(rawPen.san ?? (plausibility === 'absurd' ? 10 : 5)))))
  );
  const psCost = Math.max(4, Math.min(18, Math.round(Math.abs(Number(rawPen.ps ?? 7)))));

  const curV = cur.player.vitals;
  const nextHp = Math.max(1, clampVital(curV.hp - hpCost, getMaxState(cur, 'hp', catalog)));
  const nextSan = Math.max(1, clampVital(curV.san - sanCost, getMaxState(cur, 'san', catalog)));
  const nextPs = Math.max(0, clampVital(curV.ps - psCost, getMaxState(cur, 'ps', catalog)));
  const failDelta: Partial<PlayerVitals> = {
    ...(nextHp !== curV.hp ? { hp: Math.round((nextHp - curV.hp) * 100) / 100 } : {}),
    ...(nextSan !== curV.san ? { san: Math.round((nextSan - curV.san) * 100) / 100 } : {}),
    ...(nextPs !== curV.ps ? { ps: Math.round((nextPs - curV.ps) * 100) / 100 } : {}),
  };

  if (Object.keys(failDelta).length > 0) {
    events.push({
      type: 'VITALS_CHANGED',
      delta: failDelta,
      reason: 'improvised_backfire',
    });
  }

  events.push({
    type: 'IMPROVISED_TACTIC_RESOLVED',
    targetKind: 'event',
    targetName: evDef.name,
    tactic: cleanTactic,
    plausibility,
    modifiers,
    successChancePct: clampedChancePct,
    roll,
    succeeded: false,
    narrative,
    wageredItems: normalizedWagers,
    eventId,
    eventResolved: false,
    ...(Object.keys(failDelta).length > 0 ? { vitalsDelta: failDelta } : {}),
  });

  return {
    ok: true,
    nextState: {
      ...cur,
      rngState: rng.getState(),
      player: {
        ...cur.player,
        vitals: { ...curV, hp: nextHp, san: nextSan, ps: nextPs },
      },
    },
    events,
  };
}
