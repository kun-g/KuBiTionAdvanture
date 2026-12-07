export interface RandomPort {
  next(): number;
  int(minInclusive: number, maxInclusive: number): number;
  getState(): number;
}

/**
 * Deterministic Mulberry32 PRNG whose internal uint32 state serializes cleanly into WorldState.
 */
export function createSeededRng(initialState: number): RandomPort {
  let state = (initialState >>> 0) || 0x9e3779b9;
  return {
    next(): number {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    int(minInclusive: number, maxInclusive: number): number {
      const span = Math.max(1, maxInclusive - minInclusive + 1);
      return minInclusive + Math.floor(this.next() * span);
    },
    getState(): number {
      return state >>> 0;
    },
  };
}
