import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createGameEngine, type PluginContext } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  describeCompactPhasePill,
  formatGamifiedToolCard,
  invokeAgentTool,
  SLOW_LLM_WARNING_THRESHOLD_MS,
  type AgentLogEntry,
  type AgentRunPhase,
} from '@kubition/plugin-agent-autopilot';
import { AgentConsole, AgentGamifiedLogCard } from '../../apps/web/src/AgentConsole.js';

function createEngineAndCtx(seed = 6701) {
  const catalog = createClassicCatalog();
  const engine = createGameEngine({ catalog, seed });
  const ctx: PluginContext = {
    getViewModel: () => engine.getViewModel(),
    getState: () => engine.getState(),
    loadState: (s) => engine.loadState(s),
    getCatalog: () => engine.getCatalog(),
    dispatch: (cmd) => engine.dispatch(cmd),
    subscribe: (fn) => engine.subscribe(fn),
  };
  return { catalog, engine, ctx };
}

function findButtonElementByAttr(
  node: unknown,
  attrName: string,
  attrVal: string
): React.ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findButtonElementByAttr(child, attrName, attrVal);
      if (hit) return hit;
    }
    return null;
  }
  if (React.isValidElement(node)) {
    const props = (node.props ?? {}) as Record<string, unknown>;
    if (node.type === 'button' && String(props[attrName]) === attrVal) {
      return node as React.ReactElement<Record<string, unknown>>;
    }
    if (typeof node.type === 'function') {
      const fn = node.type as (p: Record<string, unknown>) => unknown;
      return findButtonElementByAttr(fn(props), attrName, attrVal);
    }
    return findButtonElementByAttr(props.children, attrName, attrVal);
  }
  return null;
}

