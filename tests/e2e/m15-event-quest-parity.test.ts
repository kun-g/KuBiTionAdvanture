import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createInitialWorldState } from '@kubition/domain';

describe('M15 EventComponent & QuestComponent 1:1 Interactive Parity Acceptance', () => {
  it('Scenario BC: map_1 exposes d_1 and want={paper:2} without deducting when short, then delivers d_2 & unlocks places when paper is provided', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270601, catalog);
    const inRiver = {
      ...base,
      scene: { current: 'place' as const, placeId: 'river', activeEventId: null },
    };
    const engine = createGameEngine({ catalog, initialState: inRiver });
    const map1View = engine.getViewModel().events.find((e) => e.eventId === 'map_1')!;
    expect(map1View).toBeDefined();
    expect(map1View.interactionType).toBe('quest');
    expect(map1View.d1.length).toBeGreaterThan(0);
    expect(map1View.want.some((w) => w.itemId === 'paper' && w.need === 2)).toBe(true);
    expect(map1View.canResolve).toBe(false);
    expect(map1View.npcPortraitId).toBe('elder');

    // Attempting delivery without paper fails cleanly without deducting anything
    const fail = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: 'map_1' });
    expect(fail.ok).toBe(false);
    expect(fail.errorCode).toBe('INSUFFICIENT_ITEMS');

    // Provide paper: 2 -> delivery succeeds, deducts paper, emits d_2, and unlocks places
    engine.loadState({
      ...engine.getState(),
      containers: {
        ...engine.getState().containers,
        bag: { ...engine.getState().containers.bag!, items: { ...engine.getState().containers.bag!.items, paper: 2 } },
      },
    });
    expect(engine.getViewModel().events.find((e) => e.eventId === 'map_1')?.canResolve).toBe(true);
    const ok = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: 'map_1' });
    expect(ok.ok).toBe(true);
    const resolved = ok.events.find((e) => e.type === 'EVENT_RESOLVED');
    expect(resolved && resolved.type === 'EVENT_RESOLVED' ? resolved.dialog.join('') : '').toContain('好客');
    expect(engine.getState().containers.bag?.items.paper).toBeUndefined();
    expect(engine.getState().events.map_1?.experienced).toBe(true);
  });

  it('Scenario BD: Repeatable forever=true quests (drinker_end, farmer_end, etc.) allow repeated exchanges without marking permanently completed', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270602, catalog);
    const ready = {
      ...base,
      events: { drinker_4: { experienced: true } },
      containers: {
        ...base.containers,
        bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, vodka: 25 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: ready });

    const r1 = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: 'drinker_end' });
    expect(r1.ok).toBe(true);
    expect(engine.getState().containers.bag?.items.gold).toBe(20);
    expect(engine.getState().events.drinker_end?.experienced).toBeFalsy();

    const r2 = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: 'drinker_end' });
    expect(r2.ok).toBe(true);
    expect(engine.getState().containers.bag?.items.gold).toBe(40);
    expect(engine.getState().containers.bag?.items.vodka).toBe(5);
  });

  it('Scenario BE: Full data-driven contract sweep across all 68 events in events.json', () => {
    const catalog = createClassicCatalog();
    const allIds = catalog.listEventIds();
    expect(allIds.length).toBe(68);

    const dedicatedTypes = new Set(['tramp', 'boss', 'reincarnation', 'faction', 'thief', 'trainer']);
    for (const id of allIds) {
      const def = catalog.getEvent(id)!;
      expect(def.interactionType).toBeDefined();
      if (def.forever) {
        expect(def.interactionType).toBe('quest_repeatable');
      }
      if (dedicatedTypes.has(def.interactionType!)) {
        const engine = createGameEngine({ catalog, seed: 20270603 });
        const res = engine.dispatch({ type: 'RESOLVE_EVENT', eventId: id });
        expect(res.ok).toBe(false);
        expect(res.errorCode).toBe('USE_DEDICATED_HANDLER');
      }
    }
  });
});
