import React, { useEffect, useRef, useState } from 'react';
import { formatEventsForAgentLogs, type GameEngine, type WorldState } from '@kubition/application';
import {
  BENCHMARK_SCENARIOS,
  buildScenarioWorldState,
  clearPersistedAgentMemory,
  cloneWorldState,
  createAgentAutopilotPlugin,
  createBrowserBridgeClient,
  createLlmAgentRunner,
  DEFAULT_LLM_SAFETY_GUARDRAILS,
  DEFAULT_SAFETY_GUARDRAILS,
  describeAgentRunPhase,
  describeCompactPhasePill,
  estimateToolProfileStats,
  evaluateScenario,
  formatAutopilotOutcome,
  getBenchmarkScenario,
  isBenchmarkScenarioId,
  parseTrajectoryJsonl,
  reconcileAgentMemoryWithWorld,
  summarizeTrajectory,
  writePersistedAgentMemory,
  type AgentActionCardMeta,
  type AgentLogEntry,
  type AgentPhaseBanner,
  type AgentPhaseStatusPill,
  type AgentRunPhase,
  type AgentSkillRecord,
  type AutopilotGoal,
  type BridgeConnectionStatus,
  type BrowserBridgeClient,
  type KeyValueStoragePort,
  type LlmAgentRunner,
  type ObservationMode,
  type ParsedTrajectoryBundle,
  type SafetyGuardrails,
  type ToolProfile,
  type TrajectoryEntry,
  type TrajectorySummary,
} from '@kubition/plugin-agent-autopilot';

export type AgentMode = 'rule' | 'llm' | 'replay' | 'mcp';
export type AgentExpandedModalKind = 'notes' | 'logs' | 'skills';
export type AgentLogFilterKind = 'all' | 'thought' | 'action' | 'error_guardrail';

export const STORAGE_KEY_LLM = 'kubition_agent_llm_cfg_v1';
export const STORAGE_KEY_MCP = 'kubition_agent_mcp_cfg_v1';
export const STORAGE_KEY_CONSOLE_UI = 'kubition_agent_console_ui_v1';

export interface SavedLlmCfg {
  baseUrl: string;
  model: string;
  apiKey: string;
  goal: string;
  stepIntervalMs: number;
  systemPrompt: string;
  temperature: number;
  maxWindowTurns: number;
  maxSteps: number;
  toolProfile: ToolProfile;
  scenarioId: string;
  observationMode: ObservationMode;
  hideExactEnemyHp: boolean;
  hideResourceRemaining: boolean;
  enableScripts: boolean;
  enableSkills: boolean;
}

interface SavedMcpCfg {
  wsUrl: string;
  token: string;
}

export interface SavedAgentConsoleUiPrefs {
  connCollapsed: boolean;
  guardrailsCollapsed: boolean;
  logAutoScroll: boolean;
}

export const DEFAULT_CONSOLE_UI_PREFS: SavedAgentConsoleUiPrefs = {
  connCollapsed: false,
  guardrailsCollapsed: true,
  logAutoScroll: true,
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    return fallback;
  }
}

export function shouldAutoCollapseConnectionConfig(cfg: Pick<SavedLlmCfg, 'baseUrl' | 'model'>): boolean {
  return Boolean(cfg.baseUrl.trim() && cfg.model.trim());
}

export function formatConnectionConfigSummary(
  cfg: Pick<SavedLlmCfg, 'model' | 'stepIntervalMs' | 'scenarioId'>
): string {
  const modelLabel = cfg.model.trim() || '未配置模型';
  const scenarioLabel = isBenchmarkScenarioId(cfg.scenarioId)
    ? (getBenchmarkScenario(cfg.scenarioId)?.name ?? cfg.scenarioId)
    : '自由沙盒';
  return `🔌 ${modelLabel} · ${cfg.stepIntervalMs}ms · ${scenarioLabel}`;
}

export function formatGuardrailsSummary(guardrails: SafetyGuardrails): string {
  const active: string[] = [];
  if (guardrails.pauseOnCombat) active.push('战斗');
  if (guardrails.pauseOnEvent) active.push('事件');
  if (guardrails.pauseOnDeath) active.push('死亡');
  active.push(`低血<${guardrails.minHpPct}%`);
  return `🛡️ 安全护栏：${active.join(' / ')}`;
}

export function filterAgentConsoleLogs(
  logs: readonly AgentLogEntry[],
  filter: AgentLogFilterKind
): AgentLogEntry[] {
  if (filter === 'all') return [...logs];
  if (filter === 'thought') return logs.filter((e) => e.level === 'thought');
  if (filter === 'action') return logs.filter((e) => e.level === 'action');
  return logs.filter(
    (e) =>
      e.level === 'error' ||
      e.level === 'guardrail' ||
      (e.level === 'action' && (e.card?.ok === false || e.message.includes('-> 失败：')))
  );
}

function formatLogClock(ts: number): string {
  try {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  } catch {
    return '--:--:--';
  }
}

export function buildExpandedModalCopyText(
  kind: AgentExpandedModalKind,
  params: {
    readonly notes: string;
    readonly logs: readonly AgentLogEntry[];
    readonly logFilter: AgentLogFilterKind;
    readonly skills: readonly AgentSkillRecord[];
  }
): string {
  if (kind === 'notes') {
    return params.notes;
  }
  if (kind === 'logs') {
    return filterAgentConsoleLogs(params.logs, params.logFilter)
      .map((e) => `[${formatLogClock(e.ts)}] [${e.level}] ${e.message}`)
      .join('\n');
  }
  return params.skills
    .map(
      (sk) =>
        `// === ${sk.name} (v${sk.version} · ✓${sk.successCount}/✗${sk.failCount}) ===\n// ${sk.description}\n${sk.code}`
    )
    .join('\n\n');
}

function AgentCompactStatusBadge({
  pill,
  surface,
}: {
  readonly pill: AgentPhaseStatusPill;
  readonly surface: 'inline' | 'modal';
}): React.ReactElement {
  const isWarn = pill.tone === 'warn';
  const isCooldown = pill.tone === 'cooldown';
  const isActive = pill.tone === 'active';
  return (
    <span
      data-agent-phase-pill={pill.kind}
      data-phase-pill-surface={surface}
      style={{
        fontSize: 10.5,
        padding: '2px 8px',
        borderRadius: 999,
        fontWeight: 700,
        whiteSpace: 'nowrap',
        background: isWarn
          ? 'rgba(217, 119, 6, 0.24)'
          : isCooldown
            ? 'rgba(30, 58, 138, 0.28)'
            : isActive
              ? 'rgba(20, 83, 45, 0.45)'
              : '#272420',
        border: `1px solid ${
          isWarn
            ? '#F59E0B'
            : isCooldown
              ? '#3B82F6'
              : isActive
                ? 'rgba(45, 212, 191, 0.55)'
                : '#3A342D'
        }`,
        color: isWarn
          ? '#FDE68A'
          : isCooldown
            ? '#BFDBFE'
            : isActive
              ? '#99F6E4'
              : '#A69C8E',
      }}
    >
      {pill.label}
    </span>
  );
}

function AgentHeartbeatBanner({
  banner,
  onCancelStep,
  compact = false,
  surface = 'modal',
}: {
  readonly banner: AgentPhaseBanner;
  readonly onCancelStep?: () => void;
  readonly compact?: boolean;
  readonly surface?: 'inline' | 'modal';
}): React.ReactElement | null {
  if (!banner.active) return null;
  const isWarn = banner.tone === 'warn';
  const isCooldown = banner.tone === 'cooldown';
  return (
    <div
      data-agent-heartbeat={banner.kind}
      data-heartbeat-surface={surface}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        padding: compact ? '4px 8px' : '6px 10px',
        borderRadius: 6,
        fontSize: compact ? 10.5 : 11.5,
        fontWeight: 600,
        background: isWarn
          ? 'rgba(217, 119, 6, 0.22)'
          : isCooldown
            ? 'rgba(30, 58, 138, 0.22)'
            : 'rgba(13, 148, 136, 0.20)',
        border: `1px solid ${
          isWarn ? '#F59E0B' : isCooldown ? '#3B82F6' : '#14B8A6'
        }`,
        color: isWarn ? '#FDE68A' : isCooldown ? '#BFDBFE' : '#99F6E4',
      }}
    >
      <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>{banner.label}</span>
      {banner.canCancelStep && onCancelStep && (
        <button
          type="button"
          onClick={onCancelStep}
          style={{
            padding: '2px 8px',
            borderRadius: 5,
            border: '1px solid #EF4444',
            background: '#7F1D1D',
            color: '#FECACA',
            fontSize: 10.5,
            fontWeight: 700,
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          取消本步
        </button>
      )}
    </div>
  );
}

