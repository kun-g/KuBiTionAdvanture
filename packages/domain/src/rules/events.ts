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
  if (state.events[eventId]?.experienced) {
    return { ok: false, errorCode: 'EVENT_ALREADY_RESOLVED', nextState: state, events: [] };
  }
  if (def.event && !state.events[def.event]?.experienced) {
    return { ok: false, errorCode: 'EVENT_PREREQUISITE_LOCKED', nextState: state, events: [] };
  }

  const consumed = consumeRequiredItems(state, def.want ?? {});
  if (!consumed.ok) {
    return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state, events: [] };
  }

  const added = addItemsToBox(consumed.nextState, 'bag', def.reward ?? {});
  const nextState: WorldState = {
    ...added.nextState,
    events: {
      ...added.nextState.events,
      [eventId]: { experienced: true },
    },
  };

  return {
    ok: true,
    nextState,
    events: [
      ...consumed.events,
      ...added.events,
      { type: 'EVENT_RESOLVED', eventId, name: def.name, dialog: def.d_2 ?? [] },
    ],
  };
}
