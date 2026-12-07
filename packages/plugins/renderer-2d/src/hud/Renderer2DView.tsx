import React, { useEffect, useRef, useState } from 'react';
import type { DomainEvent, GameCommand, GameViewModel, PluginContext } from '@kubition/application';
import { createFallbackAssetManifest, type AssetManifestPort } from '../assets/manifest.js';
import { createPixiStage, type PixiStageController, type VisualTab } from '../canvas/pixi-stage.js';

interface Props {
  readonly ctx: PluginContext;
  readonly manifest?: AssetManifestPort;
}

type SideTab = 'actions' | 'studio' | 'camp' | 'events' | 'bag' | 'log';
type StudioSubTab = 'make' | 'alchemy' | 'science' | 'magic' | 'cook';

function vitalColor(v: number): string {
  return v < 30 ? '#EF4444' : v < 60 ? '#EAB308' : '#2DD4BF';
}

export function Renderer2DView({ ctx, manifest: injectedManifest }: Props): React.ReactElement {
  const [vm, setVm] = useState<GameViewModel>(() => ctx.getViewModel());
  const [sceneTab, setSceneTab] = useState<VisualTab>('camp');
  const [sideTab, setSideTab] = useState<SideTab>('actions');
  const [studioTab, setStudioTab] = useState<StudioSubTab>('make');
  const [filterText, setFilterText] = useState('');
  const [logs, setLogs] = useState<string[]>([]);
  const [animLabel, setAnimLabel] = useState<string | null>(null);

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<PixiStageController | null>(null);
  const animTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sceneTabRef = useRef<VisualTab>(sceneTab);
  sceneTabRef.current = sceneTab;

  const dispatchWithFeedback = (cmd: GameCommand, feedback?: string): void => {
    const res = ctx.dispatch(cmd);
    if (res.ok && feedback) {
      if (animTimerRef.current) clearTimeout(animTimerRef.current);
      setAnimLabel(feedback);
      animTimerRef.current = setTimeout(() => setAnimLabel(null), 400);
    }
  };

  useEffect(() => {
    const manifest = injectedManifest ?? createFallbackAssetManifest();
    const stage = createPixiStage(manifest, (cmd) => dispatchWithFeedback(cmd, '执行指令中...'));
    stageRef.current = stage;

    if (canvasHostRef.current) {
      void stage.mount(canvasHostRef.current).then(() => {
        stage.update(ctx.getViewModel(), sceneTabRef.current);
      });
    }

    const unsub = ctx.subscribe((nextVm: GameViewModel, events: readonly DomainEvent[]) => {
      setVm(nextVm);
      if (nextVm.battle) setSceneTab('battle');
      else if (nextVm.dungeon.active) setSceneTab('dungeon');
      stage.update(nextVm, nextVm.battle ? 'battle' : nextVm.dungeon.active ? 'dungeon' : sceneTabRef.current, events);
      if (events.length > 0) {
        setLogs((prev) => [...events.map((e) => `${e.type}`), ...prev].slice(0, 30));
      }
    });

    return () => {
      unsub();
      if (animTimerRef.current) clearTimeout(animTimerRef.current);
      stage.destroy();
      stageRef.current = null;
    };
  }, [ctx]);

  useEffect(() => {
    stageRef.current?.update(vm, sceneTab);
  }, [sceneTab, vm]);

  const v = vm.player.vitals;
  const studioItems = vm.studio[studioTab].filter(
    (r) => !filterText.trim() || r.name.includes(filterText.trim()) || r.id.includes(filterText.trim())
  );

  return (
    <div className="kr2d-shell">
      <section className="kr2d-main">
        <div className="kr2d-vitals">
          <div className="kr2d-clock">
            <span>Day {vm.clock.day} · {String(Math.floor(vm.clock.hour)).padStart(2, '0')}:00</span>
            <span className="kr2d-pill">{vm.clock.isNight ? '🌙 夜晚' : '☀️ 白天'} · {vm.clock.season} · {vm.clock.envTemp}°C</span>
          </div>
          <div className="kr2d-bars">
            {([['生命', v.hp], ['饱食', v.full], ['水分', v.moist], ['体力', v.ps], ['理智', v.san]] as const).map(([lbl, val]) => (
              <div className="kr2d-vital" key={lbl}>
                <div className="kr2d-vital-row"><span>{lbl}</span><strong>{Math.round(val)}</strong></div>
                <div className="kr2d-track"><div className="kr2d-fill" style={{ width: `${Math.min(100, val)}%`, background: vitalColor(val) }} /></div>
              </div>
            ))}
          </div>
        </div>

        <div className="kr2d-tabs desktop-only">
          {([['camp', '营地视图'], ['map', '节点大地图'], ['dungeon', `地牢 (${vm.dungeon.deepest}/${vm.dungeon.maxFloor})`], ['battle', '战斗演出']] as const).map(([id, label]) => (
            <button key={id} type="button" className={`kr2d-tab ${sceneTab === id ? 'active' : ''}`} onClick={() => setSceneTab(id)}>
              {label}
            </button>
          ))}
        </div>

        <div className="kr2d-stage-wrap">
          <div className="kr2d-canvas-frame">
            <div ref={canvasHostRef} style={{ width: '100%', height: '100%' }} />
            {animLabel && (
              <div className="kr2d-anim">
                <span>{animLabel}</span>
                <button type="button" className="kr2d-btn" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => setAnimLabel(null)}>跳过</button>
              </div>
            )}
          </div>
        </div>
      </section>

      <aside className="kr2d-side">
        <div className="kr2d-tabs" style={{ overflowX: 'auto' }}>
          {([
            ['actions', '行动'],
            ['studio', '工坊'],
            ['camp', '建造'],
            ['events', '奇遇'],
            ['bag', '背包'],
            ['log', '日志'],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" className={`kr2d-tab ${sideTab === id ? 'active' : ''}`} onClick={() => setSideTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="kr2d-side-body">
          {sideTab === 'actions' && (
            <>
              {vm.availableActions.map((a) => (
                <div className="kr2d-row" key={a.id}>
                  <div>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>{a.label}</div>
                    {a.disabledReason && <div style={{ fontSize: 11, color: '#A69C8E' }}>{a.disabledReason}</div>}
                  </div>
                  <button type="button" className="kr2d-btn primary" disabled={!a.enabled} onClick={() => dispatchWithFeedback(a.command, `${a.label}...`)}>
                    执行
                  </button>
                </div>
              ))}

            </>
          )}

          {sideTab === 'studio' && (
            <>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
                {([
                  ['make', `制造(${vm.studio.make.length})`],
                  ['alchemy', `炼金(${vm.studio.alchemy.length})`],
                  ['science', `科技(${vm.studio.science.length})`],
                  ['magic', `魔法(${vm.studio.magic.length})`],
                  ['cook', `烹饪(${vm.studio.cook.length})`],
                ] as const).map(([st, lbl]) => (
                  <button
                    key={st}
                    type="button"
                    className={`kr2d-btn ${studioTab === st ? 'primary' : ''}`}
                    style={{ padding: '4px 8px', fontSize: 11.5 }}
                    onClick={() => setStudioTab(st)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="搜索配方或科技名称..."
                style={{ width: '100%', padding: '6px 9px', marginBottom: 8, background: '#151412', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 6, fontSize: 12 }}
              />
              {studioItems.slice(0, 40).map((r) => (
                <div className="kr2d-row" key={`${r.station}-${r.id}`}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{r.name} <span style={{ fontSize: 11, color: '#A69C8E' }}>({r.timeCostHours}h)</span></div>
                    <div style={{ fontSize: 11, color: '#A69C8E' }}>
                      {r.requirements.map((q) => `${q.name} ${q.have}/${q.need}`).join(' · ') || '无材料消耗'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`kr2d-btn ${r.canExecute ? 'primary' : ''}`}
                    disabled={!r.canExecute}
                    onClick={() => dispatchWithFeedback(r.command, `${r.name}...`)}
                  >
                    {r.completed ? '已研发' : r.canExecute ? '制作' : (r.disabledReason ?? '不可用')}
                  </button>
                </div>
              ))}
            </>
          )}

          {sideTab === 'camp' && vm.camp.filter((b) => b.buildingId !== 'build').map((b) => (
            <div className="kr2d-row" key={b.buildingId}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>{b.name} (Lv.{b.level})</div>
                <div style={{ fontSize: 11, color: '#A69C8E' }}>{b.owned ? '已建造' : '未建造'}</div>
              </div>
              <button
                type="button"
                className={`kr2d-btn ${b.canBuild ? 'primary' : ''}`}
                disabled={!b.canBuild}
                onClick={() => dispatchWithFeedback({ type: 'BUILD_OR_UPGRADE', buildingId: b.buildingId }, `建造 ${b.name}...`)}
              >
                {b.owned ? '升级' : '建造'}
              </button>
            </div>
          ))}

          {sideTab === 'events' && (
            <>
              <div style={{ fontSize: 11.5, color: '#A69C8E', marginBottom: 8 }}>
                NPC 与机关奇遇（已完成 {vm.events.filter((e) => e.experienced).length} / {vm.events.length}）
              </div>
              {vm.events.filter((e) => e.unlocked).slice(0, 30).map((ev) => (
                <div className="kr2d-row" key={ev.eventId}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{ev.name}</div>
                    <div style={{ fontSize: 11, color: '#A69C8E' }}>
                      {ev.desc || (ev.want.length ? ev.want.map((w) => `需 ${w.name} ${w.have}/${w.need}`).join(' · ') : '触发交互')}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`kr2d-btn ${ev.canResolve ? 'primary' : ''}`}
                    disabled={!ev.canResolve}
                    onClick={() => dispatchWithFeedback({ type: 'RESOLVE_EVENT', eventId: ev.eventId }, `触发 ${ev.name}...`)}
                  >
                    {ev.experienced ? '已完成' : '交互'}
                  </button>
                </div>
              ))}
            </>
          )}

          {sideTab === 'bag' && vm.bag.items.map((item) => (
            <div className="kr2d-row" key={item.itemId}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>{item.name} ×{item.count}</div>
                <div style={{ fontSize: 11, color: '#A69C8E', fontFamily: 'monospace' }}>{item.itemId}</div>
              </div>
              {item.canUse && (
                <button type="button" className="kr2d-btn" onClick={() => dispatchWithFeedback({ type: 'USE_ITEM', itemId: item.itemId })}>
                  使用
                </button>
              )}
            </div>
          ))}

          {sideTab === 'log' && (
            <div style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12, color: '#2DD4BF' }}>
              {logs.length === 0 ? '暂无领域事件' : logs.map((line, i) => <div key={i} style={{ padding: '4px 0', borderBottom: '1px dashed #36312B' }}>&gt; {line}</div>)}
            </div>
          )}
        </div>
      </aside>

      <nav className="kr2d-mobile-nav" aria-label="移动端底部导航">
        <button type="button" className={`kr2d-mbtn ${sceneTab === 'camp' && sideTab === 'actions' ? 'active' : ''}`} onClick={() => { setSceneTab('camp'); setSideTab('actions'); }}>⛺ 营地</button>
        <button type="button" className={`kr2d-mbtn ${sceneTab === 'map' || sceneTab === 'dungeon' ? 'active' : ''}`} onClick={() => { setSceneTab('map'); setSideTab('actions'); }}>🗺️ 探索</button>
        <button type="button" className={`kr2d-mbtn ${sideTab === 'studio' ? 'active' : ''}`} onClick={() => setSideTab('studio')}>⚒️ 工坊</button>
        <button type="button" className={`kr2d-mbtn ${sideTab === 'events' || sideTab === 'bag' ? 'active' : ''}`} onClick={() => setSideTab(sideTab === 'events' ? 'bag' : 'events')}>📜 奇遇/包</button>
      </nav>
    </div>
  );
}
