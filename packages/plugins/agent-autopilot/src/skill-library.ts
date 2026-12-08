export interface AgentSkillRecord {
  readonly name: string;
  readonly description: string;
  readonly code: string;
  readonly version: number;
  readonly successCount: number;
  readonly failCount: number;
  readonly updatedAt: number;
}

export interface AgentSkillSummary {
  readonly name: string;
  readonly description: string;
  readonly version: number;
  readonly successCount: number;
  readonly failCount: number;
}

export interface SkillLibrary {
  saveSkill(input: { readonly name: string; readonly description: string; readonly code: string }): AgentSkillRecord;
  hydrateSkills(records: readonly AgentSkillRecord[]): readonly AgentSkillRecord[];
  getSkill(name: string): AgentSkillRecord | null;
  deleteSkill(name: string): boolean;
  recordOutcome(name: string, ok: boolean): AgentSkillRecord | null;
  listSummaries(): readonly AgentSkillSummary[];
  snapshot(): readonly AgentSkillRecord[];
  clear(): void;
}

function cloneSkillRecord(sk: AgentSkillRecord): AgentSkillRecord {
  const cleanName = String(sk.name ?? '').trim();
  return {
    name: cleanName,
    description: String(sk.description ?? '').trim(),
    code: String(sk.code ?? ''),
    version: Math.max(1, Math.floor(Number(sk.version) || 1)),
    successCount: Math.max(0, Math.floor(Number(sk.successCount) || 0)),
    failCount: Math.max(0, Math.floor(Number(sk.failCount) || 0)),
    updatedAt: Number.isFinite(sk.updatedAt) && sk.updatedAt > 0 ? sk.updatedAt : Date.now(),
  };
}

export function createSkillLibrary(initial?: readonly AgentSkillRecord[]): SkillLibrary {
  const store = new Map<string, AgentSkillRecord>();

  const snapshot = (): readonly AgentSkillRecord[] =>
    [...store.values()].map((s) => ({ ...s }));

  const hydrateSkills = (records: readonly AgentSkillRecord[]): readonly AgentSkillRecord[] => {
    store.clear();
    for (const sk of records) {
      if (!sk || typeof sk !== 'object') continue;
      const normalized = cloneSkillRecord(sk);
      if (!normalized.name || !normalized.code.trim()) continue;
      store.set(normalized.name, normalized);
    }
    return snapshot();
  };

  if (initial && initial.length > 0) {
    hydrateSkills(initial);
  }

  return {
    saveSkill({ name, description, code }) {
      const cleanName = name.trim();
      const prev = store.get(cleanName);
      const next: AgentSkillRecord = {
        name: cleanName,
        description: description.trim(),
        code,
        version: prev ? prev.version + 1 : 1,
        successCount: prev?.successCount ?? 0,
        failCount: prev?.failCount ?? 0,
        updatedAt: Date.now(),
      };
      store.set(cleanName, next);
      return next;
    },
    hydrateSkills,
    getSkill(name) {
      return store.get(name.trim()) ?? null;
    },
    deleteSkill(name) {
      return store.delete(name.trim());
    },
    recordOutcome(name, ok) {
      const cur = store.get(name.trim());
      if (!cur) return null;
      const updated: AgentSkillRecord = {
        ...cur,
        successCount: cur.successCount + (ok ? 1 : 0),
        failCount: cur.failCount + (ok ? 0 : 1),
      };
      store.set(cur.name, updated);
      return updated;
    },
    listSummaries() {
      return [...store.values()].map((s) => ({
        name: s.name,
        description: s.description,
        version: s.version,
        successCount: s.successCount,
        failCount: s.failCount,
      }));
    },
    snapshot,
    clear() {
      store.clear();
    },
  };
}
