import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createGameEngine, createPluginHost } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createAgentAutopilotPlugin } from '@kubition/plugin-agent-autopilot';
import { createAiNarratorPlugin } from '@kubition/plugin-ai-narrator';
import { createAudioPlugin } from '@kubition/plugin-audio';
import { createRenderer2DPlugin } from '@kubition/plugin-renderer-2d';
import { createTextRendererPlugin } from '@kubition/plugin-renderer-text';
import { createIndexedDbStorage } from './adapters/indexeddb-storage.js';
import { createClassicArtManifest } from './assets/classic-manifest.js';

const catalog = createClassicCatalog();
const engine = createGameEngine({ catalog, seed: 20261206 });
const host = createPluginHost(engine);
const audioHandle = createAudioPlugin();
const storage = createIndexedDbStorage();

function App(): React.ReactElement {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [rendererMode, setRendererMode] = useState<'2d' | 'text'>('2d');
  const [muted, setMuted] = useState(false);
  const [agentEnabled, setAgentEnabled] = useState(false);
  const [narratorEnabled, setNarratorEnabled] = useState(false);
  const [status, setStatus] = useState('M3：PixiJS v8 暗黑版画精灵 + 可选 Agent/AI 插件就绪');
  const [latestNarration, setLatestNarration] = useState('');
  const [saveCode, setSaveCode] = useState('');

  const agentRef = useRef(
    createAgentAutopilotPlugin({
      onInterrupt: (reason) => setStatus(`⚠️ Agent 托管触发人工接管：${reason}`),
    })
  );
  const narratorRef = useRef(
    createAiNarratorPlugin({
      onEntry: (line) => setLatestNarration(line),
    })
  );

  useEffect(() => {
    void host.mount(audioHandle.plugin);
    return () => {
      void host.unmount('audio');
    };
  }, []);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const plugin = rendererMode === '2d' ? createRenderer2DPlugin({ manifest: createClassicArtManifest() }) : createTextRendererPlugin();
    void host.switchRenderer(plugin, el);
    return () => {
      void host.unmount(plugin.id);
    };
  }, [rendererMode]);

  useEffect(() => {
    if (agentEnabled) void host.mount(agentRef.current.plugin);
    else void host.unmount('agent-autopilot');
  }, [agentEnabled]);

  useEffect(() => {
    if (narratorEnabled) void host.mount(narratorRef.current.plugin);
    else void host.unmount('ai-narrator');
  }, [narratorEnabled]);

  function toggleMute(): void {
    const next = !muted;
    setMuted(next);
    audioHandle.setMuted(next);
  }

  function runAgentStep(): void {
    const out = agentRef.current.stepOnce();
    setStatus(`Agent 托管：${out.status} (${out.reason})`);
  }

  async function handleSave(): Promise<void> {
    await storage.save('slot-1', engine.getState());
    setSaveCode(storage.exportJson(engine.getState()));
    setStatus('已保存到 IndexedDB 并导出 JSON 存档码');
  }

  async function handleLoad(): Promise<void> {
    if (saveCode.trim()) {
      engine.loadState(storage.importJson(saveCode));
      setStatus('已从 JSON 存档码恢复状态');
      return;
    }
    const loaded = await storage.load('slot-1');
    if (loaded) {
      engine.loadState(loaded);
      setStatus('已从 IndexedDB 恢复槽位 1');
    } else {
      setStatus('未找到本地存档');
    }
  }

  const baseUrl = import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`;
  const appVersion = import.meta.env.VITE_APP_VERSION ?? 'dev';
  const gitSha = import.meta.env.VITE_GIT_SHA;
  const versionBadge = gitSha ? `v${appVersion} (${gitSha})` : appVersion;

  return (
    <div style={{ maxWidth: 1180, margin: '0 auto', padding: '14px 16px' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 16 }}>超苦逼冒险者 · TypeScript 重制版</strong>
          <span style={{ fontSize: 11, color: '#A69C8E', background: '#1E1C19', border: '1px solid #36312B', padding: '2px 7px', borderRadius: 999, fontFamily: 'monospace' }}>
            {versionBadge}
          </span>
          <a
            href={`${baseUrl}legacy/`}
            target="_blank"
            rel="noreferrer"
            style={{ fontSize: 12, color: '#FDE68A', textDecoration: 'none', background: '#272420', border: '1px solid #36312B', padding: '3px 8px', borderRadius: 6 }}
          >
            原版 v0.32 ↗
          </a>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" onClick={() => setRendererMode(rendererMode === '2d' ? 'text' : '2d')} style={{ padding: '6px 11px', background: '#2DD4BF', color: '#0D1412', fontWeight: 700, border: 'none', borderRadius: 6, cursor: 'pointer' }}>
            {rendererMode === '2d' ? '切复古文字' : '切 2D 图形'}
          </button>
          <button type="button" onClick={() => setAgentEnabled(!agentEnabled)} style={{ padding: '6px 10px', background: agentEnabled ? '#4F46E5' : '#272420', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 6, cursor: 'pointer' }}>
            {agentEnabled ? '🤖 托管已挂载' : '🤖 挂载托管'}
          </button>
          {agentEnabled && (
            <button type="button" onClick={runAgentStep} style={{ padding: '6px 10px', background: '#D95D24', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}>
              托管走一步
            </button>
          )}
          <button type="button" onClick={() => setNarratorEnabled(!narratorEnabled)} style={{ padding: '6px 10px', background: narratorEnabled ? '#0D9488' : '#272420', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 6, cursor: 'pointer' }}>
            {narratorEnabled ? '📖 叙事开' : '📖 叙事关'}
          </button>
          <button type="button" onClick={toggleMute} style={{ padding: '6px 9px', background: '#272420', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 6, cursor: 'pointer' }}>
            {muted ? '🔇' : '🔊'}
          </button>
          <button type="button" onClick={() => void handleSave()} style={{ padding: '6px 11px', background: '#D95D24', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}>存档</button>
          <button type="button" onClick={() => void handleLoad()} style={{ padding: '6px 11px', background: '#272420', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 6, cursor: 'pointer' }}>读档</button>
        </div>
      </header>
      <div style={{ fontSize: 12, color: '#A69C8E', marginBottom: 8 }}>{status}</div>
      {narratorEnabled && latestNarration && (
        <div style={{ fontSize: 12.5, color: '#FDE68A', background: '#1E1C19', borderLeft: '3px solid #D95D24', padding: '7px 12px', marginBottom: 10, borderRadius: 4 }}>
          {latestNarration}
        </div>
      )}
      <div ref={mountRef} />
      <textarea
        value={saveCode}
        onChange={(e) => setSaveCode(e.target.value)}
        placeholder="在此粘贴或复制 JSON 存档码..."
        rows={2}
        style={{ width: '100%', marginTop: 12, background: '#1E1C19', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 8, padding: 8, fontFamily: 'monospace', fontSize: 11 }}
      />
    </div>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) createRoot(rootEl).render(<App />);
