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
  getSkill(name: string): AgentSkillRecord | null;
  deleteSkill(name: string): boolean;
  recordOutcome(name: string, ok: boolean): AgentSkillRecord | null;
  listSummaries(): readonly AgentSkillSummary[];
  snapshot(): readonly AgentSkillRecord[];
  clear(): void;
}

export function createSkillLibrary(initial?: readonly AgentSkillRecord[]): SkillLibrary {
  const store = new Map<string, AgentSkillRecord>();
  if (initial) {
    for (const sk of initial) {
      store.set(sk.name, { ...sk });
    }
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
    snapshot() {
      return [...store.values()].map((s) => ({ ...s }));
    },
    clear() {
      store.clear();
    },
  };
}
