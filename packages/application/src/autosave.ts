import { WORLD_SCHEMA_VERSION, type DomainEvent } from '@kubition/domain';
import type { GameEngine } from './engine.js';
import type { SaveStoragePort } from './ports/save-storage.js';

export const AUTOSAVE_SLOT_ID = 'autosave';

export interface AutosaveController {
  restore(): Promise<{ readonly status: 'restored' | 'empty' | 'corrupted'; readonly error?: string }>;
  flushNow(): Promise<boolean>;
  destroy(): void;
}

export function createAutosaveController(options: {
  readonly engine: GameEngine;
  readonly storage: SaveStoragePort;
  readonly slotId?: string;
  readonly debounceMs?: number;
  readonly onSaved?: (timestamp: number) => void;
}): AutosaveController {
  const { engine, storage, onSaved } = options;
  const slotId = options.slotId ?? AUTOSAVE_SLOT_ID;
  const debounceMs = options.debounceMs ?? 300;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;
  let destroyed = false;

  async function saveNow(): Promise<boolean> {
    if (destroyed) return false;
    dirty = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    try {
      await storage.save(slotId, engine.getState());
      onSaved?.(Date.now());
      return true;
    } catch {
      return false;
    }
  }

  const unsub = engine.subscribe((_vm, events: readonly DomainEvent[]) => {
    if (destroyed || events.length === 0) return;
    // Ignore rejected actions that made no valid state transition
    const hasEffectiveChange = events.some((ev) => ev.type !== 'ACTION_REJECTED');
    if (!hasEffectiveChange) return;
    dirty = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      void saveNow();
    }, debounceMs);
  });

  return {
    async restore(): Promise<{ readonly status: 'restored' | 'empty' | 'corrupted'; readonly error?: string }> {
      try {
        const loaded = await storage.load(slotId);
        if (!loaded) return { status: 'empty' };
        if (
          typeof loaded !== 'object' ||
          loaded.schemaVersion !== WORLD_SCHEMA_VERSION ||
          !loaded.time ||
          !loaded.player ||
          !loaded.containers
        ) {
          return { status: 'corrupted', error: 'INVALID_AUTOSAVE_SCHEMA' };
        }
        engine.loadState(loaded);
        return { status: 'restored' };
      } catch (err) {
        return { status: 'corrupted', error: err instanceof Error ? err.message : 'CORRUPT_AUTOSAVE' };
      }
    },

    async flushNow(): Promise<boolean> {
      if (!dirty) return false;
      return saveNow();
    },

    destroy(): void {
      destroyed = true;
      unsub();
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
