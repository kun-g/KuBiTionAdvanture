import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  AUTOSAVE_SLOT_ID,
  createAutosaveController,
  createGameEngine,
  createPluginHost,
  type ImprovisedTacticsPort,
  type WorldMode,
} from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  clearPersistedAgentMemory,
  evaluateImprovisedTacticWithLlm,
  isBenchmarkScenarioId,
} from '@kubition/plugin-agent-autopilot';
import { AgentConsole, STORAGE_KEY_LLM, type SavedLlmCfg } from './AgentConsole.js';
import { createAudioPlugin } from '@kubition/plugin-audio';
import { createRenderer2DPlugin } from '@kubition/plugin-renderer-2d';
import { createTextRendererPlugin } from '@kubition/plugin-renderer-text';
import { createIndexedDbStorage } from './adapters/indexeddb-storage.js';
import { createClassicArtManifest, createClassicAudioManifest } from './assets/classic-manifest.js';

export const STORAGE_KEY_IMPROVISED_DM = 'kubition_improvised_dm_enabled_v1';

const catalog = createClassicCatalog();
const engine = createGameEngine({ catalog, seed: 20261206 });
const host = createPluginHost(engine);
const audioHandle = createAudioPlugin(createClassicAudioManifest());
const storage = createIndexedDbStorage();

export function readStoredImprovisedDmEnabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(STORAGE_KEY_IMPROVISED_DM) === 'true';
  } catch {
    return false;
  }
}

export function readStoredBenchmarkScenarioActive(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(STORAGE_KEY_LLM);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<SavedLlmCfg>;
    return isBenchmarkScenarioId(parsed.scenarioId);
  } catch {
    return false;
  }
}

