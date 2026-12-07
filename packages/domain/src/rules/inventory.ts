import type { DomainCatalogView, DomainEvent, EquipSlot, WorldState } from '../state/world-state.js';
import { clampVital } from './time.js';

export function getTotalItemCount(state: WorldState, itemId: string): number {
  let total = 0;
  for (const box of Object.values(state.containers)) {
    total += box.items[itemId] ?? 0;
  }
  return total;
}

export function hasRequiredItems(state: WorldState, require: Readonly<Record<string, number>>): boolean {
  for (const [id, need] of Object.entries(require)) {
    if (getTotalItemCount(state, id) < need) return false;
  }
  return true;
}

export function addItemsToBox(
  state: WorldState,
  boxId: string,
  items: Readonly<Record<string, number>>
): { readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const box = state.containers[boxId];
  if (!box) return { nextState: state, events: [] };
  const nextItems = { ...box.items };
  const events: DomainEvent[] = [];
  for (const [itemId, count] of Object.entries(items)) {
    if (count <= 0) continue;
    nextItems[itemId] = (nextItems[itemId] ?? 0) + count;
    events.push({ type: 'ITEM_GAINED', boxId, itemId, count });
  }
  return {
    nextState: {
      ...state,
      containers: {
        ...state.containers,
        [boxId]: { ...box, items: nextItems },
      },
    },
    events,
  };
}

export function consumeRequiredItems(
  state: WorldState,
  require: Readonly<Record<string, number>>
): { readonly ok: boolean; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (!hasRequiredItems(state, require)) {
    return { ok: false, nextState: state, events: [] };
  }
  const containers: Record<string, { items: Record<string, number>; capacity: number; isDone?: boolean }> = {};
  for (const [k, v] of Object.entries(state.containers)) {
    containers[k] = { ...v, items: { ...v.items } };
  }
  const events: DomainEvent[] = [];

  for (const [itemId, need] of Object.entries(require)) {
    let remaining = need;
    for (const [boxId, box] of Object.entries(containers)) {
      if (remaining <= 0) break;
      const avail = box.items[itemId] ?? 0;
      if (avail <= 0) continue;
      const take = Math.min(avail, remaining);
      const left = avail - take;
      if (left <= 0) delete box.items[itemId];
      else box.items[itemId] = left;
      remaining -= take;
      events.push({ type: 'ITEM_CONSUMED', boxId, itemId, count: take });
    }
  }

  return {
    ok: true,
    nextState: { ...state, containers },
    events,
  };
}

export function useConsumableItem(
  state: WorldState,
  itemId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  const def = catalog.getItem(itemId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_ITEM', nextState: state, events: [] };
  const consumed = consumeRequiredItems(state, { [itemId]: 1 });
  if (!consumed.ok) return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state, events: [] };

  const max = catalog.balance.MAX_STATE;
  const eff = def.effect ?? {};
  const fullGain = eff.full ?? (def.type === 'cooked' || def.type === 'food' ? 25 : 0);
  const moistGain = eff.moist ?? 0;
  const hpGain = eff.hp ?? 0;
  const psGain = eff.ps ?? 0;
  const sanGain = eff.san ?? 0;

  const prev = consumed.nextState.player.vitals;
  const nextVitals = {
    ...prev,
    hp: clampVital(prev.hp + hpGain, max),
    full: clampVital(prev.full + fullGain, max),
    moist: clampVital(prev.moist + moistGain, max),
    ps: clampVital(prev.ps + psGain, max),
    san: clampVital(prev.san + sanGain, max),
  };

  return {
    ok: true,
    nextState: {
      ...consumed.nextState,
      player: { ...consumed.nextState.player, vitals: nextVitals },
    },
    events: [
      ...consumed.events,
      {
        type: 'VITALS_CHANGED',
        delta: {
          hp: nextVitals.hp - prev.hp,
          full: nextVitals.full - prev.full,
          moist: nextVitals.moist - prev.moist,
          ps: nextVitals.ps - prev.ps,
          san: nextVitals.san - prev.san,
        },
        reason: `use:${itemId}`,
      },
    ],
  };
}

export function equipItem(
  state: WorldState,
  itemId: string,
  catalog: DomainCatalogView
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState } {
  if (getTotalItemCount(state, itemId) < 1) {
    return { ok: false, errorCode: 'INSUFFICIENT_ITEMS', nextState: state };
  }
  const def = catalog.getItem(itemId);
  if (!def) return { ok: false, errorCode: 'UNKNOWN_ITEM', nextState: state };
  const slot: EquipSlot =
    def.equipType === 'head' || def.equipType === 'body' || def.equipType === 'foot' ? def.equipType : 'hand';
  const nextDurable = { ...state.player.durable };
  if (nextDurable[itemId] === undefined) {
    nextDurable[itemId] = def.durable ?? 30;
  }
  return {
    ok: true,
    nextState: {
      ...state,
      player: {
        ...state.player,
        equip: { ...state.player.equip, [slot]: itemId },
        durable: nextDurable,
      },
    },
  };
}

export function unequipSlot(state: WorldState, slot: EquipSlot): WorldState {
  return {
    ...state,
    player: {
      ...state.player,
      equip: { ...state.player.equip, [slot]: null },
    },
  };
}
