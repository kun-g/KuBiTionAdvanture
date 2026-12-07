import type { RandomPort } from '../prng.js';
import type { DomainCatalogView, DomainEvent, WorldState } from '../state/world-state.js';
import { startCombat } from './combat.js';
import { addItemsToBox } from './inventory.js';
import { advanceTime } from './time.js';

function pickWeighted(weights: Readonly<Record<string, number>>, rng: RandomPort): string | null {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  if (entries.length === 0) return null;
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let roll = rng.next() * total;
  for (const [key, w] of entries) {
    roll -= w;
    if (roll <= 0) return key;
  }
  return entries[entries.length - 1]![0];
}

export function stepDungeon(
  state: WorldState,
  action: 'enter' | 'next_room' | 'next_stair' | 'leave' | 'boss',
  catalog: DomainCatalogView,
  rng: RandomPort
): { readonly ok: boolean; readonly errorCode?: string; readonly nextState: WorldState; readonly events: DomainEvent[] } {
  if (action === 'enter') {
    const from = state.scene.current;
    const nextState: WorldState = {
      ...state,
      scene: { current: 'dungeon', placeId: 'dungeon', activeEventId: null },
      dungeon: {
        ...state.dungeon,
        stairCount: Math.max(1, state.dungeon.stairCount),
        roomCount: 1,
      },
    };
    return {
      ok: true,
      nextState,
      events: [
        { type: 'SCENE_CHANGED', from, to: 'dungeon', placeId: 'dungeon' },
        { type: 'DUNGEON_STEPPED', action: 'enter', stair: nextState.dungeon.stairCount, room: 1 },
      ],
    };
  }

  if (state.scene.current !== 'dungeon') {
    return { ok: false, errorCode: 'NOT_IN_DUNGEON', nextState: state, events: [] };
  }

  if (action === 'leave') {
    const timed = advanceTime(
      {
        ...state,
        scene: { current: 'home', placeId: null, activeEventId: null },
      },
      1,
      catalog
    );
    return {
      ok: true,
      nextState: timed.nextState,
      events: [
        { type: 'DUNGEON_STEPPED', action: 'leave', stair: state.dungeon.stairCount, room: state.dungeon.roomCount },
        { type: 'SCENE_CHANGED', from: 'dungeon', to: 'home', placeId: null },
        ...timed.events,
      ],
    };
  }

  if (action === 'boss') {
    const bossId = catalog.initialLoadout.bossMonsterId;
    if (!bossId || !catalog.getMonster(bossId)) {
      return { ok: false, errorCode: 'UNKNOWN_BOSS', nextState: state, events: [] };
    }
    const combat = startCombat(state, bossId, catalog, rng, null, true);
    if (!combat.ok) return combat;
    return {
      ok: true,
      nextState: combat.nextState,
      events: [
        { type: 'DUNGEON_STEPPED', action: 'boss', stair: state.dungeon.stairCount, room: state.dungeon.roomCount },
        ...combat.events,
      ],
    };
  }

  const maxFloor = catalog.listDungeonFloors().length || 16;

  if (action === 'next_stair') {
    if (state.dungeon.stairCount >= maxFloor) {
      return { ok: false, errorCode: 'DUNGEON_MAX_FLOOR', nextState: state, events: [] };
    }
    const nextStair = state.dungeon.stairCount + 1;
    const nextDeepest = Math.max(state.dungeon.deepest, nextStair);
    const timed = advanceTime(
      {
        ...state,
        dungeon: { stairCount: nextStair, roomCount: 1, deepest: nextDeepest },
      },
      1,
      catalog
    );
    return {
      ok: true,
      nextState: timed.nextState,
      events: [
        { type: 'DUNGEON_STEPPED', action: 'next_stair', stair: nextStair, room: 1 },
        ...timed.events,
      ],
    };
  }

  // next_room: advance room, roll floor monster or reward
  const floorKey = String(state.dungeon.stairCount);
  const floorDef = catalog.getDungeonFloor(floorKey);
  if (!floorDef) {
    return { ok: false, errorCode: 'UNKNOWN_DUNGEON_FLOOR', nextState: state, events: [] };
  }

  const nextRoom = state.dungeon.roomCount + 1;
  const cur: WorldState = {
    ...state,
    rngState: rng.getState(),
    dungeon: { ...state.dungeon, roomCount: nextRoom },
  };
  const events: DomainEvent[] = [
    { type: 'DUNGEON_STEPPED', action: 'next_room', stair: cur.dungeon.stairCount, room: nextRoom },
  ];

  if (rng.next() < 0.55) {
    const mstId = pickWeighted(floorDef.mst, rng);
    if (mstId) {
      const combat = startCombat(cur, mstId, catalog, rng);
      if (combat.ok) {
        return {
          ok: true,
          nextState: combat.nextState,
          events: [...events, ...combat.events],
        };
      }
    }
  }

  const loot: Record<string, number> = {};
  for (const r of floorDef.reward) {
    if (rng.next() < Math.max(0.15, r.chance)) {
      for (const [itemId, cnt] of Object.entries(r.things)) {
        loot[itemId] = (loot[itemId] ?? 0) + cnt;
      }
      break;
    }
  }
  if (Object.keys(loot).length === 0 && floorDef.reward.length > 0) {
    const fallback = floorDef.reward[floorDef.reward.length - 1]!;
    for (const [itemId, cnt] of Object.entries(fallback.things)) {
      loot[itemId] = (loot[itemId] ?? 0) + cnt;
    }
  }

  const added = addItemsToBox({ ...cur, rngState: rng.getState() }, 'bag', loot);
  const timed = advanceTime(added.nextState, 0.5, catalog);
  return {
    ok: true,
    nextState: timed.nextState,
    events: [
      ...events,
      ...added.events,
      { type: 'DUNGEON_LOOT_FOUND', stair: cur.dungeon.stairCount, loot },
      ...timed.events,
    ],
  };
}