function readStoredLlmEndpointConfig(): { baseUrl: string; model: string; apiKey: string } {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY_LLM);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SavedLlmCfg>;
        return {
          baseUrl: String(parsed.baseUrl ?? 'http://127.0.0.1:11434/v1'),
          model: String(parsed.model ?? 'qwen2.5:7b'),
          apiKey: String(parsed.apiKey ?? ''),
        };
      }
    }
  } catch {
    // ignore storage read failure
  }
  return {
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
    apiKey: '',
  };
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function App(): React.ReactElement {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [rendererMode, setRendererMode] = useState<'2d' | 'text'>('2d');
  const [muted, setMuted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [agentConsoleOpen, setAgentConsoleOpen] = useState(false);
  const [agentActive, setAgentActive] = useState(false);
  const [improvisedDmEnabled, setImprovisedDmEnabled] = useState<boolean>(() => readStoredImprovisedDmEnabled());
  const [benchmarkScenarioActive, setBenchmarkScenarioActive] = useState<boolean>(() => readStoredBenchmarkScenarioActive());
  const [toast, setToast] = useState<string | null>(null);
  const [lastAutosavedAt, setLastAutosavedAt] = useState<number | null>(null);
  const [saveCode, setSaveCode] = useState('');
  const [customSeedInput, setCustomSeedInput] = useState('');
  const [currentSeed, setCurrentSeed] = useState(() => engine.getState().seed);
  const [currentWorldMode, setCurrentWorldMode] = useState<WorldMode>(() => engine.getState().worldMode ?? 'classic');
  const [newGameWorldMode, setNewGameWorldMode] = useState<WorldMode>(() => engine.getState().worldMode ?? 'classic');
  const [saveReady, setSaveReady] = useState(false);
  const [resetEpoch, setResetEpoch] = useState(0);

  const improvisedEnabledRef = useRef(improvisedDmEnabled);
  improvisedEnabledRef.current = improvisedDmEnabled;
  const benchmarkActiveRef = useRef(benchmarkScenarioActive);
  benchmarkActiveRef.current = benchmarkScenarioActive;
  const improvisedListenersRef = useRef(new Set<() => void>());

  const improvisedPortRef = useRef<ImprovisedTacticsPort>({
    isEnabled: () => improvisedEnabledRef.current && !benchmarkActiveRef.current,
    subscribe: (listener) => {
      improvisedListenersRef.current.add(listener);
      return () => {
        improvisedListenersRef.current.delete(listener);
      };
    },
    evaluateTactic: async (vm, request) => {
      const llmConfig = readStoredLlmEndpointConfig();
      return evaluateImprovisedTacticWithLlm({
        vm,
        request,
        llmConfig,
      });
    },
  });

  useEffect(() => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_IMPROVISED_DM, improvisedDmEnabled ? 'true' : 'false');
      }
    } catch {
      // ignore storage quota errors
    }
    for (const fn of [...improvisedListenersRef.current]) {
      fn();
    }
  }, [improvisedDmEnabled, benchmarkScenarioActive]);

  useEffect(() => {
    return engine.subscribe((nextVm) => {
      setCurrentSeed(engine.getState().seed);
      setCurrentWorldMode(nextVm.worldMode);
    });
  }, []);

  const showToast = (msg: string): void => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  };

  // Startup auto-restore + 300ms debounced autosave + visibilitychange/pagehide flush
  useEffect(() => {
    const autosave = createAutosaveController({
      engine,
      storage,
      slotId: AUTOSAVE_SLOT_ID,
      debounceMs: 300,
      onSaved: (ts) => setLastAutosavedAt(ts),
    });

    void autosave
      .restore()
      .then((res) => {
        if (res.status === 'restored') {
          const st = engine.getState();
          setCurrentSeed(st.seed);
          setCurrentWorldMode(st.worldMode ?? 'classic');
          setNewGameWorldMode(st.worldMode ?? 'classic');
          showToast('已自动恢复上次游戏进度');
        } else if (res.status === 'corrupted') {
          clearPersistedAgentMemory();
          showToast('自动存档已损坏，已安全开启新档');
        }
      })
      .finally(() => {
        setSaveReady(true);
      });

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') void autosave.flushNow();
    };
    const handlePageHide = () => {
      void autosave.flushNow();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      void autosave.flushNow();
      autosave.destroy();
    };
  }, []);

  useEffect(() => {
    void host.mount(audioHandle.plugin);
    return () => {
      void host.unmount('audio');
    };
  }, []);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const plugin =
      rendererMode === '2d'
        ? createRenderer2DPlugin({
            manifest: createClassicArtManifest(),
            improvisedTactics: improvisedPortRef.current,
          })
        : createTextRendererPlugin();
    void host.switchRenderer(plugin, el);
    return () => {
      void host.unmount(plugin.id);
    };
  }, [rendererMode]);

  function toggleMute(): void {
    const next = !muted;
    setMuted(next);
    audioHandle.setMuted(next);
  }

  async function handleSave(slot = 'slot-1'): Promise<void> {
    await storage.save(slot, engine.getState());
    setSaveCode(storage.exportJson(engine.getState()));
    showToast(`已保存至 ${slot} 并生成 JSON 存档码`);
  }

  async function handleLoad(slot = 'slot-1'): Promise<void> {
    if (saveCode.trim()) {
      try {
        engine.loadState(storage.importJson(saveCode));
        const st = engine.getState();
        setCurrentSeed(st.seed);
        setCurrentWorldMode(st.worldMode ?? 'classic');
        await storage.save(AUTOSAVE_SLOT_ID, st);
        showToast('已从 JSON 存档码恢复进度');
        setMenuOpen(false);
      } catch {
        showToast('存档码格式无效，无法恢复');
      }
      return;
    }
    const loaded = await storage.load(slot);
    if (loaded) {
      engine.loadState(loaded);
      const st = engine.getState();
      setCurrentSeed(st.seed);
      setCurrentWorldMode(st.worldMode ?? 'classic');
      await storage.save(AUTOSAVE_SLOT_ID, st);
      showToast(`已从 ${slot} 恢复进度`);
      setMenuOpen(false);
    } else {
      showToast(`未找到 ${slot} 本地存档`);
    }
  }

  function parseCustomSeed(raw: string): number {
    const trimmed = raw.trim();
    if (!trimmed) return Date.now() & 0x7fffffff;
    if (/^\d+$/.test(trimmed)) return (Number(trimmed) & 0x7fffffff) || 1;
    let h = 2166136261;
    for (let i = 0; i < trimmed.length; i++) {
      h ^= trimmed.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h & 0x7fffffff) || 1;
  }

  async function handleNewGame(): Promise<void> {
    const nextSeed = parseCustomSeed(customSeedInput);
    const freshEngine = createGameEngine({ catalog, seed: nextSeed, worldMode: newGameWorldMode });
    const freshState = freshEngine.getState();
    clearPersistedAgentMemory();
    engine.loadState(freshState);
    setCurrentSeed(freshState.seed);
    setCurrentWorldMode(freshState.worldMode ?? 'classic');
    setResetEpoch((n) => n + 1);
    await storage.save(AUTOSAVE_SLOT_ID, freshState);
    setLastAutosavedAt(Date.now());
    setConfirmReset(false);
    setMenuOpen(false);
    showToast(
      `已重置并开启${freshState.worldMode === 'remix' ? '异变挑战 (Remix)' : '经典原版 (Classic)'}冒险（Seed: ${freshState.seed}）`
    );
  }

  const baseUrl = import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`;
  const appVersion = import.meta.env.VITE_APP_VERSION ?? 'dev';
  const gitSha = import.meta.env.VITE_GIT_SHA;
  const versionBadge = gitSha ? `v${appVersion} (${gitSha})` : appVersion;

  return (
    <div style={{ maxWidth: 1180, margin: '0 auto', padding: '10px 14px', position: 'relative' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 16, letterSpacing: '0.02em', color: '#F2EDE4' }}>超苦逼冒险者</strong>
          <span style={{ fontSize: 11.5, color: '#A69C8E' }}>经典生存复刻</span>
          <a href={`${baseUrl}sync-log.html`} target="_blank" rel="noreferrer" title="查看同步与版本更新日志" style={{ fontSize: 11, color: '#A69C8E', textDecoration: 'none', background: '#1E1C19', border: '1px solid #36312B', padding: '2px 8px', borderRadius: 999, fontFamily: 'monospace' }}>{versionBadge} · 日志 ↗</a>
          <a href={`${baseUrl}legacy/`} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: '#FDE68A', textDecoration: 'none', background: '#272420', border: '1px solid #36312B', padding: '3px 8px', borderRadius: 6 }}>原版 v0.32 ↗</a>
          {currentWorldMode === 'remix' && (
            <span
              data-world-mode="remix"
              style={{
                fontSize: 10.5,
                color: '#E9D5FF',
                background: 'rgba(126, 34, 206, 0.24)',
                border: '1px solid rgba(192, 132, 252, 0.45)',
                borderRadius: 999,
                padding: '1px 8px',
                fontWeight: 700,
              }}
            >
              ⚡ 异变挑战 (Remix)
            </span>
          )}
          {improvisedDmEnabled && !benchmarkScenarioActive && (
            <span
              style={{
                fontSize: 10.5,
                color: '#FDE68A',
                background: 'rgba(217, 119, 6, 0.16)',
                border: '1px solid rgba(245, 158, 11, 0.38)',
                borderRadius: 999,
                padding: '1px 7px',
                fontWeight: 600,
              }}
            >
              🎲 临机破局已启用
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {toast && (
            <span style={{ fontSize: 11.5, color: '#FDE68A', background: '#26201B', border: '1px solid #574636', padding: '4px 10px', borderRadius: 999 }}>
              {toast}
            </span>
          )}
          <button
            type="button"
            onClick={() => setAgentConsoleOpen((v) => !v)}
            style={{
              padding: '6px 12px',
              background: agentConsoleOpen ? '#D95D24' : agentActive ? '#14532D' : '#24201C',
              color: '#F2EDE4',
              border: agentConsoleOpen ? '1px solid #F97316' : agentActive ? '1px solid #22C55E' : '1px solid #3E372F',
              borderRadius: 7,
              fontSize: 12.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            🤖 Agent
          </button>
          <button
            type="button"
            onClick={() => {
              setNewGameWorldMode(currentWorldMode);
              setMenuOpen(true);
              setConfirmReset(false);
            }}
            style={{
              padding: '6px 12px',
              background: '#24201C',
              color: '#F2EDE4',
              border: '1px solid #3E372F',
              borderRadius: 7,
              fontSize: 12.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            ⚙️ 菜单 / 设置
          </button>
        </div>
      </header>

      <div ref={mountRef} />
      <AgentConsole
        open={agentConsoleOpen}
        onClose={() => setAgentConsoleOpen(false)}
        engine={engine}
        onToast={showToast}
        onActiveStateChange={setAgentActive}
        onBenchmarkScenarioChange={setBenchmarkScenarioActive}
        saveReady={saveReady}
        resetEpoch={resetEpoch}
      />

      {menuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="游戏菜单与设置"
          onClick={() => setMenuOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(10, 9, 8, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 80,
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 460,
              background: '#1C1916',
              color: '#F2EDE4',
              border: '1px solid #443C33',
              borderRadius: 12,
              padding: 18,
              boxShadow: '0 20px 50px rgba(0,0,0,0.6)',
              maxHeight: '90vh',
              overflowY: 'auto',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, borderBottom: '1px solid #36312B', paddingBottom: 10 }}>
              <strong style={{ fontSize: 15 }}>菜单与设置</strong>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                style={{ background: 'transparent', border: 'none', color: '#A69C8E', fontSize: 16, cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 12, color: '#2DD4BF', background: '#141210', padding: '7px 10px', borderRadius: 6, border: '1px solid #2C2824', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span>自动存档已启用 · {lastAutosavedAt ? `最近保存于 ${formatTime(lastAutosavedAt)}` : '待首次操作后自动保存'}</span>
                <span style={{ color: '#FDE68A', fontFamily: 'monospace', fontSize: 11 }}>
                  {currentWorldMode === 'remix' ? 'Remix' : 'Classic'} · Seed: {currentSeed}
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13 }}>画面模式</span>
                <button
                  type="button"
                  onClick={() => setRendererMode(rendererMode === '2d' ? 'text' : '2d')}
                  style={{ padding: '5px 11px', background: '#2DD4BF', color: '#0D1412', fontWeight: 700, border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 12 }}
                >
                  {rendererMode === '2d' ? '切换为复古文字' : '切换为 2D 版画'}
                </button>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13 }}>游戏音效</span>
                <button
                  type="button"
                  onClick={toggleMute}
                  style={{ padding: '5px 11px', background: '#272420', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 6, cursor: 'pointer', fontSize: 12 }}
                >
                  {muted ? '🔇 已静音' : '🔊 已开启'}
                </button>
              </div>

              <div style={{ borderTop: '1px solid #36312B', paddingTop: 12 }}>
                <div style={{ fontSize: 12.5, color: '#A69C8E', marginBottom: 8 }}>手动存档槽位与 JSON 存档码</div>
                <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => void handleSave('slot-1')}
                    style={{ flex: 1, padding: '6px 8px', background: '#D95D24', color: '#fff', border: 'none', borderRadius: 6, fontWeight: 600, cursor: 'pointer', fontSize: 12 }}
                  >
                    存至槽位 1
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLoad('slot-1')}
                    style={{ flex: 1, padding: '6px 8px', background: '#272420', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 6, fontWeight: 600, cursor: 'pointer', fontSize: 12 }}
                  >
                    读取槽位 1 / 存档码
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSave('slot-2')}
                    style={{ padding: '6px 8px', background: '#272420', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 6, cursor: 'pointer', fontSize: 12 }}
                  >
                    存槽位 2
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLoad('slot-2')}
                    style={{ padding: '6px 8px', background: '#272420', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 6, cursor: 'pointer', fontSize: 12 }}
                  >
                    读槽位 2
                  </button>
                </div>
                <textarea
                  value={saveCode}
                  onChange={(e) => setSaveCode(e.target.value)}
                  placeholder="可在此复制或粘贴 JSON 存档码..."
                  rows={2}
                  style={{ width: '100%', boxSizing: 'border-box', background: '#141210', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 6, padding: 8, fontFamily: 'monospace', fontSize: 11 }}
                />
              </div>

              <div style={{ borderTop: '1px solid #36312B', paddingTop: 12 }}>
                <div style={{ fontSize: 12.5, color: '#A69C8E', marginBottom: 6 }}>新建存档模式与世界种子</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 7 }}>
                  <button
                    type="button"
                    data-newgame-mode="classic"
                    aria-pressed={newGameWorldMode === 'classic'}
                    onClick={() => setNewGameWorldMode('classic')}
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                      background: newGameWorldMode === 'classic' ? '#2DD4BF' : '#141210',
                      color: newGameWorldMode === 'classic' ? '#0D1412' : '#D6CFC2',
                      border: newGameWorldMode === 'classic' ? '1px solid #5EEAD4' : '1px solid #36312B',
                    }}
                  >
                    经典原版 (Classic)
                  </button>
                  <button
                    type="button"
                    data-newgame-mode="remix"
                    aria-pressed={newGameWorldMode === 'remix'}
                    onClick={() => setNewGameWorldMode('remix')}
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                      background: newGameWorldMode === 'remix' ? '#6B21A8' : '#141210',
                      color: newGameWorldMode === 'remix' ? '#FAF5FF' : '#D6CFC2',
                      border: newGameWorldMode === 'remix' ? '1px solid #C084FC' : '1px solid #36312B',
                    }}
                  >
                    ⚡ 异变挑战 (Remix)
                  </button>
                </div>
                <div style={{ fontSize: 11, color: newGameWorldMode === 'remix' ? '#E9D5FF' : '#8C8275', marginBottom: 8, lineHeight: 1.45 }}>
                  {newGameWorldMode === 'remix'
                    ? '随机抽取 2 条互斥世界灾变法则（前 7 天预警保护期）+ 13 种守恒洗牌未鉴定秘药 + 触媒锻造词缀与区域魔物生态。'
                    : '100% 还原 v0.32 经典原版数值、固定配方与确定性体验。'}
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
                  <input
                    type="text"
                    value={customSeedInput}
                    onChange={(e) => setCustomSeedInput(e.target.value)}
                    placeholder="可选：自定义新档 Seed（数字或文本，留空随机）"
                    style={{ flex: 1, background: '#141210', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 6, padding: '5px 8px', fontSize: 11.5, fontFamily: 'monospace' }}
                  />
                </div>
                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    style={{ width: '100%', padding: '7px 10px', background: '#2A1918', color: '#FCA5A5', border: '1px solid #7F1D1D', borderRadius: 6, fontWeight: 600, cursor: 'pointer', fontSize: 12.5 }}
                  >
                    新建存档 / 重置进度（{newGameWorldMode === 'remix' ? '异变挑战' : '经典原版'}）
                  </button>
                ) : (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span style={{ fontSize: 12, color: '#FCA5A5', flex: 1 }}>
                      确定清空当前自动存档并以「{newGameWorldMode === 'remix' ? '异变挑战' : '经典原版'}」重新开始？
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleNewGame()}
                      style={{ padding: '6px 10px', background: '#DC2626', color: '#fff', border: 'none', borderRadius: 6, fontWeight: 700, cursor: 'pointer', fontSize: 12 }}
                    >
                      确认重置
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      style={{ padding: '6px 10px', background: '#272420', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 6, cursor: 'pointer', fontSize: 12 }}
                    >
                      取消
                    </button>
                  </div>
                )}
              </div>

              <div style={{ borderTop: '1px solid #36312B', paddingTop: 12 }}>
                <div style={{ fontSize: 12.5, color: '#A69C8E', marginBottom: 8 }}>可选玩法扩展</div>
                <div
                  style={{
                    background: '#141210',
                    border: `1px solid ${improvisedDmEnabled ? '#D97706' : '#2C2824'}`,
                    borderRadius: 8,
                    padding: '10px 11px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <strong style={{ fontSize: 12.5, color: improvisedDmEnabled ? '#FDE68A' : '#E7E0D4' }}>
                      🎲 临机破局（AI DM 战术裁决）
                    </strong>
                    <button
                      type="button"
                      aria-pressed={improvisedDmEnabled}
                      onClick={() => setImprovisedDmEnabled((v) => !v)}
                      style={{
                        padding: '5px 11px',
                        background: improvisedDmEnabled ? '#D95D24' : '#272420',
                        color: '#F2EDE4',
                        border: improvisedDmEnabled ? '1px solid #F97316' : '1px solid #36312B',
                        borderRadius: 6,
                        cursor: 'pointer',
                        fontSize: 12,
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {improvisedDmEnabled ? '已开启' : '已关闭'}
                    </button>
                  </div>
                  <div style={{ fontSize: 11, color: '#A69C8E', lineHeight: 1.5 }}>
                    开启后复用 Agent 控制台配置的 LLM 接口，在战斗与未解决奇遇弹窗底部解锁「押注背包真实道具 + 一句话战术」自由破局；关闭时及运行 Playground 基准考题时保持 100% 纯原版确定性。
                  </div>
                  {improvisedDmEnabled && benchmarkScenarioActive && (
                    <div style={{ fontSize: 11, color: '#FBBF24' }}>
                      当前正处于 Playground 基准考题模式，临机破局台已自动隐藏以确保评测确定性。
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) createRoot(rootEl).render(<App />);
