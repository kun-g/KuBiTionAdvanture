import {
  deserializeWorldState,
  serializeWorldState,
  type SaveSlotSummary,
  type SaveStoragePort,
  type WorldState,
} from '@kubition/application';

const DB_NAME = 'kubition_remake_saves';
const STORE_NAME = 'slots';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'slotId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function createIndexedDbStorage(): SaveStoragePort {
  return {
    async save(slotId: string, state: WorldState): Promise<void> {
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({
          slotId,
          raw: serializeWorldState(state),
          day: state.time.day,
          generation: state.generation,
          updatedAt: Date.now(),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async load(slotId: string): Promise<WorldState | null> {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(slotId);
        req.onsuccess = () => {
          const rec = req.result as { raw?: string } | undefined;
          resolve(rec?.raw ? deserializeWorldState(rec.raw) : null);
        };
        req.onerror = () => reject(req.error);
      });
    },
    async listSlots(): Promise<readonly SaveSlotSummary[]> {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => {
          const rows = (req.result as Array<{ slotId: string; day: number; generation: number; updatedAt: number }>) ?? [];
          resolve(rows.map((r) => ({ slotId: r.slotId, day: r.day, generation: r.generation, updatedAt: r.updatedAt })));
        };
        req.onerror = () => reject(req.error);
      });
    },
    exportJson: serializeWorldState,
    importJson: deserializeWorldState,
  };
}