describe('M67 — Deduplicated Bottom Heartbeat Banner, Left-Aligned Log Timestamps, Clickable +N Badges & Rich Facilities Summary', () => {
  it('1. renders ONLY 1 bottom heartbeat banner in both expanded logs modal and compact console, and upgrades modal header to dynamic phase badge', () => {
    const { engine, ctx } = createEngineAndCtx(6701);
    const lookup = engine.getViewModel().nameLookup;
    const storageRes = invokeAgentTool(ctx, 'query', { scope: 'storage' });
    const storageCard = formatGamifiedToolCard('query', { scope: 'storage' }, storageRes, lookup);

    // Pure compact phase pill helper across all phases
    const reqPhase: AgentRunPhase = {
      kind: 'requesting_llm',
      startedAt: 100_000,
      model: 'deepseek-v4.1-flash',
    };
    expect(describeCompactPhasePill(reqPhase, 107_200)).toEqual({
      kind: 'requesting_llm',
      tone: 'active',
      label: '● 推理中 7.2s',
    });
    expect(describeCompactPhasePill(reqPhase, 100_000 + SLOW_LLM_WARNING_THRESHOLD_MS + 3500)).toEqual({
      kind: 'requesting_llm',
      tone: 'warn',
      label: '● 推理中 23.5s · 较慢',
    });
    expect(
      describeCompactPhasePill({ kind: 'executing_action', startedAt: 50_000, toolLabel: '水井打水' }, 50_400)
    ).toEqual({
      kind: 'executing_action',
      tone: 'active',
      label: '● 执行中',
    });
    expect(describeCompactPhasePill({ kind: 'cooldown', startedAt: 50_000, nextStepAt: 51_100 }, 50_000)).toEqual({
      kind: 'cooldown',
      tone: 'cooldown',
      label: '● 冷却 1.1s',
    });
    expect(describeCompactPhasePill({ kind: 'idle' }, 50_000, false)).toEqual({
      kind: 'idle',
      tone: 'idle',
      label: '● 待命',
    });

    const sampleLogs: AgentLogEntry[] = [
      { ts: 1700000010000, level: 'thought', message: '先检查大箱子与营地建筑等级' },
      { ts: 1700000011000, level: 'action', message: storageCard.plainTextMessage, card: storageCard.card },
    ];

    // A) Expanded Logs Modal with logs + active requesting_llm phase
    const modalHtml = renderToStaticMarkup(
      React.createElement(AgentConsole, {
        open: true,
        onClose: () => {},
        engine,
        onToast: () => {},
        initialMode: 'llm',
        initialExpandedModal: 'logs',
        initialLogs: sampleLogs,
        initialPhase: reqPhase,
        nowMsOverride: 107_200,
      })
    );

    // Strictly ONE heartbeat banner across the view, and it sits AFTER all modal log cards (bottom-only)
    const modalHeartbeatCount = modalHtml.split('data-agent-heartbeat="requesting_llm"').length - 1;
    expect(modalHeartbeatCount).toBe(1);
    expect(modalHtml.split('取消本步').length - 1).toBe(1);

    const dialogStart = modalHtml.indexOf('role="dialog"');
    expect(dialogStart).toBeGreaterThan(-1);
    const dialogHtml = modalHtml.slice(dialogStart);
    expect(dialogHtml).not.toContain('后台实时同步中');
    expect(dialogHtml).toContain('data-phase-pill-surface="modal"');
    expect(dialogHtml).toContain('● 推理中 7.2s');

    const lastModalCardIdx = dialogHtml.lastIndexOf('data-log-card=');
    const modalBannerIdx = dialogHtml.indexOf('data-agent-heartbeat="requesting_llm"');
    expect(lastModalCardIdx).toBeGreaterThan(-1);
    expect(modalBannerIdx).toBeGreaterThan(lastModalCardIdx);

    // B) Expanded Logs Modal when log list is empty still shows the single bottom heartbeat banner
    const emptyModalHtml = renderToStaticMarkup(
      React.createElement(AgentConsole, {
        open: true,
        onClose: () => {},
        engine,
        onToast: () => {},
        initialMode: 'llm',
        initialExpandedModal: 'logs',
        initialLogs: [],
        initialPhase: reqPhase,
        nowMsOverride: 107_200,
      })
    );
    expect(emptyModalHtml.split('data-agent-heartbeat="requesting_llm"').length - 1).toBe(1);

    // C) Compact inline float console (modal closed) ALSO renders strictly ONE bottom heartbeat banner
    const inlineHtml = renderToStaticMarkup(
      React.createElement(AgentConsole, {
        open: true,
        onClose: () => {},
        engine,
        onToast: () => {},
        initialMode: 'llm',
        initialExpandedModal: null,
        initialLogs: sampleLogs,
        initialPhase: reqPhase,
        nowMsOverride: 107_200,
      })
    );
    expect(inlineHtml.split('data-agent-heartbeat="requesting_llm"').length - 1).toBe(1);
    const lastInlineCardIdx = inlineHtml.lastIndexOf('data-log-card=');
    const inlineBannerIdx = inlineHtml.indexOf('data-agent-heartbeat="requesting_llm"');
    expect(inlineBannerIdx).toBeGreaterThan(lastInlineCardIdx);
  });

  it('2. unifies timestamps to left-aligned across thought, action, info, guardrail, and error cards', () => {
    const { engine, ctx } = createEngineAndCtx(6702);
    const lookup = engine.getViewModel().nameLookup;
    const stateRes = invokeAgentTool(ctx, 'query', { scope: 'state' });
    const stateCard = formatGamifiedToolCard('query', { scope: 'state' }, stateRes, lookup);

    const mixedLogs: AgentLogEntry[] = [
      { ts: 1700000101000, level: 'thought', message: '思考卡片时间戳必须在左侧' },
      { ts: 1700000102000, level: 'action', message: stateCard.plainTextMessage, card: stateCard.card },
      { ts: 1700000103000, level: 'info', message: '信息卡片时间戳左对齐' },
      { ts: 1700000104000, level: 'guardrail', message: '护栏提示时间戳左对齐' },
      { ts: 1700000105000, level: 'error', message: '错误提示时间戳左对齐' },
    ];

    const html = renderToStaticMarkup(
      React.createElement(AgentConsole, {
        open: true,
        onClose: () => {},
        engine,
        onToast: () => {},
        initialMode: 'llm',
        initialExpandedModal: 'logs',
        initialLogs: mixedLogs,
      })
    );

    const dialogHtml = html.slice(html.indexOf('data-log-stream="modal"'));

    // Every modal card renders a clock span, and in every card the clock span precedes the icon/title!
    for (const [cardType, labelToken] of [
      ['thought', '💭 思考'],
      ['action', '查询当前状态'],
      ['info', 'ℹ️'],
      ['guardrail', '🛡️'],
      ['error', '❌'],
    ] as const) {
      const cardStart = dialogHtml.indexOf(`data-log-card="${cardType}"`);
      expect(cardStart).toBeGreaterThan(-1);
      const cardSlice = dialogHtml.slice(cardStart, cardStart + 900);
      const clockPos = cardSlice.indexOf('data-log-clock="true"');
      const labelPos = cardSlice.indexOf(labelToken);
      expect(clockPos).toBeGreaterThan(-1);
      expect(labelPos).toBeGreaterThan(clockPos);
    }
  });

  it('3. turns +N 项 badge overflow into an interactive in-place expand / 收起 ▴ toggle revealing all hidden items', () => {
    const { engine, ctx } = createEngineAndCtx(6703);

    // Seed 13 distinct items in bigBox so storage preview has 8 preview badges + 5 overflow items
    const itemIds = [
      'wood',
      'iron',
      'part',
      'herb',
      'seed',
      'meat',
      'wheat',
      'water',
      'bread',
      'rope',
      'cloth',
      'fur',
      'salt',
    ];
    expect(itemIds.length).toBe(13);
    const seededItems: Record<string, number> = {};
    itemIds.forEach((id, idx) => {
      seededItems[id] = (idx + 1) * 3;
    });

    const st = engine.getState();
    engine.loadState({
      ...st,
      buildings: {
        ...st.buildings,
        bigBox: { owned: true, level: 1 },
      },
      containers: {
        ...st.containers,
        bigBox: {
          capacity: 20,
          items: seededItems,
        },
      },
    });

    const lookup = engine.getViewModel().nameLookup;
    const storageRes = invokeAgentTool(ctx, 'query', { scope: 'storage' });
    const formatted = formatGamifiedToolCard('query', { scope: 'storage' }, storageRes, lookup);

    expect(formatted.card.queryPreview?.badges.length).toBe(8);
    expect(formatted.card.queryPreview?.overflowCount).toBe(5);
    expect(formatted.card.queryPreview?.allBadges?.length).toBe(13);

    const thirteenthLabel = formatted.card.queryPreview!.allBadges![12]!.label;
    const logEntry: AgentLogEntry = {
      ts: 1700000200000,
      level: 'action',
      message: formatted.plainTextMessage,
      card: formatted.card,
    };

    // Stateful click simulation directly against AgentGamifiedLogCard's +5 项 / 收起 ▴ button
    let expanded = false;
    const renderCardElement = () =>
      AgentGamifiedLogCard({
        entry: logEntry,
        rawExpanded: false,
        onToggleRaw: () => {},
        badgesExpanded: expanded,
        onToggleBadges: () => {
          expanded = !expanded;
        },
        showClock: true,
      });

    // Initial collapsed state: 8 badges + clickable "+5 项" button, 13th item hidden
    const collapsedEl = renderCardElement();
    const collapsedHtml = renderToStaticMarkup(collapsedEl);
    expect(collapsedHtml.split('data-query-badge="true"').length - 1).toBe(8);
    expect(collapsedHtml).toContain('data-toggle-badges="true"');
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).toContain('+5 项');
    expect(collapsedHtml).not.toContain(thirteenthLabel);

    // Click "+5 项" button -> expands all 13 items in place and flips button to "收起 ▴"
    const expandBtn = findButtonElementByAttr(collapsedEl, 'data-toggle-badges', 'true');
    expect(expandBtn).not.toBeNull();
    (expandBtn!.props.onClick as () => void)();
    expect(expanded).toBe(true);

    const expandedEl = renderCardElement();
    const expandedHtml = renderToStaticMarkup(expandedEl);
    expect(expandedHtml.split('data-query-badge="true"').length - 1).toBe(13);
    expect(expandedHtml).toContain(thirteenthLabel);
    expect(expandedHtml).toContain('aria-expanded="true"');
    expect(expandedHtml).toContain('收起 ▴');

    // Click "收起 ▴" button -> collapses back to 8 badges + "+5 项"
    const collapseBtn = findButtonElementByAttr(expandedEl, 'data-toggle-badges', 'true');
    expect(collapseBtn).not.toBeNull();
    (collapseBtn!.props.onClick as () => void)();
    expect(expanded).toBe(false);

    // Also verify AgentConsole initialExpandAllBadges renders full 13 badges inside modal
    const consoleExpandedHtml = renderToStaticMarkup(
      React.createElement(AgentConsole, {
        open: true,
        onClose: () => {},
        engine,
        onToast: () => {},
        initialMode: 'llm',
        initialExpandedModal: 'logs',
        initialLogs: [logEntry],
        initialExpandAllBadges: true,
      })
    );
    expect(consoleExpandedHtml).toContain(thirteenthLabel);
    expect(consoleExpandedHtml).toContain('收起 ▴');
  });

  it('4. enriches 🏕️ 查询营地设施 card with upgrade chain Lv.X/Y progress and crop/trap/brewing category counts even when 0 actions are immediately ready', () => {
    const { engine, ctx } = createEngineAndCtx(6704);
    const st = engine.getState();

    // Mark all camp buildings owned with specific upgrade chain levels and empty materials so 0 items are immediately buildable/upgradable
    const allOwnedBuildings: Record<string, { owned: boolean; level: number }> = {};
    for (const bId of Object.keys(st.buildings)) {
      const lv = bId === 'well' ? 2 : bId === 'sleepPlace' ? 1 : 0;
      allOwnedBuildings[bId] = { owned: true, level: lv };
    }

    engine.loadState({
      ...st,
      buildings: allOwnedBuildings,
      buildingUpgrades: {
        ...(st.buildingUpgrades ?? {}),
        wellUpdate: ['well_1', 'well_2'],
        sleepPlaceUpdate: ['sleepPlace_1'],
      },
      containers: {
        ...st.containers,
        bag: { capacity: st.containers.bag?.capacity ?? 10, items: {} },
        bigBox: { capacity: 20, items: {} },
      },
    });

    const vm = engine.getViewModel();
    const facRes = invokeAgentTool(ctx, 'query', { scope: 'facilities' });
    const facCard = formatGamifiedToolCard('query', { scope: 'facilities' }, facRes, vm.nameLookup);
    const qp = facCard.card.queryPreview;

    expect(qp?.kind).toBe('facilities');
    // Summary covers pending buildings, upgrade chains, crops, traps, and brewing
    expect(qp?.summaryLabel).toContain('🏕️ 待建 0');
    expect(qp?.summaryLabel).toContain('升级链');
    expect(qp?.summaryLabel).toContain('可种作物');
    expect(qp?.summaryLabel).toContain('可设陷阱');
    expect(qp?.summaryLabel).toContain('可酿酒');

    // Badges are non-empty and display concrete upgrade chain Lv.X/Y progress
    expect((qp?.badges.length ?? 0)).toBeGreaterThan(0);
    const allLabels = (qp?.allBadges ?? qp?.badges ?? []).map((b) => b.label);
    const wellName = vm.nameLookup['well'] ?? 'well';
    const bedName = vm.nameLookup['sleepPlace'] ?? 'sleepPlace';
    expect(allLabels.some((l) => l.includes(`${wellName} Lv.2/`))).toBe(true);
    expect(allLabels.some((l) => l.includes(`${bedName} Lv.1/`))).toBe(true);
    // Expanding +N 项 also exposes crop / trap / brewing entries
    expect(allLabels.some((l) => l.startsWith('作物:') || l.startsWith('可种:'))).toBe(true);
    expect(allLabels.some((l) => l.startsWith('陷阱:') || l.startsWith('可设:'))).toBe(true);
    expect(allLabels.some((l) => l.startsWith('酿酒:') || l.startsWith('可酿:'))).toBe(true);
  });
});
