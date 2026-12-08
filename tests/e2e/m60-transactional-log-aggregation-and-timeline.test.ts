import { describe, expect, it } from 'vitest';
import {
  aggregateCommandLogs,
  createGameEngine,
  formatClockHHMM,
  formatEventsForAgentLogs,
  prependAggregatedLogs,
  type AggregatedLogEntry,
  type DomainEvent,
  type GameCommand,
} from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';

describe('M60: Transactional Log Aggregation, Alert Stratification, Consecutive Folding & Timeline', () => {
  it('1. merges cross-container (bag + bigBox) deductions into 1 cooking narrative line with zero 时间流逝 spam & supports zero-event commands', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 6001 });
    const base = engine.getState();

    engine.loadState({
      ...base,
      buildings: { ...base.buildings, cooker: { owned: true, level: 1 }, bigBox: { owned: true, level: 1 } },
      containers: {
        ...base.containers,
        bag: { capacity: 14, items: { water: 1, axe: 1 } },
        bigBox: { capacity: 40, items: { water: 2, wheat: 3 } },
      },
    });

    const receivedLogs: AggregatedLogEntry[][] = [];
    let capturedCommand: GameCommand | undefined;
    let twoArgCompatCalls = 0;

    engine.subscribe((_vm, _events) => {
      twoArgCompatCalls += 1;
    });
    engine.subscribe((vm, events, cmd) => {
      capturedCommand = cmd;
      receivedLogs.push(aggregateCommandLogs(cmd, events, vm));
    });

    const res = engine.dispatch({ type: 'COOK_RECIPE', outputItemId: 'bread', count: 3 });
    expect(res.ok).toBe(true);
    expect(twoArgCompatCalls).toBe(1);
    expect(capturedCommand).toEqual({ type: 'COOK_RECIPE', outputItemId: 'bread', count: 3 });

    // Underlying domain emitted split bag + bigBox ITEM_CONSUMED events + TIME_ADVANCED
    const rawWaterConsumed = res.events.filter(
      (e): e is Extract<DomainEvent, { type: 'ITEM_CONSUMED' }> => e.type === 'ITEM_CONSUMED' && e.itemId === 'water'
    );
    expect(rawWaterConsumed.length).toBe(2);

    const cookBatch = receivedLogs[0]!;
    expect(cookBatch.length).toBe(1);
    const cookEntry = cookBatch[0]!;
    expect(cookEntry.category).toBe('production');
    expect(cookEntry.text).toContain('烹饪：获得 面包 ×3');
    expect(cookEntry.text).toContain('小麦 ×3');
    expect(cookEntry.text).toContain('水 ×3');
    expect(cookEntry.text).not.toContain('水 ×1');
    expect(cookEntry.text).not.toContain('水 ×2');
    expect(cookEntry.text).not.toContain('时间流逝');
    expect(cookEntry.text).toMatch(/· \d+(\.\d+)?h）$/);

    // Zero-event commands (EQUIP_ITEM, UNEQUIP_SLOT, SORT_CONTAINER) also emit clean transactional logs
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: 'axe' }).ok).toBe(true);
    expect(receivedLogs[1]?.[0]?.text).toContain('装备物品');
    expect(engine.dispatch({ type: 'SORT_CONTAINER', boxId: 'bag' }).ok).toBe(true);
    expect(receivedLogs[2]?.[0]?.text).toBe('整理背包物资');
  });

  it('2. USE_ITEM produces exactly 1 recovery narrative line without duplicate 消耗物资 fragment', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 6002 });
    const base = engine.getState();

    engine.loadState({
      ...base,
      player: {
        ...base.player,
        vitals: { ...base.player.vitals, hp: 50, full: 40, moist: 40 },
      },
      containers: {
        ...base.containers,
        bag: { capacity: 14, items: { bread: 2 } },
      },
    });

    let batch: AggregatedLogEntry[] = [];
    engine.subscribe((vm, events, cmd) => {
      batch = aggregateCommandLogs(cmd, events, vm);
    });

    const res = engine.dispatch({ type: 'USE_ITEM', itemId: 'bread' });
    expect(res.ok).toBe(true);
    expect(batch.length).toBe(1);
    expect(batch[0]!.text).toMatch(/^使用 面包 ×1（.+）$/);
    expect(batch[0]!.text).toContain('满腹 +');
    expect(batch[0]!.text).not.toContain('消耗物资');
  });

  it('3. TRAVEL_TO and RETURN_HOME generate dedicated exploration movement logs with elapsed hours and HH:mm timestamps', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 6003 });
    const firstUnlockedPlace = engine.getViewModel().places.find((p) => p.unlocked)!;
    expect(firstUnlockedPlace).toBeDefined();

    let logs: AggregatedLogEntry[] = [];
    engine.subscribe((vm, events, cmd) => {
      const batch = aggregateCommandLogs(cmd, events, vm);
      logs = prependAggregatedLogs(logs, batch, 200);
    });

    expect(engine.dispatch({ type: 'TRAVEL_TO', placeId: firstUnlockedPlace.placeId }).ok).toBe(true);
    const travelEntry = logs.find((e) => e.category === 'explore');
    expect(travelEntry).toBeDefined();
    expect(travelEntry!.text).toContain(`前往「${firstUnlockedPlace.name}」`);
    expect(travelEntry!.text).toContain('耗时');
    expect(travelEntry!.time.clockLabel).toMatch(/^\d{2}:\d{2}$/);

    expect(engine.dispatch({ type: 'RETURN_HOME' }).ok).toBe(true);
    const returnEntry = logs.find((e) => e.text.startsWith('返回营地'));
    expect(returnEntry).toBeDefined();
    expect(returnEntry!.category).toBe('explore');
    expect(returnEntry!.text).toContain('耗时');
  });

  it('4. folds consecutive same-day gathering, eating/drinking, and cooking actions (incrementing repeatCount & summing quantities/hours) while splitting across days', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 6004 });
    const base = engine.getState();

    // Part A: Consecutive drinking/eating + consecutive cooking on Day 1, hour 8:00
    engine.loadState({
      ...base,
      time: { ...base.time, day: 1, hour: 8 },
      buildings: { ...base.buildings, cooker: { owned: true, level: 1 } },
      player: {
        ...base.player,
        vitals: { ...base.player.vitals, moist: 10, full: 10 },
      },
      containers: {
        ...base.containers,
        bag: { capacity: 14, items: { water: 12, wheat: 10 } },
      },
    });

    let logs: AggregatedLogEntry[] = [];
    engine.subscribe((vm, events, cmd) => {
      // Strip random weather changes if any so we isolate pure consecutive folding here
      const pureActionEvents = events.filter((e) => e.type !== 'WEATHER_CHANGED');
      const batch = aggregateCommandLogs(cmd, pureActionEvents, vm);
      logs = prependAggregatedLogs(logs, batch, 200);
    });

    // Drink water 3 times consecutively on Day 1
    expect(engine.dispatch({ type: 'USE_ITEM', itemId: 'water' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'USE_ITEM', itemId: 'water' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'USE_ITEM', itemId: 'water' }).ok).toBe(true);

    expect(logs.length).toBe(1);
    expect(logs[0]!.repeatCount).toBe(3);
    expect(logs[0]!.text).toContain('使用 水 ×3');
    expect(logs[0]!.text).toContain('水分 +');

    // Cook bread ×2 twice consecutively on Day 1
    expect(engine.dispatch({ type: 'COOK_RECIPE', outputItemId: 'bread', count: 2 }).ok).toBe(true);
    expect(engine.dispatch({ type: 'COOK_RECIPE', outputItemId: 'bread', count: 2 }).ok).toBe(true);

    expect(logs.length).toBe(2);
    expect(logs[0]!.repeatCount).toBe(2);
    expect(logs[0]!.text).toContain('烹饪：获得 面包 ×4');
    expect(logs[0]!.text).toContain('小麦 ×4');
    expect(logs[0]!.text).toContain('水 ×4');

    // Advance to Day 2 and cook bread ×2 again -> must NOT fold across day boundary!
    const afterDay1 = engine.getState();
    engine.loadState({
      ...afterDay1,
      time: { ...afterDay1.time, day: 2, hour: 9 },
    });
    expect(engine.dispatch({ type: 'COOK_RECIPE', outputItemId: 'bread', count: 2 }).ok).toBe(true);
    expect(logs.length).toBe(3);
    expect(logs[0]!.time.day).toBe(2);
    expect(logs[0]!.repeatCount).toBe(1);
    expect(logs[0]!.text).toContain('烹饪：获得 面包 ×2');
    expect(logs[1]!.time.day).toBe(1);
    expect(logs[1]!.repeatCount).toBe(2);

    // Part B: Consecutive wilderness resource gathering folds cleanly
    const placeWithRes = engine
      .getViewModel()
      .places.find((p) => p.unlocked && (catalog.getPlace(p.placeId)?.resource ? Object.keys(catalog.getPlace(p.placeId)!.resource!).length > 0 : false))!;
    const curState = engine.getState();
    engine.loadState({
      ...curState,
      time: { ...curState.time, day: 3, hour: 7 },
      scene: { current: 'place', placeId: placeWithRes.placeId, activeEventId: null },
      player: {
        ...curState.player,
        vitals: { ...curState.player.vitals, ps: 100, hp: 100, full: 100, moist: 100 },
        equip: { ...curState.player.equip, weapon: 'axe' },
        durable: { ...curState.player.durable, axe: 30 },
      },
      containers: {
        ...curState.containers,
        bag: { capacity: 14, items: { axe: 1 } },
      },
    });
    const collectableRes = engine.getViewModel().placeResources.find((r) => r.canExecute)!;
    expect(collectableRes).toBeDefined();

    expect(engine.dispatch({ type: 'COLLECT_RESOURCE', placeId: placeWithRes.placeId, resourceId: collectableRes.resourceId }).ok).toBe(true);
    expect(engine.dispatch({ type: 'COLLECT_RESOURCE', placeId: placeWithRes.placeId, resourceId: collectableRes.resourceId }).ok).toBe(true);

    // Top entry is the folded Day-3 gathering log (assuming no combat ambush interrupted)
    const gatherLogs = logs.filter((l) => l.time.day === 3 && l.category === 'explore');
    expect(gatherLogs.length).toBe(1);
    expect(gatherLogs[0]!.repeatCount).toBe(2);
    expect(gatherLogs[0]!.text).toContain(`采集（${placeWithRes.name}）`);
  });

  it('5. extracts ROBBER_RAIDED (with stolen item summary), ITEM_BROKEN, and WEATHER_CHANGED into top-priority alert entries above triggering action, shares with Agent recentLogs, and enforces 200-entry cap', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 6005 });
    const vm = engine.getViewModel();

    const cmd: GameCommand = { type: 'COLLECT_RESOURCE', placeId: 'forest', resourceId: 'tree' };
    const compoundEvents: DomainEvent[] = [
      { type: 'ITEM_GAINED', boxId: 'bag', itemId: 'wood', count: 4 },
      // Broken axe also emits ITEM_CONSUMED in domain/inventory.ts; aggregator must not show axe as gathering fuel!
      { type: 'ITEM_CONSUMED', boxId: 'bag', itemId: 'axe', count: 1 },
      { type: 'ITEM_BROKEN', itemId: 'axe', name: '简陋斧头', slot: 'weapon', replacedWithSpare: false },
      { type: 'TIME_ADVANCED', hours: 1, day: 60, hour: 15.5, isNight: false },
      { type: 'WEATHER_CHANGED', from: 'clear', to: 'cold_snap', label: '寒潮暴雪', tempDelta: -6 },
      {
        type: 'ROBBER_RAIDED',
        day: 60,
        stolen: { bread: 3, gold: 5 },
        clueItemId: catalog.initialLoadout.robberClueItemId ?? 'traces',
        clueCount: 1,
        defenseLevel: 1,
      },
      // Robber raid clue also emits ITEM_GAINED in domain/time.ts; aggregator must not pollute gathering output!
      { type: 'ITEM_GAINED', boxId: 'bag', itemId: catalog.initialLoadout.robberClueItemId ?? 'traces', count: 1 },
    ];

    const winterVm = {
      ...vm,
      clock: { ...vm.clock, day: 60, hour: 15.5, season: 'winter' as const },
    };

    const batch = aggregateCommandLogs(cmd, compoundEvents, winterVm);
    expect(batch.length).toBe(4);
    expect(formatClockHHMM(15.5)).toBe('15:30');

    // Newest-first UI causal order: [ROBBER_RAIDED, WEATHER_CHANGED, ITEM_BROKEN, main COLLECT_RESOURCE action]
    expect(batch[0]!.category).toBe('alert');
    expect(batch[0]!.tone).toBe('danger');
    expect(batch[0]!.text).toContain('强盗夜袭营地');
    expect(batch[0]!.text).toContain('面包 ×3');
    expect(batch[0]!.text).toContain('金子 ×5');

    expect(batch[1]!.category).toBe('alert');
    expect(batch[1]!.text).toContain('寒潮暴雪');

    expect(batch[2]!.category).toBe('alert');
    expect(batch[2]!.tone).toBe('danger');
    expect(batch[2]!.text).toContain('简陋斧头');

    const actionEntry = batch[3]!;
    expect(actionEntry.category).toBe('explore');
    expect(actionEntry.text).toContain('获得 木头 ×4');
    expect(actionEntry.text).not.toContain('简陋斧头');
    const clueName = winterVm.nameLookup[catalog.initialLoadout.robberClueItemId ?? 'traces'] ?? 'traces';
    expect(batch[0]!.text).toContain(clueName);
    expect(actionEntry.text).not.toContain(clueName);

    // Intervening alerts sit on top of stack, so a subsequent identical gather does NOT fold across the alerts
    let stack = prependAggregatedLogs([], batch, 200);
    const nextGather = aggregateCommandLogs(
      cmd,
      [
        { type: 'ITEM_GAINED', boxId: 'bag', itemId: 'wood', count: 4 },
        { type: 'TIME_ADVANCED', hours: 1, day: 60, hour: 16.5, isNight: false },
      ],
      { ...winterVm, clock: { ...winterVm.clock, hour: 16.5 } }
    );
    stack = prependAggregatedLogs(stack, nextGather, 200);
    expect(stack.length).toBe(5);
    expect(stack[0]!.repeatCount).toBe(1);

    // Agent hotObservation.recentLogs receives chronological `[60日 15:30] ...` lines (action first, then alerts)
    const agentLines = formatEventsForAgentLogs(compoundEvents, winterVm.nameLookup, winterVm, cmd);
    expect(agentLines.length).toBe(4);
    expect(agentLines[0]).toMatch(/^\[60日 15:30\] 采集.*获得 木头 ×4/);
    expect(agentLines[3]).toContain('[60日 15:30]');
    expect(agentLines[3]).toContain('强盗夜袭营地');

    // Capacity cap of 200 entries
    let bigHistory: AggregatedLogEntry[] = [];
    for (let d = 1; d <= 240; d++) {
      const b = aggregateCommandLogs(
        { type: 'SORT_CONTAINER', boxId: 'bag' },
        [],
        { ...winterVm, clock: { ...winterVm.clock, day: d, hour: 12 } }
      );
      bigHistory = prependAggregatedLogs(bigHistory, b, 200);
    }
    expect(bigHistory.length).toBe(200);
    expect(bigHistory[0]!.time.day).toBe(240);
    expect(bigHistory[199]!.time.day).toBe(41);
  });
});
