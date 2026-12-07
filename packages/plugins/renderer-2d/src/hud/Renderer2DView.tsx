import React, { useEffect, useRef, useState } from 'react';
import type { BagItemView, DomainEvent, GameCommand, GameViewModel, PluginContext } from '@kubition/application';
import { createFallbackAssetManifest, type AssetManifestPort } from '../assets/manifest.js';
import { createPixiStage, type PixiStageController, type VisualTab } from '../canvas/pixi-stage.js';

interface Props {
  readonly ctx: PluginContext;
  readonly manifest?: AssetManifestPort;
}

type SideTab = 'actions' | 'studio' | 'camp' | 'events' | 'bag' | 'log';
type StudioSubTab = 'make' | 'alchemy' | 'science' | 'magic' | 'cook';

const SEASON_LABELS: Record<GameViewModel['clock']['season'], string> = {
  spring: '春',
  summer: '夏',
  autumn: '秋',
  winter: '冬',
};

function vitalColor(v: number): string {
  return v < 30 ? '#EF4444' : v < 60 ? '#EAB308' : '#2DD4BF';
}

function tempBadgeColor(id: GameViewModel['clock']['tempStatus']['id']): string {
  if (id === 'veryCold' || id === 'cold') return '#60A5FA';
  if (id === 'hot' || id === 'veryHot') return '#F87171';
  if (id === 'cool' || id === 'warm') return '#FBBF24';
  return '#2DD4BF';
}

function bagItemColor(item: BagItemView): string {
  if (item.equipType || item.type === 'weapon' || item.type === 'tool') return '#F59E0B';
  if (item.canUse || item.type === 'food' || item.type === 'cooked') return '#93C5FD';
  return '#F2EDE4';
}

function formatEventLog(ev: DomainEvent): string {
  switch (ev.type) {
    case 'ROBBER_RAIDED': {
      const stolenCount = Object.values(ev.stolen).reduce((s, n) => s + n, 0);
      return `⚠️ 第 ${ev.day} 日强盗潜入营地！失窃 ${stolenCount} 件物资（防御 Lv.${ev.defenseLevel}）${ev.clueCount > 0 ? '，现场发现了蛛丝马迹！' : ''}`;
    }
    case 'RESOURCES_REGENERATED':
      return `🌿 经过 ${ev.daysPassed} 天，${ev.placesUpdated} 处野外地点的资源已自然再生`;
    case 'ITEMS_TRANSFERRED':
      return `📦 转移物品 ×${ev.count}（${ev.fromBox === 'bag' ? '背包→大箱子' : '大箱子→背包'}）`;
    case 'COMBAT_STARTED':
      return `⚔️ 遭遇敌人：${ev.monsterName}`;
    case 'COMBAT_ENDED':
      return `🏁 战斗结束：${ev.outcome === 'victory' ? '胜利' : ev.outcome === 'fled' ? '成功逃脱' : '战败'}`;
    case 'BUILDING_CHANGED':
      return `🔨 营地建筑升级至 Lv.${ev.newLevel}`;
    case 'EVENT_RESOLVED':
      return `📜 完成奇遇：${ev.name}`;
    default:
      return ev.type;
  }
}

