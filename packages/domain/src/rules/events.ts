import type { DomainCatalogView, DomainEvent, WorldState } from '../state/world-state.js';
import { addItemsToBox, consumeRequiredItems } from './inventory.js';

export function resolveWorldEvent(
  state: WorldState,
  eventId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const def = catalog.getEvent(eventId);
  if (!def) {
    return { ok: false, errorCode: 'UNKNOWN_EVENT', nextState: state, events: [] };
  }
  if (def.handlerType) {
    return { ok: false, errorCode: 'USE_DEDICATED_HANDLER', nextState: state, events: [] };
  }
  if (state.events[eventId]?.experienced) {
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

  const combinedGifts: Record<string, number> = { ...(def.reward ?? {}) };
  for (const [k, v] of Object.entries(def.giftItems ?? {})) {
    combinedGifts[k] = (combinedGifts[k] ?? 0) + v;
  }

  let postGiftState = consumed.nextState;
  const giftEvents: DomainEvent[] = [];
  if (Object.keys(combinedGifts).length > 0) {
    if (consumed.nextState.scene.current === 'place') {
      const nextGroundLoot: Record<string, number> = { ...(consumed.nextState.groundLoot ?? {}) };
      for (const [k, v] of Object.entries(combinedGifts)) {
        if (v > 0) nextGroundLoot[k] = (nextGroundLoot[k] ?? 0) + v;
      }
      postGiftState = { ...consumed.nextState, groundLoot: nextGroundLoot };
      giftEvents.push({ type: 'GROUND_LOOT_ADDED', items: combinedGifts });
    } else {
      const added = addItemsToBox(consumed.nextState, 'bag', combinedGifts);
      postGiftState = added.nextState;
      giftEvents.push(...added.events);
    }
  }

  const nextState: WorldState = {
    ...postGiftState,
    events: {
      ...postGiftState.events,
      [eventId]: { experienced: true },
    },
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
      },
    ],
  };
}
