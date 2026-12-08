import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createGameEngine, type PluginContext } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  CODEACT_GAME_SDK_CHEATSHEET,
  DEFAULT_SAFETY_GUARDRAILS,
  invokeAgentTool,
  type AgentLogEntry,
} from '@kubition/plugin-agent-autopilot';
import {
  AgentConsole,
  buildExpandedModalCopyText,
  filterAgentConsoleLogs,
  formatConnectionConfigSummary,
  formatGuardrailsSummary,
  shouldAutoCollapseConnectionConfig,
} from '../../apps/web/src/AgentConsole.js';

function makePluginCtx(engine: ReturnType<typeof createGameEngine>): PluginContext {
  return {
    getViewModel: () => engine.getViewModel(),
    getState: () => engine.getState(),
    loadState: (s) => engine.loadState(s),
    getCatalog: () => engine.getCatalog(),
    dispatch: (cmd) => engine.dispatch(cmd),
    subscribe: (listener) => engine.subscribe(listener),
  };
}

describe('M61: AgentConsole Collapse/Modal Inspector + 170-Step Trajectory Tool & Domain Fixes', () => {
  it('1. intercepts duplicate BUILD_OR_UPGRADE with BUILDING_ALREADY_BUILT and eliminates misleading lv:0 on non-upgradable ownedBuildings', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 6101 });
    const ctx = makePluginCtx(engine);
    const base = engine.getState();

    // Give plenty of wood so makeTable can be built once and still have leftover wood
    engine.loadState({
      ...base,
      buildings: {
        ...base.buildings,
        farm: { owned: true, level: 1 },
        well: { owned: true, level: 1 },
      },
      containers: {
        ...base.containers,
        bag: { capacity: 14, items: { wood: 40 } },
      },
    });

    const firstBuild = invokeAgentTool(ctx, 'camp_facility', { action: 'build', buildingId: 'makeTable' });
    expect(firstBuild.ok).toBe(true);
    const woodAfterFirst = engine.getState().containers.bag?.items.wood ?? 0;

    // Duplicate build on makeTable (even with plenty of wood!) must NOT deduct wood or increment fake level
    const dupMake = invokeAgentTool(ctx, 'camp_facility', { action: 'build', buildingId: 'makeTable' });
    expect(dupMake.ok).toBe(false);
    expect(dupMake.errorCode).toBe('BUILDING_ALREADY_BUILT');
    expect(dupMake.errorReason).toContain('该建筑已建成');
    expect(dupMake.errorReason).toContain('upgrade');
    expect(engine.getState().containers.bag?.items.wood).toBe(woodAfterFirst);
    expect(engine.getState().buildings.makeTable?.level).toBe(1);

    // Duplicate build on farm (with 0 farm materials in bag!) must return BUILDING_ALREADY_BUILT instead of INSUFFICIENT_MATERIALS
    const dupFarm = invokeAgentTool(ctx, 'camp_facility', { action: 'build', buildingId: 'farm' });
    expect(dupFarm.ok).toBe(false);
    expect(dupFarm.errorCode).toBe('BUILDING_ALREADY_BUILT');

    // Verify focus.ownedBuildings distinguishes 7 one-time buildings ({ built: true }, no lv) vs 5 upgradable facilities ({ lv, maxLv })
    const owned = dupFarm.hotObservation.focus.ownedBuildings as Array<Record<string, unknown>>;
    const makeObs = owned.find((b) => b.id === 'makeTable')!;
    const farmObs = owned.find((b) => b.id === 'farm')!;
    const wellObs = owned.find((b) => b.id === 'well')!;

    expect(makeObs).toMatchObject({ id: 'makeTable', built: true });
    expect('lv' in makeObs).toBe(false);
    expect(farmObs).toMatchObject({ id: 'farm', built: true });
    expect('lv' in farmObs).toBe(false);
    expect(wellObs).toMatchObject({ id: 'well', lv: 0 });
    expect(typeof wellObs.maxLv).toBe('number');
    expect((wellObs.maxLv as number) >= 1).toBe(true);
  });

  it('2. query({ scope: "facilities" }) returns upgrades/crops/traps/brewing/unbuiltBuildings, enriches UNKNOWN_UPGRADE/UNKNOWN_CROP errors, and slims tech_skills', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 6102 });
    const ctx = makePluginCtx(engine);

    expect(CODEACT_GAME_SDK_CHEATSHEET).toContain('list_facilities');

    const facRes = invokeAgentTool(ctx, 'query', { scope: 'facilities' });
    expect(facRes.ok).toBe(true);
    const data = facRes.data!;
    const unbuilt = data.unbuiltBuildings as Array<Record<string, unknown>>;
    const upgrades = data.upgrades as Array<Record<string, unknown>>;
    const farmCrops = data.farmCrops as Array<Record<string, unknown>>;
    const traps = data.traps as Array<Record<string, unknown>>;
    const brewing = data.brewing as Array<Record<string, unknown>>;

    expect(unbuilt.length).toBeGreaterThan(0);
    expect(upgrades.length).toBe(5);
    expect(upgrades.every((u) => 'chainId' in u && 'baseBuildingId' in u && 'nextUpgradeId' in u && 'scienceReq' in u)).toBe(true);
    const wheatEntry = farmCrops.find((c) => c.outputItemId === 'wheat')!;
    expect(wheatEntry).toBeDefined();
    expect(wheatEntry.cropId).toBe('wheatCrop');
    expect(Array.isArray(traps)).toBe(true);
    expect(brewing.length).toBeGreaterThan(0);

    // Self-explaining errorReason on UNKNOWN_UPGRADE and UNKNOWN_CROP
    const base = engine.getState();
    engine.loadState({
      ...base,
      buildings: {
        ...base.buildings,
        farm: { owned: true, level: 1 },
        well: { owned: true, level: 1 },
      },
    });
    const badUpg = invokeAgentTool(ctx, 'camp_facility', {
      action: 'upgrade',
      chainId: 'wellUpdate',
      upgradeId: 'nonexistent_tier',
    });
    expect(badUpg.ok).toBe(false);
    expect(badUpg.errorCode).toBe('UNKNOWN_UPGRADE');
    expect(badUpg.errorReason).toContain('wellUpdate');

    const badCrop = invokeAgentTool(ctx, 'camp_facility', {
      action: 'plant',
      cropId: 'dragon_fruit_invalid',
    });
    expect(badCrop.ok).toBe(false);
    expect(badCrop.errorCode).toBe('UNKNOWN_CROP');
    expect(badCrop.errorReason).toContain('wheatCrop');

    // Cold query slimming: completed sciences move into completedScienceIds[] without expanded requirements
    const firstTwoSci = catalog.listScienceIds().slice(0, 2);
    const cur = engine.getState();
    engine.loadState({
      ...cur,
      player: {
        ...cur.player,
        skills: {
          ...cur.player.skills,
          [firstTwoSci[0]!]: 1,
          [firstTwoSci[1]!]: 1,
        },
      },
    });
    const techRes = invokeAgentTool(ctx, 'query', { scope: 'tech_skills' });
    expect(techRes.ok).toBe(true);
    const completedIds = techRes.data!.completedScienceIds as string[];
    const pendingSci = techRes.data!.science as Array<{ id: string; require: string[] }>;
    expect(completedIds).toEqual(expect.arrayContaining(firstTwoSci));
    expect(pendingSci.some((s) => firstTwoSci.includes(s.id))).toBe(false);
    expect(pendingSci.length).toBeGreaterThan(0);
    expect(Array.isArray(pendingSci[0]!.require)).toBe(true);
  });

  it('3. defaults placeId to current wilderness place, supports count->times alias, and falls back itemId->resourceId on explore(collect)', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 6103 });
    const ctx = makePluginCtx(engine);

    const travelRes = invokeAgentTool(ctx, 'explore', { action: 'travel', placeId: 'forest' });
    expect(travelRes.ok).toBe(true);
    expect(engine.getViewModel().scene.placeId).toBe('forest');

    const fruitBefore = engine.getState().containers.bag?.items.fruit ?? 0;

    // Omit placeId AND use count: 2 instead of times: 2
    const collectRes = invokeAgentTool(ctx, 'explore', {
      action: 'collect',
      resourceId: 'fruitCluster',
      count: 2,
    });
    expect(collectRes.ok).toBe(true);
    const fruitAfterFirst = engine.getState().containers.bag?.items.fruit ?? 0;
    expect(fruitAfterFirst).toBeGreaterThan(fruitBefore);

    // If an encounter started during collection, clear battle so we can also test itemId -> resourceId fallback
    if (engine.getState().battle.active) {
      const s = engine.getState();
      engine.loadState({
        ...s,
        battle: { ...s.battle, active: false },
        scene: { current: 'place', placeId: 'forest', activeEventId: null },
      });
    }

    // Omit both placeId and resourceId, passing only itemId: 'fruit'
    const fallbackRes = invokeAgentTool(ctx, 'explore', {
      action: 'collect',
      itemId: 'fruit',
      count: 1,
    });
    expect(fallbackRes.ok).toBe(true);
    expect(engine.getState().containers.bag?.items.fruit ?? 0).toBeGreaterThan(fruitAfterFirst);
  });

  it('4. resolves output itemId in plant ("wheat" -> "wheatCrop"), resolves buildingId in upgrade ("well" -> next tier & rejects non-upgradable "farm"), and supports multi-count inventory(use)', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 6104 });
    const ctx = makePluginCtx(engine);
    const base = engine.getState();

    // Prepare camp with farm + well and abundant materials/techs so both plant & upgrade succeed
    const allItems: Record<string, number> = {};
    const wheatCropDef = catalog.getCrop!('wheatCrop')!;
    for (const [k, v] of Object.entries(wheatCropDef.require ?? {})) {
      allItems[k] = (allItems[k] ?? 0) + v * 3;
    }
    const wellChain = catalog.getBuildingUpgradeChain!('wellUpdate')!;
    const firstWellUpgId = Object.keys(wellChain)[0]!;
    const firstWellUpgDef = wellChain[firstWellUpgId]!;
    for (const [k, v] of Object.entries(firstWellUpgDef.require ?? {})) {
      allItems[k] = (allItems[k] ?? 0) + v * 2;
    }
    const unlockedSkills = { ...base.player.skills };
    if (firstWellUpgDef.science) {
      unlockedSkills[firstWellUpgDef.science] = 1;
    }

    engine.loadState({
      ...base,
      season: 'spring',
      buildings: {
        ...base.buildings,
        farm: { owned: true, level: 1 },
        well: { owned: true, level: 1 },
        bigBox: { owned: true, level: 1 },
      },
      player: {
        ...base.player,
        skills: unlockedSkills,
        vitals: { ...base.player.vitals, full: 20, hp: 50 },
      },
      containers: {
        ...base.containers,
        bag: { capacity: 14, items: { bread: 3 } },
        bigBox: { capacity: 60, items: allItems },
      },
    });

    // 4a. Plant using output item ID "wheat" instead of "wheatCrop"
    const plantRes = invokeAgentTool(ctx, 'camp_facility', { action: 'plant', cropId: 'wheat' });
    expect(plantRes.ok).toBe(true);
    expect(engine.getViewModel().facilities.farm.slots[0]?.cropId).toBe('wheatCrop');

    // 4b. Upgrade well passing only buildingId: 'well'
    const upgWell = invokeAgentTool(ctx, 'camp_facility', { action: 'upgrade', buildingId: 'well' });
    expect(upgWell.ok).toBe(true);
    const wellChainVm = engine.getViewModel().upgrades.find((u) => u.baseBuildingId === 'well')!;
    expect(wellChainVm.currentLevel).toBe(1);

    // 4c. Attempting to upgrade non-upgradable "farm" returns explicit guidance
    const upgFarm = invokeAgentTool(ctx, 'camp_facility', { action: 'upgrade', buildingId: 'farm' });
    expect(upgFarm.ok).toBe(false);
    expect(upgFarm.errorCode).toBe('BUILDING_HAS_NO_UPGRADE_CHAIN');
    expect(upgFarm.errorReason).toContain('没有升级链');
    expect(upgFarm.errorReason).toContain('plant');

    // 4d. Multi-count inventory(use) consumes 2 breads sequentially in 1 tool call
    const fullBefore = engine.getState().player.vitals.full;
    const useTwo = invokeAgentTool(ctx, 'inventory', { action: 'use', itemId: 'bread', count: 2 });
    expect(useTwo.ok).toBe(true);
    expect(useTwo.data).toMatchObject({ itemId: 'bread', requestedCount: 2, usedCount: 2 });
    expect(engine.getState().containers.bag?.items.bread).toBe(1);
    const breadFull = catalog.getItem('bread')?.effect?.full ?? 15;
    expect(engine.getState().player.vitals.full).toBe(fullBefore + breadFull * 2);

    // Requesting count: 4 when only 1 bread remains consumes 1 and stops gracefully
    const useRemaining = invokeAgentTool(ctx, 'inventory', { action: 'use', itemId: 'bread', count: 4 });
    expect(useRemaining.ok).toBe(true);
    expect(useRemaining.data).toMatchObject({
      itemId: 'bread',
      requestedCount: 4,
      usedCount: 1,
      stoppedReason: 'INSUFFICIENT_ITEMS',
    });
  });

  it('5. renders AgentConsole collapsible connection/guardrail summaries and widescreen live inspector modals with log level filters & copy helpers', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 6105 });

    // Pure summary & auto-collapse helpers
    expect(
      formatConnectionConfigSummary({
        model: 'group/deepseek-v4.1-flash',
        stepIntervalMs: 1800,
        scenarioId: '',
      })
    ).toBe('🔌 group/deepseek-v4.1-flash · 1800ms · 自由沙盒');
    expect(shouldAutoCollapseConnectionConfig({ baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' })).toBe(true);
    expect(shouldAutoCollapseConnectionConfig({ baseUrl: '', model: 'qwen2.5:7b' })).toBe(false);
    expect(formatGuardrailsSummary(DEFAULT_SAFETY_GUARDRAILS)).toBe('🛡️ 安全护栏：战斗 / 事件 / 死亡 / 低血<35%');

    const sampleLogs: AgentLogEntry[] = [
      { ts: 1000, level: 'thought', message: '先查询营地设施与作物配方' },
      { ts: 2000, level: 'action', message: 'query({"scope":"facilities"}) -> 成功 (query)' },
      { ts: 3000, level: 'action', message: 'camp_facility({"action":"build","buildingId":"farm"}) -> 失败：该建筑已建成' },
      { ts: 4000, level: 'guardrail', message: '触发安全暂停：LOW_HP_INTERRUPT' },
    ];
    expect(filterAgentConsoleLogs(sampleLogs, 'all').length).toBe(4);
    expect(filterAgentConsoleLogs(sampleLogs, 'thought').length).toBe(1);
    expect(filterAgentConsoleLogs(sampleLogs, 'action').length).toBe(2);
    // error_guardrail captures both guardrail/error entries AND failed action lines
    expect(filterAgentConsoleLogs(sampleLogs, 'error_guardrail').length).toBe(2);

    const copiedErrText = buildExpandedModalCopyText('logs', {
      notes: '',
      logs: sampleLogs,
      logFilter: 'error_guardrail',
      skills: [],
    });
    expect(copiedErrText).toContain('失败：该建筑已建成');
    expect(copiedErrText).toContain('LOW_HP_INTERRUPT');
    expect(copiedErrText).not.toContain('先查询营地设施');

    // SSR render verification: default guardrails collapsed + expand buttons + widescreen logs modal open
    const htmlLogsModal = renderToStaticMarkup(
      React.createElement(AgentConsole, {
        open: true,
        onClose: () => {},
        engine,
        onToast: () => {},
        initialMode: 'llm',
        initialExpandedModal: 'logs',
        initialNotes: '阶段1：收集小麦种子并种植 wheatCrop',
        initialLogs: sampleLogs,
      })
    );

    expect(htmlLogsModal).toContain('🔌 连接与考题配置');
    expect(htmlLogsModal).toContain('🛡️ 安全护栏：战斗 / 事件 / 死亡 / 低血&lt;35%');
    // Guardrail checkboxes are hidden when collapsed by default
    expect(htmlLogsModal).not.toContain('进入战斗暂停');
    expect(htmlLogsModal).toContain('⛶ 放大');
    expect(htmlLogsModal).toContain('实时思考与指令日志宽屏检视');
    expect(htmlLogsModal).toContain('全部 (4)');
    expect(htmlLogsModal).toContain('思考 (1)');
    expect(htmlLogsModal).toContain('动作 (2)');
    expect(htmlLogsModal).toContain('报错/护栏 (2)');
    expect(htmlLogsModal).toContain('自动滚底');
    expect(htmlLogsModal).toContain('📋 复制全文');
    expect(htmlLogsModal).toContain('关闭 (Esc)');

    // SSR render verification: widescreen notes modal displays live scratchpad content
    const htmlNotesModal = renderToStaticMarkup(
      React.createElement(AgentConsole, {
        open: true,
        onClose: () => {},
        engine,
        onToast: () => {},
        initialMode: 'llm',
        initialExpandedModal: 'notes',
        initialNotes: '长期红线：入冬前备齐 30 木头与火炕科研',
      })
    );
    expect(htmlNotesModal).toContain('模型笔记宽屏检视');
    expect(htmlNotesModal).toContain('长期红线：入冬前备齐 30 木头与火炕科研');
  });
});