export function AgentGamifiedLogCard({
  entry,
  rawExpanded,
  onToggleRaw,
  badgesExpanded = false,
  onToggleBadges,
  showClock = false,
}: {
  readonly entry: AgentLogEntry;
  readonly rawExpanded: boolean;
  readonly onToggleRaw: () => void;
  readonly badgesExpanded?: boolean;
  readonly onToggleBadges?: () => void;
  readonly showClock?: boolean;
}): React.ReactElement {
  const clockEl = showClock ? (
    <span
      data-log-clock="true"
      style={{ color: '#78716C', fontSize: 10.5, fontFamily: 'monospace', flexShrink: 0 }}
    >
      {formatLogClock(entry.ts)}
    </span>
  ) : null;

  if (entry.level === 'thought') {
    return (
      <div
        data-log-card="thought"
        style={{
          padding: '6px 8px',
          borderRadius: 6,
          borderLeft: '3px solid #3B82F6',
          background: 'rgba(30, 58, 138, 0.14)',
          display: 'flex',
          flexDirection: 'column',
          gap: 3,
        }}
      >
        <div data-log-card-header="thought" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          {clockEl}
          <span style={{ fontSize: 10.5, fontWeight: 700, color: '#93C5FD' }}>💭 思考</span>
        </div>
        <div style={{ fontSize: 11.5, lineHeight: 1.5, color: '#DBEAFE', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {entry.message}
        </div>
      </div>
    );
  }

  if (entry.level === 'action' && entry.card) {
    const card: AgentActionCardMeta = entry.card;
    const qp = card.queryPreview;
    const fullBadges = qp?.allBadges && qp.allBadges.length > qp.badges.length ? qp.allBadges : (qp?.badges ?? []);
    const canExpandBadges = Boolean(qp && qp.overflowCount > 0 && fullBadges.length > qp.badges.length);
    const visibleBadges = badgesExpanded && canExpandBadges ? fullBadges : (qp?.badges ?? []);
    return (
      <div
        data-log-card="action"
        style={{
          padding: '6px 8px',
          borderRadius: 7,
          background: card.ok ? '#181512' : 'rgba(127, 29, 29, 0.18)',
          border: `1px solid ${card.ok ? '#332D26' : 'rgba(239, 68, 68, 0.45)'}`,
          display: 'flex',
          flexDirection: 'column',
          gap: 5,
        }}
      >
        {/* Header Row: Left-aligned Clock + Icon + Game Action Title + Target + Status Pill + { } Raw JSON Toggle */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
          <div data-log-card-header="action" style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0, flexWrap: 'wrap' }}>
            {clockEl}
            <span style={{ fontSize: 12.5 }}>{card.icon}</span>
            <strong style={{ fontSize: 11.5, color: '#F2EDE4' }}>{card.title}</strong>
            {card.targetSummary && (
              <span
                style={{
                  fontSize: 10.5,
                  padding: '0.5px 6px',
                  borderRadius: 999,
                  background: '#25201B',
                  border: '1px solid #443B32',
                  color: '#FDE68A',
                  fontWeight: 600,
                }}
              >
                {card.targetSummary}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 700,
                padding: '1px 6px',
                borderRadius: 999,
                background: card.ok ? 'rgba(20, 83, 45, 0.42)' : 'rgba(127, 29, 29, 0.45)',
                border: `1px solid ${card.ok ? 'rgba(74, 222, 128, 0.4)' : 'rgba(248, 113, 113, 0.45)'}`,
                color: card.ok ? '#86EFAC' : '#FECACA',
                maxWidth: 220,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={card.statusLabel}
            >
              {card.statusLabel}
            </span>
            <button
              type="button"
              aria-label="切换原始 JSON"
              aria-expanded={rawExpanded}
              onClick={onToggleRaw}
              title="查看底层协议原始参数与返回 JSON"
              style={{
                padding: '1px 5px',
                borderRadius: 4,
                fontFamily: 'ui-monospace, Menlo, monospace',
                fontSize: 10,
                fontWeight: 700,
                cursor: 'pointer',
                background: rawExpanded ? '#3B2F23' : '#1E1A16',
                color: rawExpanded ? '#FDE68A' : '#A69C8E',
                border: `1px solid ${rawExpanded ? '#D97706' : '#3A332C'}`,
              }}
            >
              {'{ }'}
            </button>
          </div>
        </div>

        {/* Deduplicated Scratchpad Note Summary */}
        {card.notePreview && (
          <div
            style={{
              fontSize: 11,
              color: '#DDD6FE',
              background: 'rgba(76, 29, 149, 0.18)',
              border: '1px solid rgba(139, 92, 246, 0.30)',
              borderRadius: 5,
              padding: '4px 7px',
              lineHeight: 1.45,
            }}
          >
            {card.notePreview}
          </div>
        )}

        {/* Cold Query & Script Structured Game Badges */}
        {qp && (
          <div
            style={{
              background: '#12100E',
              border: '1px solid #2A2520',
              borderRadius: 5,
              padding: '5px 7px',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            <div style={{ fontSize: 10.5, fontWeight: 700, color: '#D6CEC2' }}>{qp.summaryLabel}</div>
            {visibleBadges.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                {visibleBadges.map((b, bIdx) => (
                  <span
                    key={`${b.label}-${bIdx}`}
                    data-query-badge="true"
                    style={{
                      fontSize: 10,
                      padding: '1px 6px',
                      borderRadius: 4,
                      background: b.highlight ? 'rgba(20, 83, 45, 0.35)' : '#1C1915',
                      border: `1px solid ${b.highlight ? 'rgba(74, 222, 128, 0.38)' : '#352E27'}`,
                      color: b.highlight ? '#86EFAC' : b.muted ? '#8A8073' : '#E7E0D4',
                      fontWeight: b.highlight ? 700 : 500,
                    }}
                  >
                    {b.label}
                  </span>
                ))}
                {qp.overflowCount > 0 &&
                  (canExpandBadges && onToggleBadges ? (
                    <button
                      type="button"
                      data-toggle-badges="true"
                      aria-expanded={badgesExpanded}
                      aria-label={badgesExpanded ? '收起全部条目' : `展开其余 ${qp.overflowCount} 项`}
                      onClick={onToggleBadges}
                      style={{
                        fontSize: 10,
                        padding: '1px 7px',
                        borderRadius: 999,
                        border: `1px solid ${badgesExpanded ? '#D97706' : '#4A4035'}`,
                        background: badgesExpanded ? '#3B2F23' : '#241F1B',
                        color: badgesExpanded ? '#FDE68A' : '#E7CBA9',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {badgesExpanded ? '收起 ▴' : `+${qp.overflowCount} 项`}
                    </button>
                  ) : (
                    !badgesExpanded && (
                      <span style={{ fontSize: 10, padding: '1px 5px', color: '#A69C8E' }}>
                        +{qp.overflowCount} 项
                      </span>
                    )
                  ))}
              </div>
            )}
            {qp.logLines && qp.logLines.length > 0 && (
              <div style={{ fontSize: 10, color: '#93C5FD', fontFamily: 'monospace' }}>
                {qp.logLines.join(' · ')}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Raw JSON Debug Payload */}
        {rawExpanded && (
          <pre
            data-raw-json="true"
            style={{
              margin: 0,
              padding: '6px 8px',
              borderRadius: 5,
              background: '#0C0A09',
              border: '1px solid #2C2722',
              color: '#A7F3D0',
              fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
              fontSize: 10,
              lineHeight: 1.45,
              maxHeight: 180,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-all',
            }}
          >
            {JSON.stringify(
              {
                tool: card.rawDebug.toolName,
                args: card.rawDebug.args,
                ok: card.rawDebug.ok,
                ...(card.rawDebug.errorCode ? { errorCode: card.rawDebug.errorCode } : {}),
                ...(card.rawDebug.errorReason ? { errorReason: card.rawDebug.errorReason } : {}),
                ...(card.rawDebug.data !== undefined ? { data: card.rawDebug.data } : {}),
              },
              null,
              2
            )}
          </pre>
        )}
      </div>
    );
  }

  // Guardrail / Error / Info / Plain fallback
  const isErr = entry.level === 'error' || (entry.level === 'action' && entry.message.includes('-> 失败：'));
  const isGuard = entry.level === 'guardrail';
  const prefixIcon = isErr ? '❌' : isGuard ? '🛡️' : entry.level === 'action' ? '🤖' : 'ℹ️';
  return (
    <div
      data-log-card={entry.level}
      style={{
        display: 'flex',
        alignItems: 'baseline',
        gap: 6,
        padding: '4px 7px',
        borderRadius: 6,
        background: isErr
          ? 'rgba(239, 68, 68, 0.12)'
          : isGuard
            ? 'rgba(245, 158, 11, 0.10)'
            : 'rgba(255, 255, 255, 0.025)',
        border: `1px solid ${
          isErr ? 'rgba(239, 68, 68, 0.35)' : isGuard ? 'rgba(245, 158, 11, 0.30)' : '#26221E'
        }`,
        color: isErr ? '#FCA5A5' : isGuard ? '#FDE68A' : '#D6CEC2',
        fontSize: 11.5,
        wordBreak: 'break-word',
      }}
    >
      {clockEl}
      <span style={{ flexShrink: 0 }}>{prefixIcon}</span>
      <span style={{ flex: 1, minWidth: 0, whiteSpace: 'pre-wrap' }}>{entry.message}</span>
    </div>
  );
}

export interface AgentConsoleProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly engine: GameEngine;
  readonly onToast: (msg: string) => void;
  readonly onActiveStateChange?: (active: boolean) => void;
  readonly onBenchmarkScenarioChange?: (benchmarkActive: boolean) => void;
  readonly saveReady?: boolean;
  readonly resetEpoch?: number;
  readonly memoryStorage?: KeyValueStoragePort | null;
  readonly initialMode?: AgentMode;
  readonly initialExpandedModal?: AgentExpandedModalKind | null;
  readonly initialNotes?: string;
  readonly initialSkills?: readonly AgentSkillRecord[];
  readonly initialLogs?: readonly AgentLogEntry[];
  readonly initialPhase?: AgentRunPhase;
  readonly initialExpandAllRawJson?: boolean;
  readonly initialExpandAllBadges?: boolean;
  readonly nowMsOverride?: number;
  readonly onCancelCurrentStep?: () => void;
}

export function AgentConsole({
  open,
  onClose,
  engine,
  onToast,
  onActiveStateChange,
  onBenchmarkScenarioChange,
  saveReady = true,
  resetEpoch = 0,
  memoryStorage,
  initialMode = 'rule',
  initialExpandedModal = null,
  initialNotes = '',
  initialSkills,
  initialLogs = [],
  initialPhase = { kind: 'idle' },
  initialExpandAllRawJson = false,
  initialExpandAllBadges = false,
  nowMsOverride,
  onCancelCurrentStep,
}: AgentConsoleProps): React.ReactElement | null {
  const [mode, setMode] = useState<AgentMode>(initialMode);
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
      toolProfile: 'compact',
      scenarioId: '',
      observationMode: 'numeric',
      hideExactEnemyHp: false,
      hideResourceRemaining: false,
      enableScripts: false,
      enableSkills: false,
    })
  );
  const [uiPrefs, setUiPrefs] = useState<SavedAgentConsoleUiPrefs>(() =>
    loadJson<SavedAgentConsoleUiPrefs>(STORAGE_KEY_CONSOLE_UI, DEFAULT_CONSOLE_UI_PREFS)
  );
  const [expandedModal, setExpandedModal] = useState<AgentExpandedModalKind | null>(initialExpandedModal);
  const [expandedLogFilter, setExpandedLogFilter] = useState<AgentLogFilterKind>('all');

  const hasExplicitTestInit = Boolean(initialNotes || (initialSkills && initialSkills.length > 0));
  const [initialBootMemory] = useState(() => {
    if (hasExplicitTestInit) {
      const st = engine.getState();
      return {
        notes: initialNotes,
        skills: [...(initialSkills ?? [])] as readonly AgentSkillRecord[],
        hydrated: saveReady,
        saveKey: saveReady ? `${st.seed}:${st.generation}` : null,
      };
    }
    if (saveReady) {
      const st = engine.getState();
      const rec = reconcileAgentMemoryWithWorld({ seed: st.seed, generation: st.generation }, memoryStorage);
      return {
        notes: rec.notes,
        skills: rec.skills,
        hydrated: true,
        saveKey: `${st.seed}:${st.generation}`,
      };
    }
    return {
      notes: '',
      skills: [] as readonly AgentSkillRecord[],
      hydrated: false,
      saveKey: null as string | null,
    };
  });

  const [llmRunning, setLlmRunning] = useState(false);
  const [agentNotes, setAgentNotes] = useState<string>(initialBootMemory.notes);
  const [agentSkills, setAgentSkills] = useState<readonly AgentSkillRecord[]>(initialBootMemory.skills);
  const [trajSummary, setTrajSummary] = useState<TrajectorySummary | null>(null);

  const latestNotesRef = useRef<string>(initialBootMemory.notes);
  const latestSkillsRef = useRef<readonly AgentSkillRecord[]>(initialBootMemory.skills);
  const saveReadyRef = useRef<boolean>(saveReady);
  saveReadyRef.current = saveReady;
  const memoryStorageRef = useRef<KeyValueStoragePort | null | undefined>(memoryStorage);
  memoryStorageRef.current = memoryStorage;
  const hasHydratedMemoryRef = useRef<boolean>(initialBootMemory.hydrated);
  const hydratedSaveKeyRef = useRef<string | null>(initialBootMemory.saveKey);
  const prevResetEpochRef = useRef<number>(resetEpoch);

  // Trajectory Replay Player state
  const [replayBundle, setReplayBundle] = useState<ParsedTrajectoryBundle | null>(null);
  const [replaySourceLabel, setReplaySourceLabel] = useState('');
  const [replayStepIdx, setReplayStepIdx] = useState(0); // 0 = initialSnapshot (if present) or step 1
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<1 | 2 | 4>(1);
  const preReplayBackupRef = useRef<WorldState | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const modalLogScrollRef = useRef<HTMLDivElement | null>(null);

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

  const guardrailsTouchedRef = useRef(false);
  const [guardrails, setGuardrails] = useState<SafetyGuardrails>(() =>
    initialMode === 'llm' ? DEFAULT_LLM_SAFETY_GUARDRAILS : DEFAULT_SAFETY_GUARDRAILS
  );
  const [logs, setLogs] = useState<AgentLogEntry[]>(() => [...initialLogs]);
  const [runPhase, setRunPhase] = useState<AgentRunPhase>(initialPhase);
  const [phaseClockMs, setPhaseClockMs] = useState<number>(() => nowMsOverride ?? Date.now());
  const [rawExpandedMap, setRawExpandedMap] = useState<Record<string, boolean>>({});
  const [badgesExpandedMap, setBadgesExpandedMap] = useState<Record<string, boolean>>({});

  const recentGameLogsRef = useRef<string[]>([]);
  const ruleTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const llmRunnerRef = useRef<LlmAgentRunner | null>(null);
  const bridgeClientRef = useRef<BrowserBridgeClient | null>(null);

  const pushLog = (level: AgentLogEntry['level'], message: string) => {
    setLogs((prev) => [...prev.slice(-249), { ts: Date.now(), level, message }]);
  };

  function persistBoundMemory(nextNotes: string, nextSkills: readonly AgentSkillRecord[]): void {
    latestNotesRef.current = nextNotes;
    latestSkillsRef.current = nextSkills;
    setAgentNotes(nextNotes);
    setAgentSkills(nextSkills);
    if (!saveReadyRef.current || !hasHydratedMemoryRef.current || preReplayBackupRef.current !== null) {
      return;
    }
    const st = engine.getState();
    hydratedSaveKeyRef.current = `${st.seed}:${st.generation}`;
    writePersistedAgentMemory(
      {
        seed: st.seed,
        generation: st.generation,
        notes: nextNotes,
        skills: nextSkills,
      },
      memoryStorageRef.current
    );
  }

  function wipeBoundMemoryForActiveSave(): void {
    const st = engine.getState();
    hydratedSaveKeyRef.current = `${st.seed}:${st.generation}`;
    latestNotesRef.current = '';
    latestSkillsRef.current = [];
    setAgentNotes('');
    setAgentSkills([]);
    clearPersistedAgentMemory(memoryStorageRef.current);
    llmRunnerRef.current?.clearNotes();
    llmRunnerRef.current?.clearSkills();
  }

  // Full PluginContext adapter bound directly to engine (including getState / loadState / getCatalog)
  const ctxRef = useRef({
    getViewModel: () => engine.getViewModel(),
    getState: () => engine.getState(),
    loadState: (s: WorldState) => engine.loadState(s),
    getCatalog: () => engine.getCatalog(),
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

  useEffect(() => {
    ruleHandleRef.current.plugin.mount(ctxRef.current);
    const unsub = engine.subscribe((vm, events, command) => {
      const formatted = formatEventsForAgentLogs(events, vm.nameLookup, vm, command);
      if (formatted.length > 0) {
        recentGameLogsRef.current.push(...formatted);
        if (recentGameLogsRef.current.length > 120) {
          recentGameLogsRef.current.splice(0, recentGameLogsRef.current.length - 120);
        }
      }
      if (saveReadyRef.current && hasHydratedMemoryRef.current && preReplayBackupRef.current === null) {
        const st = engine.getState();
        const nextKey = `${st.seed}:${vm.generation}`;
        if (hydratedSaveKeyRef.current !== null && nextKey !== hydratedSaveKeyRef.current) {
          wipeBoundMemoryForActiveSave();
        }
      }
    });
    return () => {
      unsub();
      stopRuleLoop();
      setReplayPlaying(false);
      llmRunnerRef.current?.emergencyStop();
      bridgeClientRef.current?.disconnect();
      ruleHandleRef.current.plugin.unmount();
    };
  }, [engine]);

  // Deferred boot hydration: wait until IndexedDB autosave.restore() completes before reconciling or writing Agent memory
  useEffect(() => {
    if (!saveReady || hasHydratedMemoryRef.current) return;
    const st = engine.getState();
    const rec = reconcileAgentMemoryWithWorld({ seed: st.seed, generation: st.generation }, memoryStorageRef.current);
    hydratedSaveKeyRef.current = `${st.seed}:${st.generation}`;
    hasHydratedMemoryRef.current = true;
    latestNotesRef.current = rec.notes;
    latestSkillsRef.current = rec.skills;
    setAgentNotes(rec.notes);
    setAgentSkills(rec.skills);
    if (llmRunnerRef.current) {
      llmRunnerRef.current.setNotes(rec.notes);
      llmRunnerRef.current.hydrateSkills(rec.skills);
    }
  }, [saveReady, engine]);

  // Explicit New Game / Reset Progress epoch wipe (prevents cross-run leakage even when resetting with the exact same seed)
  useEffect(() => {
    if (resetEpoch === prevResetEpochRef.current) return;
    prevResetEpochRef.current = resetEpoch;
    stopRuleLoop();
    setReplayPlaying(false);
    llmRunnerRef.current?.pause();
    llmRunnerRef.current?.clearTrajectory();
    wipeBoundMemoryForActiveSave();
  }, [resetEpoch, engine]);

  useEffect(() => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_LLM, JSON.stringify(llmCfg));
      }
    } catch {
      // ignore quota error
    }
  }, [llmCfg]);

  useEffect(() => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_MCP, JSON.stringify(mcpCfg));
      }
    } catch {
      // ignore quota error
    }
  }, [mcpCfg]);

  useEffect(() => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_CONSOLE_UI, JSON.stringify(uiPrefs));
      }
    } catch {
      // ignore quota error
    }
  }, [uiPrefs]);

  useEffect(() => {
    if (!expandedModal || typeof window === 'undefined') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        setExpandedModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expandedModal]);

  useEffect(() => {
    if (expandedModal === 'logs' && uiPrefs.logAutoScroll && modalLogScrollRef.current) {
      modalLogScrollRef.current.scrollTop = modalLogScrollRef.current.scrollHeight;
    }
  }, [logs.length, expandedModal, expandedLogFilter, uiPrefs.logAutoScroll]);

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
    onActiveStateChange?.(ruleRunning || llmRunning || replayPlaying || mcpStatus === 'connected');
  }, [ruleRunning, llmRunning, replayPlaying, mcpStatus, onActiveStateChange]);

  useEffect(() => {
    onBenchmarkScenarioChange?.(isBenchmarkScenarioId(llmCfg.scenarioId));
  }, [llmCfg.scenarioId, onBenchmarkScenarioChange]);

  useEffect(() => {
    if (guardrailsTouchedRef.current) return;
    setGuardrails(mode === 'llm' ? DEFAULT_LLM_SAFETY_GUARDRAILS : DEFAULT_SAFETY_GUARDRAILS);
  }, [mode]);

  useEffect(() => {
    if (nowMsOverride !== undefined || runPhase.kind === 'idle') return;
    setPhaseClockMs(Date.now());
    const id = setInterval(() => setPhaseClockMs(Date.now()), 150);
    return () => clearInterval(id);
  }, [runPhase, nowMsOverride]);

  // Auto-play timer for Trajectory Replay Player
  useEffect(() => {
    if (!replayPlaying || !replayBundle || replayBundle.entries.length === 0) return;
    const hasZero = Boolean(replayBundle.initialSnapshot);
    const maxFrame = hasZero ? replayBundle.entries.length : replayBundle.entries.length - 1;
    const intervalMs = Math.round(1100 / replaySpeed);
    const timer = setInterval(() => {
      setReplayStepIdx((prev) => {
        if (prev >= maxFrame) {
          setReplayPlaying(false);
          return prev;
        }
        const next = prev + 1;
        applyReplayFrame(replayBundle, next);
        return next;
      });
    }, intervalMs);
    return () => clearInterval(timer);
  }, [replayPlaying, replaySpeed, replayBundle]);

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

  function buildNormalizedLlmConfig() {
    return {
      ...llmCfg,
      systemPrompt: llmCfg.systemPrompt.trim() || undefined,
      maxSteps: llmCfg.maxSteps > 0 ? llmCfg.maxSteps : undefined,
      toolProfile: llmCfg.toolProfile ?? 'compact',
      scenarioId: isBenchmarkScenarioId(llmCfg.scenarioId) ? llmCfg.scenarioId : null,
      observationMode: llmCfg.observationMode ?? 'numeric',
      perturbation: {
        hideExactEnemyHp: Boolean(llmCfg.hideExactEnemyHp),
        hideResourceRemaining: Boolean(llmCfg.hideResourceRemaining),
      },
    };
  }

  function ensureLlmRunner(): LlmAgentRunner {
    const normalizedCfg = buildNormalizedLlmConfig();
    if (!llmRunnerRef.current) {
      llmRunnerRef.current = createLlmAgentRunner({
        ctx: ctxRef.current,
        config: normalizedCfg,
        guardrails,
        initialNotes: latestNotesRef.current,
        initialSkills: latestSkillsRef.current,
        getRecentLogs: () => recentGameLogsRef.current,
        onLog: (entry) => setLogs((prev) => [...prev.slice(-249), entry]),
        onPause: (reason) => onToast(`LLM 托管已暂停：${reason}`),
        onStatusChange: (running) => setLlmRunning(running),
        onPhaseChange: (phase) => setRunPhase(phase),
        onNotesChange: (nextNotes) => persistBoundMemory(nextNotes, latestSkillsRef.current),
        onSkillsChange: (nextSkills) => persistBoundMemory(latestNotesRef.current, nextSkills),
        onTrajectoryUpdate: (sum) => setTrajSummary(sum),
      });
    } else {
      llmRunnerRef.current.updateConfig(normalizedCfg);
      llmRunnerRef.current.updateGuardrails(guardrails);
    }
    return llmRunnerRef.current;
  }

  function handleLoadScenario(): void {
    if (!isBenchmarkScenarioId(llmCfg.scenarioId)) {
      onToast('请先选择一个内置基准考题');
      return;
    }
    stopRuleLoop();
    setReplayPlaying(false);
    llmRunnerRef.current?.pause();

    const spec = getBenchmarkScenario(llmCfg.scenarioId)!;
    const scenarioState = buildScenarioWorldState(spec.id, engine.getCatalog());
    hydratedSaveKeyRef.current = `${scenarioState.seed}:${scenarioState.generation}`;
    engine.loadState(scenarioState);
    recentGameLogsRef.current = [];

    setLlmCfg((prev) => ({
      ...prev,
      goal: spec.goal,
      maxSteps: spec.defaultMaxSteps,
    }));

    wipeBoundMemoryForActiveSave();
    const runner = ensureLlmRunner();
    runner.updateConfig({
      scenarioId: spec.id,
      goal: spec.goal,
      maxSteps: spec.defaultMaxSteps,
    });
    runner.clearTrajectory();
    runner.resetInitialSnapshot(scenarioState);
    setTrajSummary(runner.summarizeTrajectory());
    pushLog('info', `已加载基准考题 [${spec.name}]（Seed: ${spec.seed}，预算 ${spec.defaultMaxSteps} 步）`);
    onToast(`已加载考题：${spec.name}`);
  }

  function toggleLlmAuto(): void {
    setReplayPlaying(false);
    const runner = ensureLlmRunner();
    if (llmRunning) {
      runner.pause();
      pushLog('info', '已暂停直连 LLM 托管');
    } else {
      if (shouldAutoCollapseConnectionConfig(llmCfg)) {
        setUiPrefs((prev) => ({ ...prev, connCollapsed: true }));
      }
      runner.start();
    }
  }

  async function runLlmStepOnce(): Promise<void> {
    setReplayPlaying(false);
    const runner = ensureLlmRunner();
    await runner.stepOnce();
  }

  function handleCancelCurrentStep(): void {
    if (onCancelCurrentStep) {
      onCancelCurrentStep();
    }
    if (llmRunnerRef.current?.abortCurrentStep()) {
      onToast('已取消当前模型推理请求');
    }
  }

  function handleEmergencyStop(): void {
    stopRuleLoop();
    setReplayPlaying(false);
    llmRunnerRef.current?.emergencyStop();
    setRunPhase({ kind: 'idle' });
    setHumanPaused(true);
    onToast('已急停所有 Agent 并切换为人工接管');
  }

  function handleClearApiKey(): void {
    setLlmCfg((prev) => ({ ...prev, apiKey: '' }));
    pushLog('info', '已清除本地保存的 API Key');
    onToast('已清除 API Key');
  }

  function handleCopyExpandedText(): void {
    if (!expandedModal) return;
    const text = buildExpandedModalCopyText(expandedModal, {
      notes: agentNotes,
      logs,
      logFilter: expandedLogFilter,
      skills: agentSkills,
    });
    if (!text.trim()) {
      onToast('当前内容为空，无需复制');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(
        () => onToast('已复制全文到剪贴板'),
        () => onToast('复制失败，请手动选中文本复制')
      );
    } else {
      onToast('当前环境不支持剪贴板写入');
    }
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

  // Trajectory Replay Player helpers
  function applyReplayFrame(bundle: ParsedTrajectoryBundle, frameIdx: number): void {
    const hasZero = Boolean(bundle.initialSnapshot);
    if (hasZero && frameIdx === 0 && bundle.initialSnapshot) {
      engine.loadState(cloneWorldState(bundle.initialSnapshot));
      return;
    }
    const entryIdx = hasZero ? frameIdx - 1 : frameIdx;
    const entry: TrajectoryEntry | undefined = bundle.entries[entryIdx];
    if (entry?.snapshot) {
      engine.loadState(cloneWorldState(entry.snapshot));
    }
  }

  function loadBundleIntoReplay(bundle: ParsedTrajectoryBundle, label: string): void {
    if (bundle.entries.length === 0) {
      onToast('轨迹文件中没有可回放的步骤记录');
      return;
    }
    stopRuleLoop();
    llmRunnerRef.current?.pause();
    setReplayPlaying(false);
    if (!preReplayBackupRef.current) {
      preReplayBackupRef.current = cloneWorldState(engine.getState());
    }
    setReplayBundle(bundle);
    setReplaySourceLabel(label);
    setReplayStepIdx(0);
    applyReplayFrame(bundle, 0);
    setMode('replay');
    pushLog('info', `已载入轨迹回放：${label}（共 ${bundle.entries.length} 步）`);
  }

  function handleLoadCurrentSessionReplay(): void {
    const jsonl = llmRunnerRef.current?.exportTrajectoryJsonl() ?? '';
    if (!jsonl.trim()) {
      onToast('当前会话尚无已执行轨迹，请先运行几步或导入 .jsonl 文件');
      return;
    }
    const bundle = parseTrajectoryJsonl(jsonl);
    loadBundleIntoReplay(bundle, `当前会话 (${bundle.entries.length} 步)`);
  }

  function handleImportJsonlFile(e: React.ChangeEvent<HTMLInputElement>): void {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result ?? '');
        const bundle = parseTrajectoryJsonl(text);
        loadBundleIntoReplay(bundle, file.name);
        onToast(`已载入轨迹文件：${file.name}`);
      } catch (err) {
        onToast(`解析 JSONL 失败：${err instanceof Error ? err.message : String(err)}`);
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  function handleForkFromCurrentReplayFrame(): void {
    if (!replayBundle) return;
    setReplayPlaying(false);
    const hasZero = Boolean(replayBundle.initialSnapshot);
    const currentEntry = hasZero
      ? (replayStepIdx === 0 ? undefined : replayBundle.entries[replayStepIdx - 1])
      : replayBundle.entries[replayStepIdx];
    const targetSnap = hasZero && replayStepIdx === 0
      ? replayBundle.initialSnapshot
      : currentEntry?.snapshot;

    if (!targetSnap) {
      onToast('该轨迹帧未包含完整引擎快照，无法直接分叉状态');
      return;
    }

    engine.loadState(cloneWorldState(targetSnap));
    preReplayBackupRef.current = null;
    hydratedSaveKeyRef.current = `${targetSnap.seed}:${targetSnap.generation}`;
    const stepNum = currentEntry?.step ?? 0;

    // Sync runner to forked state, notes & Voyager skills and persist as active save memory
    const runner = ensureLlmRunner();
    if (replaySourceLabel.startsWith('当前会话') && runner.forkFromStep(stepNum)) {
      persistBoundMemory(runner.getNotes(), runner.getSkills());
      pushLog('info', `已从当前会话第 ${stepNum} 步回滚分叉，可人工接管或换参数继续跑`);
    } else {
      runner.clearTrajectory();
      runner.resetInitialSnapshot(targetSnap);
      const restoredNotes = currentEntry?.notes ?? '';
      const restoredSkills = replayBundle.skills ?? [];
      latestNotesRef.current = restoredNotes;
      latestSkillsRef.current = restoredSkills;
      runner.setNotes(restoredNotes);
      runner.hydrateSkills(restoredSkills);
      persistBoundMemory(restoredNotes, restoredSkills);
      pushLog('info', `已从回放第 ${stepNum} 步分叉接管（Seed: ${targetSnap.seed}，第 ${targetSnap.time.day} 日）`);
    }
    setMode('llm');
    onToast(`已从第 ${stepNum} 步分叉接管！可直接游玩或切换模型继续运行`);
  }

  function handleRestorePreReplayState(): void {
    setReplayPlaying(false);
    if (preReplayBackupRef.current) {
      engine.loadState(cloneWorldState(preReplayBackupRef.current));
      preReplayBackupRef.current = null;
      onToast('已恢复回放前的游戏进度');
    }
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

  const toolStats = estimateToolProfileStats({
    toolProfile: llmCfg.toolProfile ?? 'compact',
    enableScripts: llmCfg.enableScripts,
    enableSkills: llmCfg.enableSkills,
  });

  const activeScenarioEval = isBenchmarkScenarioId(llmCfg.scenarioId)
    ? evaluateScenario(llmCfg.scenarioId, engine.getViewModel())
    : null;

  // Replay frame projection
  const hasReplayZero = Boolean(replayBundle?.initialSnapshot);
  const maxReplayFrame = replayBundle
    ? (hasReplayZero ? replayBundle.entries.length : Math.max(0, replayBundle.entries.length - 1))
    : 0;
  const activeReplayEntry: TrajectoryEntry | undefined = replayBundle
    ? (hasReplayZero
        ? (replayStepIdx === 0 ? undefined : replayBundle.entries[replayStepIdx - 1])
        : replayBundle.entries[replayStepIdx])
    : undefined;
  const replaySummary: TrajectorySummary | null = replayBundle
    ? summarizeTrajectory(
        replayBundle.entries,
        engine.getViewModel(),
        replayBundle.entries[replayBundle.entries.length - 1]?.notes ?? '',
        replayBundle.skills.length,
        replayBundle.runMetadata
      )
    : null;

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

  const expandBtnStyle: React.CSSProperties = {
    background: '#1E1A16',
    border: '1px solid #3E372F',
    borderRadius: 4,
    color: '#D6CEC2',
    fontSize: 10.5,
    padding: '1px 6px',
    cursor: 'pointer',
  };

  const inlineNotesMaxHeight = uiPrefs.connCollapsed ? 148 : 96;
  const inlineLogsMaxHeight =
    mode === 'llm'
      ? (uiPrefs.connCollapsed && uiPrefs.guardrailsCollapsed ? 250 : 185)
      : (uiPrefs.guardrailsCollapsed ? 230 : 170);

  const filteredModalLogs = filterAgentConsoleLogs(logs, expandedLogFilter);
  const effectiveNowMs = nowMsOverride ?? phaseClockMs;
  const phaseBanner = describeAgentRunPhase(runPhase, effectiveNowMs);
  const compactPhasePill: AgentPhaseStatusPill = replayPlaying
    ? { kind: 'idle', tone: 'active', label: '● 回放中' }
    : mcpStatus === 'connected' && !phaseBanner.active
      ? { kind: 'idle', tone: humanPaused ? 'warn' : 'active', label: humanPaused ? '● MCP 已暂停' : '● MCP 已连' }
      : describeCompactPhasePill(runPhase, effectiveNowMs, ruleRunning || llmRunning);
  const isRawJsonOpen = (key: string): boolean => rawExpandedMap[key] ?? initialExpandAllRawJson;
  const toggleRawJson = (key: string): void =>
    setRawExpandedMap((prev) => ({ ...prev, [key]: !(prev[key] ?? initialExpandAllRawJson) }));
  const isBadgesOpen = (key: string): boolean => badgesExpandedMap[key] ?? initialExpandAllBadges;
  const toggleBadges = (key: string): void =>
    setBadgesExpandedMap((prev) => ({ ...prev, [key]: !(prev[key] ?? initialExpandAllBadges) }));


  return (
    <>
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
            <AgentCompactStatusBadge pill={compactPhasePill} surface="inline" />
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
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4, padding: '8px 12px', borderBottom: '1px solid #2E2924', flexShrink: 0 }}>
          {([
            ['rule', '本地规则'],
            ['llm', '直连 LLM'],
            ['replay', '轨迹回放'],
            ['mcp', '外部 MCP'],
          ] as const).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              style={{
                padding: '5px 3px',
                fontSize: 11,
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
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 9 }}>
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
              {/* Collapsible Connection & Benchmark Scenario Configuration */}
              <div
                data-section="connection-config"
                style={{ background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '6px 8px' }}
              >
                <button
                  type="button"
                  aria-expanded={!uiPrefs.connCollapsed}
                  aria-label="切换连接与考题配置折叠"
                  onClick={() => setUiPrefs((p) => ({ ...p, connCollapsed: !p.connCollapsed }))}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    background: 'transparent',
                    border: 'none',
                    padding: 0,
                    color: '#E7E0D4',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {uiPrefs.connCollapsed ? formatConnectionConfigSummary(llmCfg) : '🔌 连接与考题配置'}
                  </span>
                  <span style={{ color: '#A69C8E', fontSize: 10.5, flexShrink: 0 }}>
                    {uiPrefs.connCollapsed ? '展开 ▾' : '收起 ▴'}
                  </span>
                </button>

                {uiPrefs.connCollapsed && activeScenarioEval && (
                  <div style={{ fontSize: 10, marginTop: 4, color: activeScenarioEval.passed ? '#4ADE80' : '#C4BCB0' }}>
                    判定：{activeScenarioEval.progressSummary}
                  </div>
                )}

                {!uiPrefs.connCollapsed && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: 7, paddingTop: 6, borderTop: '1px solid #26221E' }}>
                    <div>
                      <div style={{ fontSize: 10.5, color: '#FDE68A', fontWeight: 600, marginBottom: 4 }}>🎯 Playground 基准考题包</div>
                      <div style={{ display: 'flex', gap: 5 }}>
                        <select
                          aria-label="基准考题选择"
                          value={llmCfg.scenarioId}
                          onChange={(e) => setLlmCfg((p) => ({ ...p, scenarioId: e.target.value }))}
                          style={{ ...inputStyle, flex: 1 }}
                        >
                          <option value="">自由沙盒（当前存档进度）</option>
                          {BENCHMARK_SCENARIOS.map((sc) => (
                            <option key={sc.id} value={sc.id}>
                              {sc.name} ({sc.defaultMaxSteps}步)
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!isBenchmarkScenarioId(llmCfg.scenarioId)}
                          onClick={handleLoadScenario}
                          style={{
                            padding: '4px 8px',
                            background: isBenchmarkScenarioId(llmCfg.scenarioId) ? '#1E3A8A' : '#221E1A',
                            color: isBenchmarkScenarioId(llmCfg.scenarioId) ? '#BFDBFE' : '#6E665C',
                            border: '1px solid #3B82F6',
                            borderRadius: 6,
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: isBenchmarkScenarioId(llmCfg.scenarioId) ? 'pointer' : 'not-allowed',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          加载开局
                        </button>
                      </div>
                      {activeScenarioEval && (
                        <div style={{ fontSize: 10, marginTop: 4, color: activeScenarioEval.passed ? '#4ADE80' : '#C4BCB0' }}>
                          判定：{activeScenarioEval.progressSummary}
                        </div>
                      )}
                    </div>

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
                  </div>
                )}
              </div>

              <label style={{ fontSize: 11, color: '#A69C8E' }}>
                自然语言目标
                <textarea rows={2} value={llmCfg.goal} onChange={(e) => setLlmCfg((p) => ({ ...p, goal: e.target.value }))} style={{ ...inputStyle, marginTop: 3, resize: 'vertical' }} />
              </label>
              <details style={{ background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '5px 8px' }}>
                <summary style={{ cursor: 'pointer', fontSize: 11, fontWeight: 600, color: '#D6CEC2', userSelect: 'none' }}>
                  实验参数（工具面 / 观察粒度 / 扰动 / 脚本）
                </summary>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                  <label style={{ fontSize: 10.5, color: '#A69C8E' }}>
                    工具面模式（Tool Profile）
                    <select
                      value={llmCfg.toolProfile ?? 'compact'}
                      onChange={(e) => setLlmCfg((p) => ({ ...p, toolProfile: e.target.value as ToolProfile }))}
                      style={{ ...inputStyle, marginTop: 3 }}
                    >
                      <option value="compact">精简聚合 (9 工具，推荐)</option>
                      <option value="granular">全量细粒度 (49 工具)</option>
                      <option value="codeact">极简 CodeAct (仅脚本)</option>
                    </select>
                  </label>
                  <div style={{ fontSize: 10, color: '#2DD4BF', background: '#100E0C', border: '1px solid #26221E', borderRadius: 5, padding: '3px 6px' }}>
                    当前工具数 <strong>{toolStats.toolCount}</strong> · 约 <strong>{toolStats.schemaChars}</strong> 字符 / ~<strong>{toolStats.estimatedTokens}</strong> tokens
                  </div>
                  <label style={{ fontSize: 10.5, color: '#A69C8E' }}>
                    观察粒度（Observation Mode）
                    <select
                      value={llmCfg.observationMode ?? 'numeric'}
                      onChange={(e) => setLlmCfg((p) => ({ ...p, observationMode: e.target.value as ObservationMode }))}
                      style={{ ...inputStyle, marginTop: 3 }}
                    >
                      <option value="numeric">精确数值 (numeric · 默认原版纯净)</option>
                      <option value="narrative">自然语言模糊感知 (narrative)</option>
                    </select>
                  </label>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 10.5, color: '#D6CEC2' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(llmCfg.hideExactEnemyHp)}
                        onChange={(e) => setLlmCfg((p) => ({ ...p, hideExactEnemyHp: e.target.checked }))}
                      />
                      隐藏敌人精确血量
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(llmCfg.hideResourceRemaining)}
                        onChange={(e) => setLlmCfg((p) => ({ ...p, hideResourceRemaining: e.target.checked }))}
                      />
                      隐藏资源精确余量
                    </label>
                  </div>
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
                    <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: llmCfg.toolProfile === 'codeact' ? 'not-allowed' : 'pointer', opacity: llmCfg.toolProfile === 'codeact' ? 0.75 : 1 }}>
                      <input
                        type="checkbox"
                        checked={llmCfg.toolProfile === 'codeact' ? true : llmCfg.enableScripts}
                        disabled={llmCfg.toolProfile === 'codeact'}
                        onChange={(e) => setLlmCfg((p) => ({ ...p, enableScripts: e.target.checked }))}
                      />
                      启用脚本编排 (run_script{llmCfg.toolProfile === 'codeact' ? ' · 自动' : ''})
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

              {/* Live Lab Metrics + Replay / Export JSONL */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '6px 8px', fontSize: 10.5 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ color: '#A69C8E' }}>
                    步数 <strong style={{ color: '#FDE68A' }}>{trajSummary?.totalSteps ?? 0}</strong> · Token{' '}
                    <strong style={{ color: '#2DD4BF' }}>{trajSummary?.totalTokens ?? 0}</strong> · 推进分{' '}
                    <strong style={{ color: '#C4B5FD' }}>{trajSummary?.progressionScore ?? 0}</strong>
                  </span>
                </div>
                {trajSummary && trajSummary.totalSteps > 0 && (
                  <div style={{ fontSize: 10, color: '#9CA3AF', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <span>有效率 <strong style={{ color: '#4ADE80' }}>{Math.round(trajSummary.validActionRate * 100)}%</strong></span>
                    <span>空转率 <strong style={{ color: trajSummary.loopRatio > 0.3 ? '#FCA5A5' : '#D6CEC2' }}>{Math.round(trajSummary.loopRatio * 100)}%</strong></span>
                    {trajSummary.failureTags.length > 0 && (
                      <span style={{ color: '#FCA5A5' }}>归因: {trajSummary.failureTags.join(', ')}</span>
                    )}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 5, marginTop: 2 }}>
                  <button
                    type="button"
                    onClick={handleLoadCurrentSessionReplay}
                    style={{ flex: 1, padding: '3px 6px', background: '#1E293B', color: '#93C5FD', border: '1px solid #334155', borderRadius: 5, fontSize: 10.5, fontWeight: 600, cursor: 'pointer' }}
                  >
                    🎬 回放/分叉当前轨迹
                  </button>
                  <button
                    type="button"
                    onClick={handleExportTrajectory}
                    style={{ flex: 1, padding: '3px 6px', background: '#26201B', color: '#FDE68A', border: '1px solid #574636', borderRadius: 5, fontSize: 10.5, fontWeight: 600, cursor: 'pointer' }}
                  >
                    导出轨迹 JSONL
                  </button>
                </div>
              </div>

              {/* Model Self-Managed Scratchpad Notes */}
              <div style={{ background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '6px 8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: '#C4B5FD' }}>📝 模型笔记（Scratchpad）</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      aria-label="放大模型笔记"
                      onClick={() => setExpandedModal('notes')}
                      style={expandBtnStyle}
                    >
                      ⛶ 放大
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        latestNotesRef.current = '';
                        llmRunnerRef.current?.clearNotes();
                        persistBoundMemory('', latestSkillsRef.current);
                      }}
                      style={{ background: 'transparent', border: 'none', color: '#8A8073', fontSize: 10.5, cursor: 'pointer' }}
                    >
                      清空
                    </button>
                  </div>
                </div>
                <div style={{ maxHeight: inlineNotesMaxHeight, overflowY: 'auto', fontSize: 10.5, color: agentNotes ? '#E7E0D4' : '#6E665C', whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>
                  {agentNotes || '模型尚未写入笔记（可由模型自主调用 update_notes 维护长期计划与红线）'}
                </div>
              </div>

              {llmCfg.enableSkills && (
                <div style={{ background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '6px 8px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <span style={{ fontSize: 11, fontWeight: 600, color: '#2DD4BF' }}>🧩 模型技能库（{agentSkills.length}）</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <button
                        type="button"
                        aria-label="放大模型技能库"
                        onClick={() => setExpandedModal('skills')}
                        style={expandBtnStyle}
                      >
                        ⛶ 放大
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          latestSkillsRef.current = [];
                          llmRunnerRef.current?.clearSkills();
                          persistBoundMemory(latestNotesRef.current, []);
                        }}
                        style={{ background: 'transparent', border: 'none', color: '#8A8073', fontSize: 10.5, cursor: 'pointer' }}
                      >
                        清空
                      </button>
                    </div>
                  </div>
                  {agentSkills.length === 0 ? (
                    <div style={{ fontSize: 10.5, color: '#6E665C' }}>尚无已保存技能（模型可通过 save_skill 沉淀可复用脚本）</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 135, overflowY: 'auto' }}>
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

          {mode === 'replay' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <input
                ref={fileInputRef}
                type="file"
                accept=".jsonl,.ndjson,.txt,application/json"
                onChange={handleImportJsonlFile}
                style={{ display: 'none' }}
              />
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  style={{ flex: 1, padding: '6px 8px', background: '#1E3A8A', color: '#DBEAFE', border: '1px solid #3B82F6', borderRadius: 6, fontSize: 11.5, fontWeight: 600, cursor: 'pointer' }}
                >
                  📂 导入 .jsonl 轨迹
                </button>
                <button
                  type="button"
                  onClick={handleLoadCurrentSessionReplay}
                  style={{ flex: 1, padding: '6px 8px', background: '#2A2520', color: '#F2EDE4', border: '1px solid #443C33', borderRadius: 6, fontSize: 11.5, cursor: 'pointer' }}
                >
                  载入当前会话
                </button>
              </div>

              {!replayBundle ? (
                <div style={{ fontSize: 11, color: '#A69C8E', background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '10px 8px', lineHeight: 1.5 }}>
                  导入任意 <code style={{ color: '#FDE68A' }}>agent-bench</code> 或网页导出的 <code style={{ color: '#2DD4BF' }}>.jsonl</code> 轨迹文件，无需调用 LLM 即可在 2D 画面上逐帧回放思考、动作与场景变化，并支持在任意历史步一键分叉接管。
                </div>
              ) : (
                <>
                  <div style={{ background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '7px 8px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
                      <strong style={{ color: '#FDE68A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 210 }}>
                        🎞️ {replaySourceLabel}
                      </strong>
                      <span style={{ color: '#2DD4BF', fontWeight: 700 }}>
                        帧 {replayStepIdx} / {maxReplayFrame}
                      </span>
                    </div>

                    <input
                      aria-label="回放进度条"
                      type="range"
                      min={0}
                      max={maxReplayFrame}
                      value={replayStepIdx}
                      onChange={(e) => {
                        setReplayPlaying(false);
                        const next = Number(e.target.value);
                        setReplayStepIdx(next);
                        applyReplayFrame(replayBundle, next);
                      }}
                      style={{ width: '100%', cursor: 'pointer' }}
                    />

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          disabled={replayStepIdx <= 0}
                          onClick={() => {
                            setReplayPlaying(false);
                            const next = Math.max(0, replayStepIdx - 1);
                            setReplayStepIdx(next);
                            applyReplayFrame(replayBundle, next);
                          }}
                          style={{ padding: '4px 8px', background: '#26211C', color: '#F2EDE4', border: '1px solid #443C33', borderRadius: 5, fontSize: 11, cursor: replayStepIdx <= 0 ? 'not-allowed' : 'pointer' }}
                        >
                          ⏮ 上一步
                        </button>
                        <button
                          type="button"
                          onClick={() => setReplayPlaying((p) => !p)}
                          style={{ padding: '4px 10px', background: replayPlaying ? '#B45309' : '#15803D', color: '#fff', border: 'none', borderRadius: 5, fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                        >
                          {replayPlaying ? '⏸ 暂停' : '▶ 播放'}
                        </button>
                        <button
                          type="button"
                          disabled={replayStepIdx >= maxReplayFrame}
                          onClick={() => {
                            setReplayPlaying(false);
                            const next = Math.min(maxReplayFrame, replayStepIdx + 1);
                            setReplayStepIdx(next);
                            applyReplayFrame(replayBundle, next);
                          }}
                          style={{ padding: '4px 8px', background: '#26211C', color: '#F2EDE4', border: '1px solid #443C33', borderRadius: 5, fontSize: 11, cursor: replayStepIdx >= maxReplayFrame ? 'not-allowed' : 'pointer' }}
                        >
                          下一步 ⏭
                        </button>
                      </div>

                      <div style={{ display: 'flex', gap: 3 }}>
                        {([1, 2, 4] as const).map((spd) => (
                          <button
                            key={spd}
                            type="button"
                            onClick={() => setReplaySpeed(spd)}
                            style={{
                              padding: '3px 6px',
                              fontSize: 10.5,
                              fontWeight: 700,
                              borderRadius: 4,
                              cursor: 'pointer',
                              background: replaySpeed === spd ? '#D95D24' : '#1D1916',
                              color: replaySpeed === spd ? '#fff' : '#A69C8E',
                              border: '1px solid #36312B',
                            }}
                          >
                            {spd}x
                          </button>
                        ))}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 5, marginTop: 2 }}>
                      <button
                        type="button"
                        onClick={handleForkFromCurrentReplayFrame}
                        style={{ flex: 1, padding: '5px 8px', background: '#4C1D95', color: '#EDE9FE', border: '1px solid #7C3AED', borderRadius: 6, fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                      >
                        🔀 从此步分叉接管
                      </button>
                      {preReplayBackupRef.current && (
                        <button
                          type="button"
                          onClick={handleRestorePreReplayState}
                          style={{ padding: '5px 8px', background: '#26211C', color: '#A69C8E', border: '1px solid #3E372F', borderRadius: 6, fontSize: 10.5, cursor: 'pointer' }}
                        >
                          还原原档
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Active Frame Inspector */}
                  <div style={{ background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '7px 8px', fontSize: 10.5, display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {!activeReplayEntry ? (
                      <div style={{ color: '#93C5FD' }}>
                        <strong>初始状态（Step 0）</strong> — 尚未执行动作，点击「下一步」或「播放」观察模型决策轨迹。
                      </div>
                    ) : (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#FDE68A', fontWeight: 600 }}>
                          <span>
                            Step {activeReplayEntry.step} · 第 {activeReplayEntry.gameDay} 日 {activeReplayEntry.hour}:00 ({activeReplayEntry.season})
                          </span>
                          <span style={{ color: activeReplayEntry.ok ? '#4ADE80' : '#F87171' }}>
                            {activeReplayEntry.ok ? '✓ 成功' : `✗ ${activeReplayEntry.errorReason ?? '失败'}`}
                          </span>
                        </div>
                        <div style={{ color: '#93C5FD', lineHeight: 1.4 }}>
                          💭 思考：{activeReplayEntry.thought}
                        </div>
                        <div style={{ fontFamily: 'monospace', fontSize: 10, background: '#0E0C0A', padding: '4px 6px', borderRadius: 4, color: '#86EFAC', wordBreak: 'break-all' }}>
                          {activeReplayEntry.toolCalls && activeReplayEntry.toolCalls.length > 1
                            ? activeReplayEntry.toolCalls.map((tc) => `🔧 ${tc.name}(${JSON.stringify(tc.args)}) [${tc.ok ? '✓' : (tc.errorCode ?? '✗')}]`).join(' · ')
                            : `🔧 ${activeReplayEntry.toolName ?? 'none'}(${JSON.stringify(activeReplayEntry.toolArgs)})`}
                        </div>
                        {activeReplayEntry.toolResultData !== undefined && (
                          <div style={{ fontFamily: 'monospace', fontSize: 9.5, background: '#100E0C', padding: '4px 6px', borderRadius: 4, color: '#FDE68A', maxHeight: 72, overflowY: 'auto', wordBreak: 'break-all' }}>
                            📦 返回数据：{JSON.stringify(activeReplayEntry.toolResultData)}
                          </div>
                        )}
                        {activeReplayEntry.notes && (
                          <div style={{ color: '#C4B5FD', fontSize: 10, whiteSpace: 'pre-wrap', maxHeight: 56, overflowY: 'auto' }}>
                            📝 笔记：{activeReplayEntry.notes}
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* Trajectory Multi-Dimensional Evaluation Summary */}
                  {replaySummary && (
                    <div style={{ background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '6px 8px', fontSize: 10, color: '#C4BCB0', display: 'flex', flexDirection: 'column', gap: 3 }}>
                      <div style={{ fontWeight: 700, color: '#D6CEC2' }}>📊 轨迹客观评测摘要</div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        <span>推进分 <strong style={{ color: '#FDE68A' }}>{replaySummary.progressionScore}</strong></span>
                        <span>有效率 <strong style={{ color: '#4ADE80' }}>{Math.round(replaySummary.validActionRate * 100)}%</strong></span>
                        <span>空转率 <strong style={{ color: '#93C5FD' }}>{Math.round(replaySummary.loopRatio * 100)}%</strong></span>
                        <span>日均Tok <strong style={{ color: '#2DD4BF' }}>{replaySummary.tokensPerSurvivedDay}</strong></span>
                      </div>
                      {replaySummary.scenarioProgress && (
                        <div style={{ color: replaySummary.scenarioPassed ? '#4ADE80' : '#FBBF24' }}>
                          考题：{replaySummary.scenarioProgress}
                        </div>
                      )}
                      {replaySummary.failureTags.length > 0 && (
                        <div style={{ color: '#FCA5A5' }}>
                          失败归因：{replaySummary.failureTags.join(' · ')}
                        </div>
                      )}
                    </div>
                  )}
                </>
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

          {/* Collapsible Safety Guardrails (Collapsed by default) */}
          <div
            data-section="safety-guardrails"
            style={{ background: '#141210', border: '1px solid #2C2824', borderRadius: 6, padding: '6px 8px' }}
          >
            <button
              type="button"
              aria-expanded={!uiPrefs.guardrailsCollapsed}
              aria-label="切换安全护栏折叠"
              onClick={() => setUiPrefs((p) => ({ ...p, guardrailsCollapsed: !p.guardrailsCollapsed }))}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
                background: 'transparent',
                border: 'none',
                padding: 0,
                color: '#D6CEC2',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {formatGuardrailsSummary(guardrails)}
              </span>
              <span style={{ color: '#A69C8E', fontSize: 10.5, flexShrink: 0 }}>
                {uiPrefs.guardrailsCollapsed ? '展开 ▾' : '收起 ▴'}
              </span>
            </button>

            {!uiPrefs.guardrailsCollapsed && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, fontSize: 11, marginTop: 7, paddingTop: 6, borderTop: '1px solid #26221E' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                  <input type="checkbox" checked={guardrails.pauseOnCombat} onChange={(e) => { guardrailsTouchedRef.current = true; setGuardrails((g) => ({ ...g, pauseOnCombat: e.target.checked })); }} />
                  进入战斗暂停
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                  <input type="checkbox" checked={guardrails.pauseOnEvent} onChange={(e) => { guardrailsTouchedRef.current = true; setGuardrails((g) => ({ ...g, pauseOnEvent: e.target.checked })); }} />
                  事件弹窗暂停
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                  <input type="checkbox" checked={guardrails.pauseOnDeath} onChange={(e) => { guardrailsTouchedRef.current = true; setGuardrails((g) => ({ ...g, pauseOnDeath: e.target.checked })); }} />
                  死亡暂停
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  低血&lt;
                  <input
                    type="number"
                    min={5}
                    max={95}
                    value={guardrails.minHpPct}
                    onChange={(e) => { guardrailsTouchedRef.current = true; setGuardrails((g) => ({ ...g, minHpPct: Math.max(5, Math.min(95, Number(e.target.value) || 35)) })); }}
                    style={{ width: 42, background: '#100E0C', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 4, padding: '1px 4px', fontSize: 11 }}
                  />
                  %
                </label>
              </div>
            )}
          </div>

          {/* Live Thought & Action Log Stream */}
          <div style={{ borderTop: '1px solid #2E2924', paddingTop: 7 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
              <span style={{ fontSize: 11.5, color: '#D6CEC2', fontWeight: 600 }}>实时思考与指令日志</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  aria-label="放大实时思考与指令日志"
                  onClick={() => setExpandedModal('logs')}
                  style={expandBtnStyle}
                >
                  ⛶ 放大
                </button>
                <button type="button" onClick={() => setLogs([])} style={{ background: 'transparent', border: 'none', color: '#8A8073', fontSize: 11, cursor: 'pointer' }}>
                  清空
                </button>
              </div>
            </div>
            <div
              data-log-stream="inline"
              style={{ maxHeight: inlineLogsMaxHeight, overflowY: 'auto', background: '#12100E', border: '1px solid #2C2824', borderRadius: 6, padding: 6, fontSize: 11, display: 'flex', flexDirection: 'column', gap: 5 }}
            >
              {logs.length === 0 && !phaseBanner.active ? (
                <span style={{ color: '#6E665C' }}>暂无日志，点击启动或单步执行开始…</span>
              ) : (
                logs.map((entry, idx) => {
                  const rawKey = `inline-${entry.ts}-${idx}`;
                  return (
                    <AgentGamifiedLogCard
                      key={rawKey}
                      entry={entry}
                      rawExpanded={isRawJsonOpen(rawKey)}
                      onToggleRaw={() => toggleRawJson(rawKey)}
                      badgesExpanded={isBadgesOpen(rawKey)}
                      onToggleBadges={() => toggleBadges(rawKey)}
                    />
                  );
                })
              )}
              {phaseBanner.active && expandedModal !== 'logs' && (
                <AgentHeartbeatBanner
                  banner={phaseBanner}
                  onCancelStep={handleCancelCurrentStep}
                  compact
                  surface="inline"
                />
              )}
            </div>
          </div>
        </div>
      </aside>

      {/* Non-blocking Widescreen Live Inspector Modal */}
      {expandedModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            expandedModal === 'notes'
              ? '模型笔记宽屏检视'
              : expandedModal === 'logs'
                ? '实时思考与指令日志宽屏检视'
                : '模型技能库宽屏检视'
          }
          onClick={() => setExpandedModal(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 92,
            background: 'rgba(8, 7, 6, 0.76)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(960px, 92vw)',
              height: 'min(82vh, 760px)',
              background: '#191613',
              color: '#F2EDE4',
              border: '1px solid #574636',
              borderRadius: 12,
              boxShadow: '0 24px 64px rgba(0, 0, 0, 0.75)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            {/* Modal Header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '12px 16px',
                borderBottom: '1px solid #36312B',
                background: '#141210',
                flexShrink: 0,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <strong style={{ fontSize: 14.5, color: '#FDE68A' }}>
                  {expandedModal === 'notes'
                    ? '📝 模型笔记（Scratchpad 实时检视）'
                    : expandedModal === 'logs'
                      ? `📡 实时思考与指令日志（${filteredModalLogs.length} / ${logs.length} 条）`
                      : `🧩 Voyager 模型技能库（${agentSkills.length} 项）`}
                </strong>
                <AgentCompactStatusBadge pill={compactPhasePill} surface="modal" />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  onClick={handleCopyExpandedText}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 6,
                    background: '#26201B',
                    color: '#FDE68A',
                    border: '1px solid #574636',
                    fontSize: 11.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  📋 复制全文
                </button>
                <button
                  type="button"
                  onClick={() => setExpandedModal(null)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 6,
                    background: '#272420',
                    color: '#D6CEC2',
                    border: '1px solid #3E372F',
                    fontSize: 11.5,
                    cursor: 'pointer',
                  }}
                >
                  关闭 (Esc)
                </button>
              </div>
            </div>

            {/* Extra Filter & Auto-Scroll Toolbar for Logs Modal */}
            {expandedModal === 'logs' && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '8px 16px',
                  borderBottom: '1px solid #2C2722',
                  background: '#161411',
                  flexShrink: 0,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {([
                    ['all', '全部'],
                    ['thought', '思考'],
                    ['action', '动作'],
                    ['error_guardrail', '报错/护栏'],
                  ] as const).map(([fk, flabel]) => {
                    const active = expandedLogFilter === fk;
                    const count = filterAgentConsoleLogs(logs, fk).length;
                    return (
                      <button
                        key={fk}
                        type="button"
                        onClick={() => setExpandedLogFilter(fk)}
                        style={{
                          padding: '3px 10px',
                          borderRadius: 999,
                          fontSize: 11.5,
                          fontWeight: active ? 700 : 500,
                          cursor: 'pointer',
                          border: active
                            ? `1px solid ${fk === 'error_guardrail' ? '#F87171' : '#D97706'}`
                            : '1px solid #3A332C',
                          background: active
                            ? fk === 'error_guardrail'
                              ? 'rgba(239, 68, 68, 0.22)'
                              : 'rgba(217, 119, 6, 0.22)'
                            : '#1E1A17',
                          color: active ? (fk === 'error_guardrail' ? '#FECACA' : '#FDE68A') : '#C4B9A8',
                        }}
                      >
                        {flabel} ({count})
                      </button>
                    );
                  })}
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: '#D6CEC2', cursor: 'pointer', userSelect: 'none' }}>
                  <input
                    type="checkbox"
                    checked={uiPrefs.logAutoScroll}
                    onChange={(e) => setUiPrefs((p) => ({ ...p, logAutoScroll: e.target.checked }))}
                  />
                  自动滚底
                </label>
              </div>
            )}

            {/* Modal Body */}
            <div
              ref={expandedModal === 'logs' ? modalLogScrollRef : undefined}
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                padding: '14px 16px',
                background: '#100E0C',
              }}
            >
              {expandedModal === 'notes' && (
                <pre
                  style={{
                    margin: 0,
                    fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
                    fontSize: 12.5,
                    lineHeight: 1.65,
                    color: agentNotes ? '#E7E0D4' : '#78716C',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {agentNotes || '模型当前尚未写入笔记（运行中调用 update_notes 将在此实时刷新）。'}
                </pre>
              )}

              {expandedModal === 'logs' && (
                <div
                  data-log-stream="modal"
                  style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 12, lineHeight: 1.55 }}
                >
                  {filteredModalLogs.length === 0 && !phaseBanner.active ? (
                    <div style={{ color: '#78716C', fontSize: 12.5 }}>当前筛选条件下暂无日志记录。</div>
                  ) : (
                    filteredModalLogs.map((entry, idx) => {
                      const rawKey = `modal-${entry.ts}-${idx}`;
                      return (
                        <AgentGamifiedLogCard
                          key={`modal-log-${entry.ts}-${idx}`}
                          entry={entry}
                          rawExpanded={isRawJsonOpen(rawKey)}
                          onToggleRaw={() => toggleRawJson(rawKey)}
                          badgesExpanded={isBadgesOpen(rawKey)}
                          onToggleBadges={() => toggleBadges(rawKey)}
                          showClock
                        />
                      );
                    })
                  )}
                  {phaseBanner.active && (
                    <AgentHeartbeatBanner
                      banner={phaseBanner}
                      onCancelStep={handleCancelCurrentStep}
                      surface="modal"
                    />
                  )}
                </div>
              )}

              {expandedModal === 'skills' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {agentSkills.length === 0 ? (
                    <div style={{ color: '#78716C', fontSize: 12.5 }}>尚无已保存的 Voyager 技能。</div>
                  ) : (
                    agentSkills.map((sk) => (
                      <div
                        key={`modal-skill-${sk.name}`}
                        style={{
                          background: '#171411',
                          border: '1px solid #36312B',
                          borderRadius: 8,
                          padding: '10px 12px',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                          <div>
                            <strong style={{ color: '#FDE68A', fontSize: 13.5 }}>{sk.name}</strong>{' '}
                            <span style={{ color: '#2DD4BF', fontSize: 12 }}>v{sk.version}</span>
                          </div>
                          <span style={{ color: '#A69C8E', fontSize: 11.5 }}>
                            成功 ✓{sk.successCount} / 失败 ✗{sk.failCount}
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: '#C4BCB0', marginBottom: 8 }}>{sk.description}</div>
                        <pre
                          style={{
                            margin: 0,
                            padding: '8px 10px',
                            background: '#0D0B09',
                            border: '1px solid #26221E',
                            borderRadius: 6,
                            fontSize: 11.5,
                            lineHeight: 1.5,
                            color: '#93C5FD',
                            overflowX: 'auto',
                            whiteSpace: 'pre-wrap',
                          }}
                        >
                          {sk.code}
                        </pre>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
