import React, { useEffect, useRef, useState } from 'react';
import type { GameEngine } from '@kubition/application';
import {
  createAgentAutopilotPlugin,
  createBrowserBridgeClient,
  createLlmAgentRunner,
  DEFAULT_SAFETY_GUARDRAILS,
  formatAutopilotOutcome,
  type AgentLogEntry,
  type AgentSkillRecord,
  type AutopilotGoal,
  type BridgeConnectionStatus,
  type BrowserBridgeClient,
  type LlmAgentRunner,
  type SafetyGuardrails,
  type TrajectorySummary,
} from '@kubition/plugin-agent-autopilot';

type AgentMode = 'rule' | 'llm' | 'mcp';

const STORAGE_KEY_LLM = 'kubition_agent_llm_cfg_v1';
const STORAGE_KEY_MCP = 'kubition_agent_mcp_cfg_v1';

interface SavedLlmCfg {
  baseUrl: string;
  model: string;
  apiKey: string;
  goal: string;
  stepIntervalMs: number;
  systemPrompt: string;
  temperature: number;
  maxWindowTurns: number;
  maxSteps: number;
  enableScripts: boolean;
  enableSkills: boolean;
}

interface SavedMcpCfg {
  wsUrl: string;
  token: string;
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    return fallback;
  }
}

export interface AgentConsoleProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly engine: GameEngine;
  readonly onToast: (msg: string) => void;
  readonly onActiveStateChange?: (active: boolean) => void;
}

