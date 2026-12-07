import { WORLD_SCHEMA_VERSION, type WorldState } from '@kubition/domain';

export interface SaveSlotSummary {
  readonly slotId: string;
  readonly day: number;
  readonly generation: number;
  readonly updatedAt: number;
}

export interface SaveStoragePort {
  save(slotId: string, state: WorldState): Promise<void>;
  load(slotId: string): Promise<WorldState | null>;
  listSlots(): Promise<readonly SaveSlotSummary[]>;
  exportJson(state: WorldState): string;
  importJson(raw: string): WorldState;
}

export function serializeWorldState(state: WorldState): string {
  return JSON.stringify(state);
}

export function deserializeWorldState(raw: string): WorldState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('INVALID_SAVE_JSON: unable to parse JSON payload');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('INVALID_SAVE_FORMAT: root must be an object');
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== WORLD_SCHEMA_VERSION) {
    throw new Error(`UNSUPPORTED_SAVE_VERSION: expected ${WORLD_SCHEMA_VERSION}, got ${String(obj.schemaVersion)}`);
  }
  if (typeof obj.seed !== 'number' || typeof obj.rngState !== 'number' || !obj.time || !obj.player || !obj.containers) {
    throw new Error('CORRUPT_SAVE_STATE: missing required WorldState fields');
  }
  return parsed as WorldState;
}

export function createMemorySaveStorage(): SaveStoragePort {
  const slots = new Map<string, { state: WorldState; updatedAt: number }>();
  return {
    async save(slotId, state) {
      slots.set(slotId, { state: deserializeWorldState(serializeWorldState(state)), updatedAt: Date.now() });
    },
    async load(slotId) {
      return slots.get(slotId)?.state ?? null;
    },
    async listSlots() {
      return [...slots.entries()].map(([slotId, entry]) => ({
        slotId,
        day: entry.state.time.day,
        generation: entry.state.generation,
        updatedAt: entry.updatedAt,
      }));
    },
    exportJson: serializeWorldState,
    importJson: deserializeWorldState,
  };
}