export function Renderer2DView({ ctx, manifest: injectedManifest }: Props): React.ReactElement {
  const [vm, setVm] = useState<GameViewModel>(() => ctx.getViewModel());
  const [sceneTab, setSceneTab] = useState<VisualTab>('camp');
  const [sideTab, setSideTab] = useState<SideTab>('actions');
  const [studioTab, setStudioTab] = useState<StudioSubTab>('make');
  const [bagContainerTab, setBagContainerTab] = useState<'bag' | 'bigBox'>('bag');
  const [showLockedRecipes, setShowLockedRecipes] = useState(false);
  const [showLockedBuildings, setShowLockedBuildings] = useState(false);
  const [selectedBagItemId, setSelectedBagItemId] = useState<string | null>(null);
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
      else if (nextVm.scene.current === 'place' && sceneTabRef.current === 'camp') setSceneTab('map');
      else if (nextVm.scene.current === 'home' && sceneTabRef.current === 'dungeon') setSceneTab('camp');
      stage.update(nextVm, nextVm.battle ? 'battle' : nextVm.dungeon.active ? 'dungeon' : sceneTabRef.current, events);
      if (events.length > 0) {
        setLogs((prev) => [...events.map(formatEventLog), ...prev].slice(0, 40));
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
  const allStationItems = vm.studio[studioTab];
  const unlockedStationCount = allStationItems.filter((r) => r.unlocked).length;
  const lockedStationCount = allStationItems.length - unlockedStationCount;
  const studioItems = allStationItems.filter((r) => {
    if (!showLockedRecipes && !r.unlocked) return false;
    if (!filterText.trim()) return true;
    const q = filterText.trim();
    return r.name.includes(q) || r.id.includes(q);
  });

  const unlockedBuildings = vm.camp.filter((b) => b.unlocked || b.owned);
  const lockedBuildingCount = vm.camp.length - unlockedBuildings.length;
  const visibleBuildings = showLockedBuildings ? vm.camp : unlockedBuildings;

  const activeBox = bagContainerTab === 'bigBox' && vm.bigBox.owned ? vm.bigBox : vm.bag;
  const activeBoxId: 'bag' | 'bigBox' = bagContainerTab === 'bigBox' && vm.bigBox.owned ? 'bigBox' : 'bag';
  const slotCount = Math.max(12, Math.min(20, activeBox.capacity));
  const bagSlots = Array.from({ length: slotCount }, (_, i) => activeBox.items[i] ?? null);
  const selectedBagItem =
    activeBox.items.find((i) => i.itemId === selectedBagItemId) ?? activeBox.items[0] ?? null;

  return (
    <div className="kr2d-shell">
      <section className="kr2d-main">
        <div className="kr2d-vitals">
          <div className="kr2d-clock">
            <span>第 {vm.clock.day} 日 · {String(Math.floor(vm.clock.hour)).padStart(2, '0')}:00</span>
            <span className="kr2d-pill">
              {vm.clock.isNight ? '🌙 夜晚' : '☀️ 白天'} · {SEASON_LABELS[vm.clock.season]} · {vm.clock.envTemp}°C · {vm.scene.placeName}
            </span>
            <span
              className="kr2d-pill"
              title={vm.clock.tempStatus.desc}
              style={{ borderColor: tempBadgeColor(vm.clock.tempStatus.id), color: tempBadgeColor(vm.clock.tempStatus.id) }}
            >
              体温 {vm.clock.tempStatus.label} ({vm.clock.bodyTemp}°C)
            </span>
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
          <button type="button" className={`kr2d-tab ${sceneTab === 'camp' ? 'active' : ''}`} onClick={() => setSceneTab('camp')}>
            营地视图
          </button>
          <button type="button" className={`kr2d-tab ${sceneTab === 'map' ? 'active' : ''}`} onClick={() => setSceneTab('map')}>
            节点大地图
          </button>
          {vm.dungeon.unlocked && (
            <button type="button" className={`kr2d-tab ${sceneTab === 'dungeon' ? 'active' : ''}`} onClick={() => setSceneTab('dungeon')}>
              地牢 ({vm.dungeon.deepest}/{vm.dungeon.maxFloor})
            </button>
          )}
          <button type="button" className={`kr2d-tab ${sceneTab === 'battle' ? 'active' : ''}`} onClick={() => setSceneTab('battle')}>
            战斗演出
          </button>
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
            ['events', vm.events.length > 0 ? `奇遇(${vm.events.length})` : '奇遇'],
            ['bag', vm.bigBox.owned ? '背包/箱' : '背包'],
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
              <div style={{ fontSize: 11.5, color: '#A69C8E', marginBottom: 6 }}>
                当前位置：<strong style={{ color: '#F2EDE4' }}>{vm.scene.placeName}</strong>
                <span style={{ marginLeft: 8 }}>· {vm.clock.tempStatus.desc}</span>
              </div>
              {vm.availableActions.map((a) => (
                <div className="kr2d-row" key={a.id}>
                  <div>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                      {a.label}
                      {a.badge && <span className="kr2d-badge-new">{a.badge}</span>}
                    </div>
                    {a.subLabel && <div style={{ fontSize: 11, color: '#A69C8E', marginTop: 2 }}>{a.subLabel}</div>}
                    {a.disabledReason && <div style={{ fontSize: 11, color: '#F87171', marginTop: 2 }}>{a.disabledReason}</div>}
                  </div>
                  <button
                    type="button"
                    className="kr2d-btn primary"
                    disabled={!a.enabled}
                    onClick={() => dispatchWithFeedback(a.command, `${a.label}...`)}
                  >
                    {a.command.type === 'TRAVEL_TO' ? '出发' : '执行'}
                  </button>
                </div>
              ))}
            </>
          )}

          {sideTab === 'studio' && (
            <>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
                {([
                  ['make', `制造(${vm.studio.make.filter((r) => r.unlocked).length})`],
                  ['alchemy', `炼金(${vm.studio.alchemy.filter((r) => r.unlocked).length})`],
                  ['science', `科技(${vm.studio.science.filter((r) => r.unlocked).length})`],
                  ['magic', `魔法(${vm.studio.magic.filter((r) => r.unlocked).length})`],
                  ['cook', `烹饪(${vm.studio.cook.filter((r) => r.unlocked).length})`],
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
              <div className="kr2d-toggle-row">
                <span>已解锁 {unlockedStationCount} / {allStationItems.length}</span>
                {lockedStationCount > 0 && (
                  <label className="kr2d-toggle-label">
                    <input
                      type="checkbox"
                      checked={showLockedRecipes}
                      onChange={(e) => setShowLockedRecipes(e.target.checked)}
                    />
                    显示未解锁 ({lockedStationCount})
                  </label>
                )}
              </div>
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="搜索配方或科技名称..."
                style={{ width: '100%', boxSizing: 'border-box', padding: '6px 9px', marginBottom: 8, background: '#151412', color: '#F2EDE4', border: '1px solid #36312B', borderRadius: 6, fontSize: 12 }}
              />
              {studioItems.length === 0 ? (
                <div className="kr2d-empty">暂无已解锁的配方，请先建造对应工坊或研发前置科技。</div>
              ) : (
                studioItems.slice(0, 40).map((r) => (
                  <div className="kr2d-row" key={`${r.station}-${r.id}`}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{r.name} <span style={{ fontSize: 11, color: '#A69C8E' }}>({r.timeCostHours}h)</span></div>
                      <div style={{ fontSize: 11, color: '#A69C8E', marginTop: 2 }}>
                        {r.requirements.map((q) => (
                          <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 8 }}>
                            {q.name} {q.have}/{q.need}
                          </span>
                        ))}
                        {r.requirements.length === 0 && '无材料消耗'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`kr2d-btn ${r.canExecute ? 'primary' : ''}`}
                      disabled={!r.canExecute}
                      onClick={() => dispatchWithFeedback(r.command, `${r.name}...`)}
                    >
                      {r.completed ? '已研发' : r.canExecute ? (r.station === 'science' ? '研发' : '制作') : (r.disabledReason ?? '不可用')}
                    </button>
                  </div>
                ))
              )}
            </>
          )}

          {sideTab === 'camp' && (
            <>
              <div className="kr2d-toggle-row">
                <span>可建造 {unlockedBuildings.length} / {vm.camp.length}</span>
                {lockedBuildingCount > 0 && (
                  <label className="kr2d-toggle-label">
                    <input
                      type="checkbox"
                      checked={showLockedBuildings}
                      onChange={(e) => setShowLockedBuildings(e.target.checked)}
                    />
                    显示未解锁 ({lockedBuildingCount})
                  </label>
                )}
              </div>
              {visibleBuildings.map((b) => (
                <div className="kr2d-row" key={b.buildingId}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                      {b.name}
                      <span style={{ fontSize: 11, color: b.owned ? '#2DD4BF' : '#A69C8E', marginLeft: 6 }}>
                        {b.owned ? `Lv.${b.level}` : `耗时 ${b.timeNeed}h`}
                      </span>
                    </div>
                    {b.desc && <div style={{ fontSize: 11.5, color: '#D6CFC2', marginTop: 2 }}>{b.desc}</div>}
                    <div style={{ fontSize: 11, marginTop: 3 }}>
                      {b.requirements.map((q) => (
                        <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 8 }}>
                          {q.name} {q.have}/{q.need}
                        </span>
                      ))}
                    </div>
                    {!b.unlocked && b.prereqLabel && (
                      <div style={{ fontSize: 11, color: '#EAB308', marginTop: 2 }}>{b.prereqLabel}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    className={`kr2d-btn ${b.canBuild ? 'primary' : ''}`}
                    disabled={!b.canBuild}
                    onClick={() => dispatchWithFeedback({ type: 'BUILD_OR_UPGRADE', buildingId: b.buildingId }, `建造 ${b.name}...`)}
                  >
                    {!b.unlocked ? '未解锁' : b.owned ? '升级' : '建造'}
                  </button>
                </div>
              ))}
            </>
          )}

          {sideTab === 'events' && (
            <>
              <div style={{ fontSize: 11.5, color: '#A69C8E', marginBottom: 8 }}>
                {vm.scene.placeName}奇遇（全局已完成 {vm.eventStats.completed} / {vm.eventStats.total}）
              </div>
              {vm.events.length === 0 ? (
                <div className="kr2d-empty">
                  {vm.scene.current === 'home'
                    ? '当前位于营地，出门探索野外地点后才会遭遇当地 NPC 与机关奇遇。'
                    : `当前在「${vm.scene.placeName}」暂无可触发的新奇遇。`}
                </div>
              ) : (
                vm.events.map((ev) => (
                  <div className="kr2d-row" key={ev.eventId}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{ev.name}</div>
                      <div style={{ fontSize: 11.5, color: '#D6CFC2', marginTop: 2 }}>{ev.desc || '触发交互'}</div>
                      {ev.want.length > 0 && (
                        <div style={{ fontSize: 11, marginTop: 2 }}>
                          {ev.want.map((w) => (
                            <span key={w.itemId} style={{ color: w.have >= w.need ? '#4ADE80' : '#F87171', marginRight: 8 }}>
                              需 {w.name} {w.have}/{w.need}
                            </span>
                          ))}
                        </div>
                      )}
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
                ))
              )}
            </>
          )}

          {sideTab === 'bag' && (
            <>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                <button
                  type="button"
                  className={`kr2d-btn ${activeBoxId === 'bag' ? 'primary' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 11.5 }}
                  onClick={() => setBagContainerTab('bag')}
                >
                  背包 ({vm.bag.items.length}/{vm.bag.capacity})
                </button>
                <button
                  type="button"
                  className={`kr2d-btn ${activeBoxId === 'bigBox' ? 'primary' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 11.5 }}
                  disabled={!vm.bigBox.owned}
                  onClick={() => setBagContainerTab('bigBox')}
                >
                  大箱子 {vm.bigBox.owned ? `(${vm.bigBox.items.length}/${vm.bigBox.capacity})` : '(未建)'}
                </button>
                <button
                  type="button"
                  className="kr2d-btn"
                  style={{ padding: '4px 8px', fontSize: 11 }}
                  onClick={() => dispatchWithFeedback({ type: 'SORT_CONTAINER', boxId: activeBoxId }, '整理完毕')}
                >
                  排序
                </button>
                {vm.bigBox.owned && activeBoxId === 'bag' && (
                  <button
                    type="button"
                    className="kr2d-btn"
                    style={{ padding: '4px 8px', fontSize: 11 }}
                    onClick={() => dispatchWithFeedback({ type: 'TRANSFER_MATERIALS_TO_BOX' }, '已存入全部材料')}
                  >
                    一键存材料
                  </button>
                )}
              </div>

              <div className="kr2d-bag-grid">
                {bagSlots.map((item, idx) =>
                  item ? (
                    <button
                      key={item.itemId}
                      type="button"
                      className={`kr2d-bag-cell ${selectedBagItem?.itemId === item.itemId ? 'selected' : ''}`}
                      onClick={() => setSelectedBagItemId(item.itemId)}
                    >
                      {item.equipped && <span className="kr2d-bag-equipped" title="已装备" />}
                      <span className="kr2d-bag-name" style={{ color: bagItemColor(item) }}>{item.name}</span>
                      {item.maxDurable !== undefined && item.durable !== undefined && (
                        <div className="kr2d-bag-dur-track">
                          <div
                            className="kr2d-bag-dur-fill"
                            style={{ width: `${Math.max(0, Math.min(100, (item.durable / Math.max(1, item.maxDurable)) * 100))}%` }}
                          />
                        </div>
                      )}
                      <span className="kr2d-bag-count">{item.count}</span>
                    </button>
                  ) : (
                    <div key={`empty-${idx}`} className="kr2d-bag-cell empty" />
                  )
                )}
              </div>

              <div className="kr2d-detail-card">
                {selectedBagItem ? (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
                      <div>
                        <strong style={{ fontSize: 13.5, color: bagItemColor(selectedBagItem) }}>{selectedBagItem.name}</strong>
                        <span style={{ fontSize: 11, color: '#A69C8E', marginLeft: 8 }}>×{selectedBagItem.count}</span>
                        {selectedBagItem.equipped && (
                          <span style={{ fontSize: 10.5, color: '#2DD4BF', marginLeft: 8 }}>已装备</span>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                        {selectedBagItem.canUse && (
                          <button
                            type="button"
                            className="kr2d-btn primary"
                            style={{ padding: '4px 9px', fontSize: 11 }}
                            onClick={() => dispatchWithFeedback({ type: 'USE_ITEM', itemId: selectedBagItem.itemId }, `使用 ${selectedBagItem.name}`)}
                          >
                            使用
                          </button>
                        )}
                        {selectedBagItem.equipType && !selectedBagItem.equipped && (
                          <button
                            type="button"
                            className="kr2d-btn"
                            style={{ padding: '4px 9px', fontSize: 11 }}
                            onClick={() => dispatchWithFeedback({ type: 'EQUIP_ITEM', itemId: selectedBagItem.itemId }, `装备 ${selectedBagItem.name}`)}
                          >
                            装备
                          </button>
                        )}
                        {vm.bigBox.owned && (
                          <>
                            <button
                              type="button"
                              className="kr2d-btn"
                              style={{ padding: '4px 8px', fontSize: 11 }}
                              onClick={() =>
                                dispatchWithFeedback({
                                  type: 'TRANSFER_ITEM',
                                  fromBox: activeBoxId,
                                  toBox: activeBoxId === 'bag' ? 'bigBox' : 'bag',
                                  itemId: selectedBagItem.itemId,
                                  count: 1,
                                })
                              }
                            >
                              {activeBoxId === 'bag' ? '存1' : '取1'}
                            </button>
                            <button
                              type="button"
                              className="kr2d-btn"
                              style={{ padding: '4px 8px', fontSize: 11 }}
                              onClick={() =>
                                dispatchWithFeedback({
                                  type: 'TRANSFER_ITEM',
                                  fromBox: activeBoxId,
                                  toBox: activeBoxId === 'bag' ? 'bigBox' : 'bag',
                                  itemId: selectedBagItem.itemId,
                                  count: 'all',
                                })
                              }
                            >
                              {activeBoxId === 'bag' ? '全存' : '全取'}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {selectedBagItem.maxDurable !== undefined && selectedBagItem.durable !== undefined && (
                      <div style={{ fontSize: 11, color: '#38BDF8', marginBottom: 4 }}>
                        耐久度：{selectedBagItem.durable} / {selectedBagItem.maxDurable}
                      </div>
                    )}
                    <div style={{ fontSize: 12, color: '#D6CFC2', lineHeight: 1.5 }}>
                      {selectedBagItem.desc || '普通生存物资。'}
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: 12, color: '#A69C8E' }}>
                    {activeBoxId === 'bag' ? '背包空空如也，出门采集些物资吧。' : '大箱子目前为空。'}
                  </div>
                )}
              </div>
            </>
          )}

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