export function AgentConsole({ open, onClose, engine, onToast, onActiveStateChange }: AgentConsoleProps): React.ReactElement | null {
  const [mode, setMode] = useState<AgentMode>('rule');
  const [ruleGoal, setRuleGoal] = useState<AutopilotGoal>('survive');
  const [ruleRunning, setRuleRunning] = useState(false);
  const [stepIntervalMs, setStepIntervalMs] = useState(1400);

  const [llmCfg, setLlmCfg] = useState<SavedLlmCfg>(() =>
    loadJson<SavedLlmCfg>(STORAGE_KEY_LLM, {
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5:7b',
      apiKey: '',
      goal: '保持健康体征，优先采集资源并升级营地设施',
      stepIntervalMs: 1800,
      systemPrompt: '',
      temperature: 0.2,
      maxWindowTurns: 6,
      maxSteps: 0,
      enableScripts: false,
      enableSkills: false,
    })
  );
  const [llmRunning, setLlmRunning] = useState(false);
  const [agentNotes, setAgentNotes] = useState('');
  const [agentSkills, setAgentSkills] = useState<readonly AgentSkillRecord[]>([]);
  const [trajSummary, setTrajSummary] = useState<TrajectorySummary | null>(null);

  const [mcpCfg, setMcpCfg] = useState<SavedMcpCfg>(() =>
    loadJson<SavedMcpCfg>(STORAGE_KEY_MCP, {
      wsUrl: 'ws://127.0.0.1:4190',
      token: '',
    })
  );
  const [mcpStatus, setMcpStatus] = useState<BridgeConnectionStatus>('disconnected');
  const [mcpDetail, setMcpDetail] = useState('');
  const [humanPaused, setHumanPaused] = useState(false);
  const humanPausedRef = useRef(false);
  humanPausedRef.current = humanPaused;

  const [guardrails, setGuardrails] = useState<SafetyGuardrails>(DEFAULT_SAFETY_GUARDRAILS);
  const [logs, setLogs] = useState<AgentLogEntry[]>([]);

  const recentGameLogsRef = useRef<string[]>([]);
  const ruleTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const llmRunnerRef = useRef<LlmAgentRunner | null>(null);
  const bridgeClientRef = useRef<BrowserBridgeClient | null>(null);

  const pushLog = (level: AgentLogEntry['level'], message: string) => {
    setLogs((prev) => [...prev.slice(-49), { ts: Date.now(), level, message }]);
  };

  // Build lightweight PluginContext adapter bound directly to engine
  const ctxRef = useRef({
    getViewModel: () => engine.getViewModel(),
    dispatch: (cmd: Parameters<GameEngine['dispatch']>[0]) => engine.dispatch(cmd),
    subscribe: (listener: Parameters<GameEngine['subscribe']>[0]) => engine.subscribe(listener),
  });

  const ruleHandleRef = useRef(
    createAgentAutopilotPlugin({
      onInterrupt: (reason) => {
        stopRuleLoop();
        pushLog('guardrail', `本地规则触发安全暂停：${reason}`);
        onToast(`托管触发人工接管：${reason}`);
      },
    })
  );

  // Mount rule handle context + capture incremental domain event summaries
  useEffect(() => {
    ruleHandleRef.current.plugin.mount(ctxRef.current);
    const unsub = engine.subscribe((_vm, events) => {
      for (const ev of events) {
        if (ev.type === 'TIME_ADVANCED') continue;
        recentGameLogsRef.current.push(ev.type);
        if (recentGameLogsRef.current.length > 80) {
          recentGameLogsRef.current.splice(0, recentGameLogsRef.current.length - 80);
        }
      }
    });
    return () => {
      unsub();
      stopRuleLoop();
      llmRunnerRef.current?.emergencyStop();
      bridgeClientRef.current?.disconnect();
      ruleHandleRef.current.plugin.unmount();
    };
  }, [engine]);

  // Persist LLM & MCP config in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_LLM, JSON.stringify(llmCfg));
    } catch {
      // ignore quota error
    }
  }, [llmCfg]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_MCP, JSON.stringify(mcpCfg));
    } catch {
      // ignore quota error
    }
  }, [mcpCfg]);

  // Sync guardrails into rule & llm runners
  useEffect(() => {
    ruleHandleRef.current.setPolicy({
      goal: ruleGoal,
      minHpInterrupt: guardrails.minHpPct,
      pauseOnCombat: guardrails.pauseOnCombat,
      pauseOnDeath: guardrails.pauseOnDeath,
      pauseOnEvent: guardrails.pauseOnEvent,
    });
    llmRunnerRef.current?.updateGuardrails(guardrails);
  }, [guardrails, ruleGoal]);

  useEffect(() => {
    onActiveStateChange?.(ruleRunning || llmRunning || mcpStatus === 'connected');
  }, [ruleRunning, llmRunning, mcpStatus, onActiveStateChange]);

  function stopRuleLoop(): void {
    if (ruleTimerRef.current !== null) {
      clearInterval(ruleTimerRef.current);
      ruleTimerRef.current = null;
    }
    setRuleRunning(false);
  }

  function runRuleStep(): void {
    const vmBefore = engine.getViewModel();
    const out = ruleHandleRef.current.stepOnce();
    const detail = formatAutopilotOutcome(out, vmBefore);
    pushLog(out.status === 'paused_for_human' ? 'guardrail' : out.status === 'idle' ? 'info' : 'action', `本地规则 → ${detail}`);
    if (out.status === 'paused_for_human') stopRuleLoop();
  }

  function toggleRuleAuto(): void {
    if (ruleRunning) {
      stopRuleLoop();
      pushLog('info', '已暂停本地规则自动运行');
      return;
    }
    setRuleRunning(true);
    pushLog('info', `启动本地规则托管（目标：${ruleGoal}）`);
    ruleTimerRef.current = setInterval(runRuleStep, Math.max(300, stepIntervalMs));
  }

  function ensureLlmRunner(): LlmAgentRunner {
    const normalizedCfg = {
      ...llmCfg,
      systemPrompt: llmCfg.systemPrompt.trim() || undefined,
      maxSteps: llmCfg.maxSteps > 0 ? llmCfg.maxSteps : undefined,
    };
    if (!llmRunnerRef.current) {
      llmRunnerRef.current = createLlmAgentRunner({
        ctx: ctxRef.current,
        config: normalizedCfg,
        guardrails,
        getRecentLogs: () => recentGameLogsRef.current,
        onLog: (entry) => setLogs((prev) => [...prev.slice(-49), entry]),
        onPause: (reason) => onToast(`LLM 托管已暂停：${reason}`),
        onStatusChange: (running) => setLlmRunning(running),
        onNotesChange: (nextNotes) => setAgentNotes(nextNotes),
        onSkillsChange: (nextSkills) => setAgentSkills(nextSkills),
        onTrajectoryUpdate: (sum) => setTrajSummary(sum),
      });
    } else {
      llmRunnerRef.current.updateConfig(normalizedCfg);
      llmRunnerRef.current.updateGuardrails(guardrails);
    }
    return llmRunnerRef.current;
  }

  function toggleLlmAuto(): void {
    const runner = ensureLlmRunner();
    if (llmRunning) {
      runner.pause();
      pushLog('info', '已暂停直连 LLM 托管');
    } else {
      runner.start();
    }
  }

  async function runLlmStepOnce(): Promise<void> {
    const runner = ensureLlmRunner();
    await runner.stepOnce();
  }

  function handleEmergencyStop(): void {
    stopRuleLoop();
    llmRunnerRef.current?.emergencyStop();
    setHumanPaused(true);
    onToast('已急停所有 Agent 并切换为人工接管');
  }

  function handleClearApiKey(): void {
    setLlmCfg((prev) => ({ ...prev, apiKey: '' }));
    pushLog('info', '已清除本地保存的 API Key');
    onToast('已清除 API Key');
  }

  function handleExportTrajectory(): void {
    const jsonl = llmRunnerRef.current?.exportTrajectoryJsonl() ?? '';
    if (!jsonl.trim()) {
      onToast('当前尚无轨迹数据可导出');
      return;
    }
    const blob = new Blob([jsonl], { type: 'application/x-ndjson;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kubition-trajectory-seed${engine.getState().seed}.jsonl`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onToast('已导出轨迹 JSONL 文件');
  }

  function handleToggleBridge(): void {
    if (mcpStatus === 'connected' || mcpStatus === 'connecting') {
      bridgeClientRef.current?.disconnect();
      pushLog('info', '已断开本地 MCP/WS 桥接');
      return;
    }
    if (!bridgeClientRef.current) {
      bridgeClientRef.current = createBrowserBridgeClient({
        ctx: ctxRef.current,
        url: mcpCfg.wsUrl,
        token: mcpCfg.token,
        isHumanPaused: () => humanPausedRef.current,
        getRecentLogs: () => recentGameLogsRef.current,
        onStatus: (st, detail) => {
          setMcpStatus(st);
          setMcpDetail(detail ?? '');
        },
        onLog: (msg) => pushLog('action', msg),
      });
    }
    bridgeClientRef.current.connect(mcpCfg.wsUrl, mcpCfg.token);
  }

  if (!open) return null;

  const inputStyle: React.CSSProperties = {
    width: '100%',
    boxSizing: 'border-box',
    background: '#141210',
    color: '#F2EDE4',
    border: '1px solid #36312B',
    borderRadius: 6,
    padding: '5px 8px',
    fontSize: 11.5,
  };

  return (
    <aside
      aria-label="Agent 控制台"
      style={{
        position: 'fixed',
        top: 52,
        right: 14,
        width: 356,
        maxWidth: 'calc(100vw - 24px)',
        maxHeight: 'calc(100vh - 66px)',
        display: 'flex',
        flexDirection: 'column',
        background: 'rgba(24, 21, 18, 0.96)',
        color: '#F2EDE4',
        border: '1px solid #4A4035',
        borderRadius: 12,
        boxShadow: '0 16px 40px rgba(0,0,0,0.55)',
        zIndex: 65,
        overflow: 'hidden',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', borderBottom: '1px solid #36312B', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <strong style={{ fontSize: 13.5 }}>🤖 Agent 控制台</strong>
          <span style={{ fontSize: 10.5, padding: '2px 6px', borderRadius: 999, background: (ruleRunning || llmRunning || mcpStatus === 'connected') ? '#14532D' : '#272420', color: (ruleRunning || llmRunning || mcpStatus === 'connected') ? '#86EFAC' : '#A69C8E' }}>
            {ruleRunning || llmRunning ? '运行中' : mcpStatus === 'connected' ? (humanPaused ? 'MCP 已暂停' : 'MCP 已连') : '待命'}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            onClick={handleEmergencyStop}
            style={{ padding: '3px 8px', background: '#7F1D1D', color: '#FECACA', border: '1px solid #DC2626', borderRadius: 6, fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
          >
            急停
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'transparent', border: 'none', color: '#A69C8E', fontSize: 15, cursor: 'pointer' }}
          >
            ✕
          </button>
        </div>
      </div>

      {/* Mode Switcher */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4, padding: '8px 12px', borderBottom: '1px solid #2E2924', flexShrink: 0 }}>
        {([
          ['rule', '本地规则'],
          ['llm', '直连 LLM'],
          ['mcp', '外部 MCP'],
        ] as const).map(([m, label]) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            style={{
              padding: '5px 4px',
              fontSize: 11.5,
              fontWeight: 600,
              borderRadius: 6,
              cursor: 'pointer',
              background: mode === m ? '#D95D24' : '#221E1A',
              color: mode === m ? '#fff' : '#C8BEB0',
              border: mode === m ? '1px solid #F97316' : '1px solid #36312B',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Scrollable Body */}
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {mode === 'rule' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ fontSize: 11.5, color: '#A69C8E' }}>
              离线规则目标
              <select value={ruleGoal} onChange={(e) => setRuleGoal(e.target.value as AutopilotGoal)} style={{ ...inputStyle, marginTop: 4 }}>
                <option value="survive">稳健生存（优先吃喝/采集）</option>
                <option value="gather_wood">采集囤料</option>
                <option value="dungeon_push">地牢推进</option>
              </select>
            </label>
            <label style={{ fontSize: 11.5, color: '#A69C8E' }}>
              步进间隔 (ms)
              <input type="number" min={300} step={200} value={stepIntervalMs} onChange={(e) => setStepIntervalMs(Number(e.target.value) || 1000)} style={{ ...inputStyle, marginTop: 4 }} />
            </label>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" onClick={toggleRuleAuto} style={{ flex: 1, padding: '6px 8px', background: ruleRunning ? '#B45309' : '#15803D', color: '#fff', border: 'none', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                {ruleRunning ? '暂停' : '启动自动'}
              </button>
              <button type="button" onClick={runRuleStep} style={{ flex: 1, padding: '6px 8px', background: '#2A2520', color: '#F2EDE4', border: '1px solid #443C33', borderRadius: 6, fontSize: 12, cursor: 'pointer' }}>
                单步执行
              </button>
            </div>
          </div>
        )}

        {mode === 'llm' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <label style={{ fontSize: 11, color: '#A69C8E' }}>
              Base URL（兼容 OpenAI / DeepSeek / Ollama / oMLX）
              <input value={llmCfg.baseUrl} onChange={(e) => setLlmCfg((p) => ({ ...p, baseUrl: e.target.value }))} placeholder="https://api.openai.com/v1" style={{ ...inputStyle, marginTop: 3 }} />
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: 6 }}>
              <label style={{ fontSize: 11, color: '#A69C8E' }}>
                Model
                <input value={llmCfg.model} onChange={(e) => setLlmCfg((p) => ({ ...p, model: e.target.value }))} placeholder="gpt-4o-mini" style={{ ...inputStyle, marginTop: 3 }} />
              </label>
              <label style={{ fontSize: 11, color: '#A69C8E' }}>
                间隔(ms)
                <input type="number" min={400} step={200} value={llmCfg.stepIntervalMs} onChange={(e) => setLlmCfg((p) => ({ ...p, stepIntervalMs: Number(e.target.value) || 1500 }))} style={{ ...inputStyle, marginTop: 3 }} />
              </label>
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
              <label style={{ flex: 1, fontSize: 11, color: '#A69C8E' }}>
                API Key（仅存本机 localStorage，本地端点可留空）
                <input type="password" value={llmCfg.apiKey} onChange={(e) => setLlmCfg((p) => ({ ...p, apiKey: e.target.value }))} placeholder="sk-... 或留空" style={{ ...inputStyle, marginTop: 3 }} />
              </label>
              <button type="button" onClick={handleClearApiKey} style={{ padding: '5px 8px', background: '#2A1918', color: '#FCA5A5', border: '1px solid #7F1D1D', borderRadius: 6, fontSize: 11, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                清除 Key
              </button>
            </div>
            <label style={{ fontSize: 11, color: '#A69C8E' }}>
              自然语言目标
              <textarea rows={2} value={llmCfg.goal} onChange={(e) => setLlmCfg((p) => ({ ...p, goal: e.target.value }))} style={{ ...inputStyle, marginTop: 3, resize: 'vertical' }} />
            </label>
            <details style={{ background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '5px 8px' }}>
              <summary style={{ cursor: 'pointer', fontSize: 11, fontWeight: 600, color: '#D6CEC2', userSelect: 'none' }}>
                实验参数（System Prompt / 温度 / 窗口 / 步数上限）
              </summary>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                <label style={{ fontSize: 10.5, color: '#A69C8E' }}>
                  自定义 System Prompt（留空使用默认）
                  <textarea
                    rows={3}
                    value={llmCfg.systemPrompt}
                    onChange={(e) => setLlmCfg((p) => ({ ...p, systemPrompt: e.target.value }))}
                    placeholder="留空则使用默认生存 Agent 系统提示词..."
                    style={{ ...inputStyle, marginTop: 3, resize: 'vertical', fontFamily: 'monospace', fontSize: 10.5 }}
                  />
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 5 }}>
                  <label style={{ fontSize: 10.5, color: '#A69C8E' }}>
                    Temperature
                    <input type="number" min={0} max={2} step={0.1} value={llmCfg.temperature} onChange={(e) => setLlmCfg((p) => ({ ...p, temperature: Math.max(0, Math.min(2, Number(e.target.value) || 0)) }))} style={{ ...inputStyle, marginTop: 2 }} />
                  </label>
                  <label style={{ fontSize: 10.5, color: '#A69C8E' }}>
                    记忆窗口
                    <input type="number" min={1} max={30} value={llmCfg.maxWindowTurns} onChange={(e) => setLlmCfg((p) => ({ ...p, maxWindowTurns: Math.max(1, Number(e.target.value) || 6) }))} style={{ ...inputStyle, marginTop: 2 }} />
                  </label>
                  <label style={{ fontSize: 10.5, color: '#A69C8E' }}>
                    步数上限(0不限)
                    <input type="number" min={0} max={5000} value={llmCfg.maxSteps} onChange={(e) => setLlmCfg((p) => ({ ...p, maxSteps: Math.max(0, Number(e.target.value) || 0) }))} style={{ ...inputStyle, marginTop: 2 }} />
                  </label>
                </div>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 11, color: '#E7E0D4', paddingTop: 2 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                    <input type="checkbox" checked={llmCfg.enableScripts} onChange={(e) => setLlmCfg((p) => ({ ...p, enableScripts: e.target.checked }))} />
                    启用脚本编排 (run_script)
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                    <input type="checkbox" checked={llmCfg.enableSkills} onChange={(e) => setLlmCfg((p) => ({ ...p, enableSkills: e.target.checked }))} />
                    启用 Voyager 技能库
                  </label>
                </div>
              </div>
            </details>

            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" onClick={toggleLlmAuto} style={{ flex: 1, padding: '6px 8px', background: llmRunning ? '#B45309' : '#15803D', color: '#fff', border: 'none', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                {llmRunning ? '暂停' : '启动自动'}
              </button>
              <button type="button" onClick={() => void runLlmStepOnce()} style={{ flex: 1, padding: '6px 8px', background: '#2A2520', color: '#F2EDE4', border: '1px solid #443C33', borderRadius: 6, fontSize: 12, cursor: 'pointer' }}>
                单步执行
              </button>
            </div>

            {/* Live Lab Metrics + Export JSONL */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '5px 8px', fontSize: 10.5 }}>
              <span style={{ color: '#A69C8E' }}>
                步数 <strong style={{ color: '#FDE68A' }}>{trajSummary?.totalSteps ?? 0}</strong> · Token{' '}
                <strong style={{ color: '#2DD4BF' }}>{trajSummary?.totalTokens ?? 0}</strong>
              </span>
              <button
                type="button"
                onClick={handleExportTrajectory}
                style={{ padding: '3px 8px', background: '#26201B', color: '#FDE68A', border: '1px solid #574636', borderRadius: 5, fontSize: 10.5, fontWeight: 600, cursor: 'pointer' }}
              >
                导出轨迹 JSONL
              </button>
            </div>

            {/* Model Self-Managed Scratchpad Notes */}
            <div style={{ background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '6px 8px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: '#C4B5FD' }}>📝 模型笔记（Scratchpad）</span>
                <button
                  type="button"
                  onClick={() => {
                    llmRunnerRef.current?.clearNotes();
                    setAgentNotes('');
                  }}
                  style={{ background: 'transparent', border: 'none', color: '#8A8073', fontSize: 10.5, cursor: 'pointer' }}
                >
                  清空
                </button>
              </div>
              <div style={{ maxHeight: 76, overflowY: 'auto', fontSize: 10.5, color: agentNotes ? '#E7E0D4' : '#6E665C', whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>
                {agentNotes || '模型尚未写入笔记（可由模型自主调用 update_notes 维护长期计划与红线）'}
              </div>
            </div>

            {llmCfg.enableSkills && (
              <div style={{ background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '6px 8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: '#2DD4BF' }}>🧩 模型技能库（{agentSkills.length}）</span>
                  <button
                    type="button"
                    onClick={() => {
                      llmRunnerRef.current?.clearSkills();
                      setAgentSkills([]);
                    }}
                    style={{ background: 'transparent', border: 'none', color: '#8A8073', fontSize: 10.5, cursor: 'pointer' }}
                  >
                    清空
                  </button>
                </div>
                {agentSkills.length === 0 ? (
                  <div style={{ fontSize: 10.5, color: '#6E665C' }}>尚无已保存技能（模型可通过 save_skill 沉淀可复用脚本）</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 120, overflowY: 'auto' }}>
                    {agentSkills.map((sk) => (
                      <details key={sk.name} style={{ background: '#1B1815', border: '1px solid #2F2A24', borderRadius: 5, padding: '4px 6px' }}>
                        <summary style={{ cursor: 'pointer', fontSize: 11, display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                          <span>
                            <strong style={{ color: '#FDE68A' }}>{sk.name}</strong>{' '}
                            <span style={{ color: '#2DD4BF' }}>v{sk.version}</span>
                          </span>
                          <span style={{ color: '#A69C8E', fontSize: 10 }}>
                            ✓{sk.successCount} / ✗{sk.failCount}
                          </span>
                        </summary>
                        <div style={{ fontSize: 10.5, color: '#C4BCB0', margin: '3px 0' }}>{sk.description}</div>
                        <pre style={{ margin: 0, padding: 5, background: '#100E0C', borderRadius: 4, fontSize: 10, color: '#93C5FD', overflowX: 'auto', whiteSpace: 'pre-wrap' }}>
                          {sk.code}
                        </pre>
                      </details>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {mode === 'mcp' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 11, color: '#A69C8E', background: '#141210', padding: '6px 8px', borderRadius: 6, border: '1px solid #2C2824' }}>
              先在本地终端运行 <code style={{ color: '#FDE68A' }}>npm run agent-bridge</code>，即可供 Claude Code / Codex / Hibernaut 通过 MCP stdio 或 <code style={{ color: '#2DD4BF' }}>/mcp</code> 接管游戏。
            </div>
            <label style={{ fontSize: 11, color: '#A69C8E' }}>
              本地桥接 WS 地址
              <input value={mcpCfg.wsUrl} onChange={(e) => setMcpCfg((p) => ({ ...p, wsUrl: e.target.value }))} style={{ ...inputStyle, marginTop: 3 }} />
            </label>
            <label style={{ fontSize: 11, color: '#A69C8E' }}>
              可选配对 Token
              <input type="password" value={mcpCfg.token} onChange={(e) => setMcpCfg((p) => ({ ...p, token: e.target.value }))} placeholder="未设置可留空" style={{ ...inputStyle, marginTop: 3 }} />
            </label>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                onClick={handleToggleBridge}
                style={{
                  flex: 1,
                  padding: '6px 8px',
                  background: mcpStatus === 'connected' ? '#B91C1C' : '#0F766E',
                  color: '#fff',
                  border: 'none',
                  borderRadius: 6,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {mcpStatus === 'connected' ? '断开连接' : mcpStatus === 'connecting' ? '连接中…' : '连接本地桥'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setHumanPaused((v) => {
                    const next = !v;
                    pushLog('guardrail', next ? '已开启人工暂停接管（拦截 MCP 写入）' : '已恢复允许 MCP 写入指令');
                    return next;
                  });
                }}
                style={{
                  flex: 1,
                  padding: '6px 8px',
                  background: humanPaused ? '#B45309' : '#2A2520',
                  color: '#F2EDE4',
                  border: '1px solid #443C33',
                  borderRadius: 6,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {humanPaused ? '已暂停接管（点此恢复）' : '暂停接管'}
              </button>
            </div>
            {mcpDetail && <div style={{ fontSize: 11, color: '#FCA5A5' }}>{mcpDetail}</div>}
          </div>
        )}

        {/* Safety Guardrails */}
        <div style={{ borderTop: '1px solid #2E2924', paddingTop: 8 }}>
          <div style={{ fontSize: 11.5, color: '#D6CEC2', fontWeight: 600, marginBottom: 6 }}>安全护栏（自动暂停交还人工）</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, fontSize: 11 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <input type="checkbox" checked={guardrails.pauseOnCombat} onChange={(e) => setGuardrails((g) => ({ ...g, pauseOnCombat: e.target.checked }))} />
              进入战斗暂停
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <input type="checkbox" checked={guardrails.pauseOnEvent} onChange={(e) => setGuardrails((g) => ({ ...g, pauseOnEvent: e.target.checked }))} />
              事件弹窗暂停
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <input type="checkbox" checked={guardrails.pauseOnDeath} onChange={(e) => setGuardrails((g) => ({ ...g, pauseOnDeath: e.target.checked }))} />
              死亡暂停
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              低血&lt;
              <input
                type="number"
                min={5}
                max={95}
                value={guardrails.minHpPct}
                onChange={(e) => setGuardrails((g) => ({ ...g, minHpPct: Math.max(5, Math.min(95, Number(e.target.value) || 35)) }))}
                style={{ width: 42, background: '#141210', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 4, padding: '1px 4px', fontSize: 11 }}
              />
              %
            </label>
          </div>
        </div>

        {/* Live Thought & Action Log Stream */}
        <div style={{ borderTop: '1px solid #2E2924', paddingTop: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
            <span style={{ fontSize: 11.5, color: '#D6CEC2', fontWeight: 600 }}>实时思考与指令日志</span>
            <button type="button" onClick={() => setLogs([])} style={{ background: 'transparent', border: 'none', color: '#8A8073', fontSize: 11, cursor: 'pointer' }}>
              清空
            </button>
          </div>
          <div style={{ maxHeight: 150, overflowY: 'auto', background: '#12100E', border: '1px solid #2C2824', borderRadius: 6, padding: 6, fontSize: 11, fontFamily: 'monospace', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {logs.length === 0 ? (
              <span style={{ color: '#6E665C' }}>暂无日志，点击启动或单步执行开始…</span>
            ) : (
              logs.map((entry, idx) => (
                <div
                  key={`${entry.ts}-${idx}`}
                  style={{
                    color:
                      entry.level === 'error'
                        ? '#FCA5A5'
                        : entry.level === 'guardrail'
                          ? '#FDE68A'
                          : entry.level === 'thought'
                            ? '#93C5FD'
                            : '#86EFAC',
                    wordBreak: 'break-word',
                  }}
                >
                  [{entry.level}] {entry.message}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
