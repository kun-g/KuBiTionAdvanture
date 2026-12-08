import type { AgentSkillRecord } from './skill-library.js';

export const STORAGE_KEY_AGENT_MEMORY = 'kubition_agent_memory_v1';

export interface KeyValueStoragePort {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PersistedAgentMemory {
  readonly version: 1;
  readonly seed: number;
  readonly generation: number;
  readonly notes: string;
  readonly skills: readonly AgentSkillRecord[];
  readonly updatedAt: number;
}

function resolveDefaultStorage(storage?: KeyValueStoragePort | null): KeyValueStoragePort | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // ignore SecurityError in restricted environments
  }
  return null;
}

function sanitizeSkillRecords(raw: unknown): AgentSkillRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: AgentSkillRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<AgentSkillRecord>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    const code = typeof rec.code === 'string' ? rec.code : '';
    if (!name || !code.trim()) continue;
    out.push({
      name,
      description: typeof rec.description === 'string' ? rec.description.trim() : '',
      code,
      version: Math.max(1, Math.floor(Number(rec.version) || 1)),
      successCount: Math.max(0, Math.floor(Number(rec.successCount) || 0)),
      failCount: Math.max(0, Math.floor(Number(rec.failCount) || 0)),
      updatedAt: typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : Date.now(),
    });
  }
  return out;
}

export function readPersistedAgentMemory(storage?: KeyValueStoragePort | null): PersistedAgentMemory | null {
  const target = resolveDefaultStorage(storage);
  if (!target) return null;
  try {
    const raw = target.getItem(STORAGE_KEY_AGENT_MEMORY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedAgentMemory>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.seed !== 'number' || !Number.isFinite(parsed.seed)) return null;
    const generation = typeof parsed.generation === 'number' && Number.isFinite(parsed.generation) ? parsed.generation : 0;
    const notes = typeof parsed.notes === 'string' ? parsed.notes : '';
    const skills = sanitizeSkillRecords(parsed.skills);
    return {
      version: 1,
      seed: parsed.seed,
      generation,
      notes,
      skills,
      updatedAt: typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

export function clearPersistedAgentMemory(storage?: KeyValueStoragePort | null): void {
  const target = resolveDefaultStorage(storage);
  if (!target) return;
  try {
    target.removeItem(STORAGE_KEY_AGENT_MEMORY);
  } catch {
    // ignore storage errors
  }
}

export function writePersistedAgentMemory(
  input: {
    readonly seed: number;
    readonly generation: number;
    readonly notes: string;
    readonly skills: readonly AgentSkillRecord[];
  },
  storage?: KeyValueStoragePort | null
): PersistedAgentMemory | null {
  const target = resolveDefaultStorage(storage);
  const cleanSkills = sanitizeSkillRecords(input.skills);
  const cleanNotes = input.notes ?? '';

  if (!cleanNotes && cleanSkills.length === 0) {
    clearPersistedAgentMemory(target);
    return null;
  }

  const payload: PersistedAgentMemory = {
    version: 1,
    seed: input.seed,
    generation: input.generation,
    notes: cleanNotes,
    skills: cleanSkills,
    updatedAt: Date.now(),
  };

  if (target) {
    try {
      target.setItem(STORAGE_KEY_AGENT_MEMORY, JSON.stringify(payload));
    } catch {
      // ignore quota errors
    }
  }
  return payload;
}

/**
 * Reconciles persisted Agent Scratchpad + Voyager Skill Library against the active save's `{ seed, generation }`.
 * Must ONLY be called AFTER async save restoration (IndexedDB autosave.restore) has completed so initial default seed
 * never wipes out the player's saved memory.
 *
 * - Exact `(seed, generation)` match -> returns persisted `{ matched: true, notes, skills }`.
 * - Mismatch -> automatically purges stale persisted data to prevent cross-save contamination and returns empty state.
 */
export function reconcileAgentMemoryWithWorld(
  world: { readonly seed: number; readonly generation: number },
  storage?: KeyValueStoragePort | null
): {
  readonly matched: boolean;
  readonly notes: string;
  readonly skills: readonly AgentSkillRecord[];
} {
  const persisted = readPersistedAgentMemory(storage);
  if (!persisted) {
    return { matched: false, notes: '', skills: [] };
  }
  if (persisted.seed === world.seed && persisted.generation === world.generation) {
    return {
      matched: true,
      notes: persisted.notes,
      skills: persisted.skills,
    };
  }
  clearPersistedAgentMemory(storage);
  return { matched: false, notes: '', skills: [] };
}
