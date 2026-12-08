import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createGameEngine, type PluginContext } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  createLlmAgentRunner,
  DEFAULT_LLM_SAFETY_GUARDRAILS,
  describeAgentRunPhase,
  formatGamifiedToolCard,
  invokeAgentTool,
  SLOW_LLM_WARNING_THRESHOLD_MS,
  type AgentLogEntry,
  type AgentRunPhase,
  type FetchLike,
} from '@kubition/plugin-agent-autopilot';
import { createNodeWorkerSandbox } from '../../apps/agent-bridge/src/node-sandbox.js';
import { AgentConsole, buildExpandedModalCopyText } from '../../apps/web/src/AgentConsole.js';

function createEngineAndCtx(seed = 6301) {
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

describe('M63 — Live Heartbeat Stopwatch, Gamified Action/Query Cards & Direct LLM Default Guardrails', () => {
  it('1. formats compact & granular actions and all 5 cold query scopes + run_script into Chinese gamified cards without raw JSON spam', () => {
    const { engine, ctx } = createEngineAndCtx(6301);

    // Seed bigBox at camp so storage preview has rich item chips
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
          items: { wood: 120, meat: 8, herb: 5 },
        },
      },
    });
    const lookup = engine.getViewModel().nameLookup;

    // Action card translations (compact + granular)
    const plantCard = formatGamifiedToolCard(
      'camp_facility',
      { action: 'plant', cropId: 'wheatCrop' },
      { ok: true },
      lookup
    );
    expect(plantCard.card.icon).toBe('🌱');
    expect(plantCard.card.title).toBe('农田播种');
    expect(plantCard.card.targetSummary).toBe('小麦');
    expect(plantCard.card.statusLabel).toBe('✓ 成功');

    const upgradeFailCard = formatGamifiedToolCard(
      'upgrade_building_chain',
      { chainId: 'wellUpdate', upgradeId: 'well_1' },
      { ok: false, errorCode: 'INSUFFICIENT_MATERIALS', errorReason: '缺少零件 ×4' },
      lookup
    );
    expect(upgradeFailCard.card.icon).toBe('🔨');
    expect(upgradeFailCard.card.title).toBe('设施升级');
    expect(upgradeFailCard.card.ok).toBe(false);
    expect(upgradeFailCard.card.statusLabel).toContain('缺少零件 ×4');
    expect(upgradeFailCard.plainTextMessage).toContain('-> 失败：缺少零件 ×4');

    // All 5 cold query visual badge previews
    const storageRes = invokeAgentTool(ctx, 'query', { scope: 'storage' });
    const storageCard = formatGamifiedToolCard('query', { scope: 'storage' }, storageRes, lookup);
    expect(storageCard.card.queryPreview?.kind).toBe('storage');
    expect(storageCard.card.queryPreview?.summaryLabel).toContain('📦 仓库 3/16 格');
    expect(storageCard.card.queryPreview?.badges.some((b) => b.label.includes('×120'))).toBe(true);
    expect(storageCard.plainTextMessage).not.toContain('data={');

    const placesRes = invokeAgentTool(ctx, 'query', { scope: 'places' });
    const placesCard = formatGamifiedToolCard('query', { scope: 'places' }, placesRes, lookup);
    expect(placesCard.card.queryPreview?.kind).toBe('places');
    expect(placesCard.card.queryPreview?.summaryLabel).toContain('🗺️ 已解锁');
    expect((placesCard.card.queryPreview?.badges.length ?? 0)).toBeGreaterThan(0);

    const facRes = invokeAgentTool(ctx, 'query', { scope: 'facilities' });
    const facCard = formatGamifiedToolCard('query', { scope: 'facilities' }, facRes, lookup);
    expect(facCard.card.queryPreview?.kind).toBe('facilities');
    expect(facCard.card.queryPreview?.summaryLabel).toContain('🏕️ 待建');

    const recRes = invokeAgentTool(ctx, 'query', { scope: 'recipes', station: 'make' });
    const recCard = formatGamifiedToolCard('query', { scope: 'recipes', station: 'make' }, recRes, lookup);
    expect(recCard.card.queryPreview?.kind).toBe('recipes');
    expect(recCard.card.queryPreview?.summaryLabel).toContain('📜 共');

    const techRes = invokeAgentTool(ctx, 'query', { scope: 'tech_skills' });
    const techCard = formatGamifiedToolCard('query', { scope: 'tech_skills' }, techRes, lookup);
    expect(techCard.card.queryPreview?.kind).toBe('tech_skills');
    expect(techCard.card.queryPreview?.summaryLabel).toContain('🔬 已研科技');

    // Sandbox script result preview
    const scriptCard = formatGamifiedToolCard(
      'run_script',
      { code: 'return await game.getState();' },
      {
        ok: true,
        data: {
          actionsExecuted: 3,
          logs: ['step1 ok', 'collected wood'],
          terminatedBy: 'completed',
        },
      },
      lookup
    );
    expect(scriptCard.card.queryPreview?.kind).toBe('script');
    expect(scriptCard.card.queryPreview?.summaryLabel).toContain('共推进 3 步');
    expect(scriptCard.card.queryPreview?.logLines).toContain('collected wood');
  });

  it('2. deduplicates update_notes in both plain-text summary and visual card without repeating the full note body twice', () => {
    const uniqueNote = '阶段目标A：优先集齐木材建造水井并储备过冬柴火';
    const noteCard = formatGamifiedToolCard(
      'update_notes',
      { notes: uniqueNote },
      { ok: true, data: { notes: uniqueNote } }
    );

    expect(noteCard.card.icon).toBe('📝');
    expect(noteCard.card.title).toBe('更新计划笔记');
    expect(noteCard.card.notePreview).toContain(uniqueNote);
    // Plain-text log line must contain the note content AT MOST ONCE (no duplicate args + data= echo)
    const occurrences = noteCard.plainTextMessage.split(uniqueNote).length - 1;
    expect(occurrences).toBe(1);
    expect(noteCard.plainTextMessage).not.toContain('data=');
  });

  it('3. renders gamified cards, collapsible { } raw JSON drawer, slow >20s heartbeat warning, and clean copy-all text in AgentConsole', () => {
    const { engine, ctx } = createEngineAndCtx(6303);
    const lookup = engine.getViewModel().nameLookup;
    const storageRes = invokeAgentTool(ctx, 'query', { scope: 'storage' });
    const storageFormatted = formatGamifiedToolCard('query', { scope: 'storage' }, storageRes, lookup);

    const sampleLogs: AgentLogEntry[] = [
      { ts: 1700000001000, level: 'thought', message: '先查看大箱子库存再决定采集路线' },
      {
        ts: 1700000002000,
        level: 'action',
        message: storageFormatted.plainTextMessage,
        card: storageFormatted.card,
      },
    ];

    const slowPhase: AgentRunPhase = {
      kind: 'requesting_llm',
      startedAt: 100_000,
      model: 'deepseek-v4.1-flash',
    };
    const bannerFast = describeAgentRunPhase(slowPhase, 104_200);
    expect(bannerFast.isSlowWarning).toBe(false);
    expect(bannerFast.canCancelStep).toBe(true);
    expect(bannerFast.label).toContain('4.2s');

    const bannerSlow = describeAgentRunPhase(slowPhase, 100_000 + SLOW_LLM_WARNING_THRESHOLD_MS + 1500);
    expect(bannerSlow.isSlowWarning).toBe(true);
    expect(bannerSlow.tone).toBe('warn');
    expect(bannerSlow.label).toContain('模型响应较慢，仍在等待返回...');

    // SSR collapsed raw JSON by default + live slow warning heartbeat + cancel button
    const htmlCollapsed = renderToStaticMarkup(
      React.createElement(AgentConsole, {
        open: true,
        onClose: () => {},
        engine,
        onToast: () => {},
        initialMode: 'llm',
        initialExpandedModal: 'logs',
        initialLogs: sampleLogs,
        initialPhase: slowPhase,
        nowMsOverride: 123_500,
      })
    );
    expect(htmlCollapsed).toContain('💭 思考');
    expect(htmlCollapsed).toContain('查询仓库物资');
    expect(htmlCollapsed).toContain('{ }');
    expect(htmlCollapsed).toContain('模型响应较慢，仍在等待返回...');
    expect(htmlCollapsed).toContain('取消本步');
    expect(htmlCollapsed).not.toContain('data-raw-json="true"');

    // SSR with `{ }` raw JSON expanded shows formatted underlying protocol JSON
    const htmlExpanded = renderToStaticMarkup(
      React.createElement(AgentConsole, {
        open: true,
        onClose: () => {},
        engine,
        onToast: () => {},
        initialMode: 'llm',
        initialLogs: sampleLogs,
        initialExpandAllRawJson: true,
      })
    );
    expect(htmlExpanded).toContain('data-raw-json="true"');
    expect(htmlExpanded).toContain('&quot;tool&quot;: &quot;query&quot;');

    // Copy-all text remains clean human-readable lines
    const copied = buildExpandedModalCopyText('logs', {
      notes: '',
      logs: sampleLogs,
      logFilter: 'all',
      skills: [],
    });
    expect(copied).toContain('先查看大箱子库存再决定采集路线');
    expect(copied).toContain('📦 查询仓库物资');
  });

  it('4. emits requesting_llm -> executing_action -> idle/cooldown phases, aborts hung LLM request via AbortController cleanly, and uses combat-enabled LLM default guardrails', async () => {
    const { engine, ctx } = createEngineAndCtx(6304);

    // Verify Direct LLM default guardrails
    expect(DEFAULT_LLM_SAFETY_GUARDRAILS).toEqual({
      pauseOnCombat: false,
      pauseOnEvent: false,
      pauseOnDeath: true,
      minHpPct: 35,
    });

    // Put engine directly into active combat: Direct LLM runner with default guardrails should NOT pause on COMBAT_INTERRUPT!
    const combatStart = engine.dispatch({ type: 'START_COMBAT', monsterId: 'rabbit' });
    expect(combatStart.ok).toBe(true);
    expect(engine.getViewModel().battle).toBeTruthy();

    const observedPhases: AgentRunPhase['kind'][] = [];
    const emittedLogs: AgentLogEntry[] = [];
    let callIdx = 0;

    const mockFetch: FetchLike = async (_url, init) => {
      callIdx += 1;
      expect(init?.signal).toBeDefined();
      if (callIdx === 1) {
        return {
          ok: true,
          status: 200,
          text: async () => '',
          json: async () => ({
            choices: [
              {
                message: {
                  content: '兔怪血量不高，直接挥拳反击并顺带记录笔记',
                  tool_calls: [
                    {
                      id: 'call_m63_1',
                      function: {
                        name: 'update_notes',
                        arguments: JSON.stringify({ notes: '遇敌直接攻击清理' }),
                      },
                    },
                    {
                      id: 'call_m63_2',
                      function: {
                        name: 'combat',
                        arguments: JSON.stringify({ action: 'attack' }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
        };
      }
      // 2nd call simulates a hung upstream LLM endpoint that never resolves on its own
      return new Promise(() => {});
    };

    const runner = createLlmAgentRunner({
      ctx,
      sandbox: createNodeWorkerSandbox(),
      config: {
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'mock-m63',
        goal: '验证默认战斗不暂停与挂起请求取消',
        stepIntervalMs: 300,
      },
      fetchFn: mockFetch,
      onPhaseChange: (p) => observedPhases.push(p.kind),
      onLog: (e) => emittedLogs.push(e),
    });

    // Step 1 succeeds inside combat without COMBAT_INTERRUPT and records gamified cards
    const step1 = await runner.stepOnce();
    expect(step1.status).toBe('acted');
    expect(observedPhases).toContain('requesting_llm');
    expect(observedPhases).toContain('executing_action');
    expect(runner.getPhase().kind).toBe('idle');

    const actionCards = emittedLogs.filter((l) => l.level === 'action' && l.card);
    expect(actionCards.length).toBe(2);
    expect(actionCards[0]?.card?.title).toBe('更新计划笔记');
    expect(actionCards[1]?.card?.title).toBe('战斗攻击');

    // Step 2 hangs in requesting_llm -> abortCurrentStep() cancels immediately without crashing
    const hungStepPromise = runner.stepOnce();
    await new Promise((r) => setTimeout(r, 20));
    expect(runner.getPhase().kind).toBe('requesting_llm');

    const aborted = runner.abortCurrentStep();
    expect(aborted).toBe(true);
    const hungRes = await hungStepPromise;
    expect(hungRes).toEqual({ status: 'idle', reason: 'STEP_ABORTED' });
    expect(runner.getPhase().kind).toBe('idle');
    expect(emittedLogs.some((l) => l.level === 'guardrail' && l.message.includes('已手动取消当前模型推理请求'))).toBe(true);
  });
});
