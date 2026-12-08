import type { RandomPort } from '../prng.js';
import type { DomainCatalogView, DomainEvent, WorldState } from '../state/world-state.js';
import { addItemsToBagWithOverflow, consumeRequiredItems } from './inventory.js';

const DEDICATED_INTERACTION_TYPES = new Set(['tramp', 'boss', 'reincarnation', 'faction', 'thief', 'trainer']);

export function resolveWorldEvent(
  state: WorldState,
  eventId: string,
  catalog: DomainCatalogView,
  rng?: RandomPort
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const def = catalog.getEvent(eventId);
  if (!def) {
    return { ok: false, errorCode: 'UNKNOWN_EVENT', nextState: state, events: [] };
  }
  if (def.handlerType || (def.interactionType && DEDICATED_INTERACTION_TYPES.has(def.interactionType))) {
    return { ok: false, errorCode: 'USE_DEDICATED_HANDLER', nextState: state, events: [] };
  }
  const repeatable = Boolean(def.forever || def.interactionType === 'quest_repeatable');
  if (!repeatable && state.events[eventId]?.experienced) {
    return { ok: false, errorCode: 'EVENT_ALREADY_RESOLVED', nextState: state, events: [] };
  }
  if (def.event && !state.events[def.event]?.experienced) {
    return {
      ok: false,
      errorCode: 'EVENT_PREREQUISITE_LOCKED',
      nextState: state,
      events: def.d_1?.length ? [{ type: 'EVENT_BLOCKED_DIALOG', eventId, name: def.name, dialog: def.d_1 }] : [],
    };
  }

  const consumed = consumeRequiredItems(state, def.want ?? {});
  if (!consumed.ok) {
    return {
      ok: false,
      errorCode: 'INSUFFICIENT_ITEMS',
      nextState: state,
      events: def.d_1?.length ? [{ type: 'EVENT_BLOCKED_DIALOG', eventId, name: def.name, dialog: def.d_1 }] : [],
    };
  }

  const combinedGifts: Record<string, number> = {
    ...(def.reward ?? {}),
    ...(def.get ?? def.giftItems ?? {}),
  };
  for (const [k, chance] of Object.entries(def.chanceGet ?? {})) {
    const roll = rng ? rng.next() : 0.25;
    if (roll < chance) {
      combinedGifts[k] = (combinedGifts[k] ?? 0) + 1;
    }
  }

  let postGiftState = consumed.nextState;
  const giftEvents: DomainEvent[] = [];
  if (Object.keys(combinedGifts).length > 0) {
    const looted = addItemsToBagWithOverflow(postGiftState, combinedGifts, catalog);
    postGiftState = looted.nextState;
    giftEvents.push(...looted.events);
  }

  const nextEventsMap = repeatable
    ? postGiftState.events
    : { ...postGiftState.events, [eventId]: { experienced: true } };

  const nextState: WorldState = {
    ...postGiftState,
    ...(rng ? { rngState: rng.getState() } : {}),
    events: nextEventsMap,
  };

  const unlockedPlaces: string[] = [];
  for (const pid of catalog.listPlaceIds()) {
    const pdef = catalog.getPlace(pid);
    if (pdef?.requireEvent === eventId) {
      unlockedPlaces.push(pdef.name);
    }
  }
  if (unlockedPlaces.length === 0 && def.place) {
    unlockedPlaces.push(def.place);
  }

  return {
    ok: true,
    nextState,
    events: [
      ...consumed.events,
      ...giftEvents,
      {
        type: 'EVENT_RESOLVED',
        eventId,
        name: def.name,
        dialog: def.d_2 ?? [],
        ...(unlockedPlaces.length > 0 ? { unlockedPlaces } : {}),
        ...(Object.keys(combinedGifts).length > 0 ? { giftItems: combinedGifts } : {}),
        ...(repeatable ? { repeatable: true } : {}),
        ...(def.mst ? { triggerMonsterId: def.mst } : {}),
      },
    ],
  };
}
