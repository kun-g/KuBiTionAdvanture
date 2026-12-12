import React, { useEffect, useRef, useState } from 'react';
import { getSeasonLabel, t, type BagItemView, type DomainEvent, type GameCommand, type GameViewModel, type ImprovisedTacticsPort, type PluginContext } from '@kubition/application';
import { createFallbackAssetManifest, type AssetManifestPort } from '../assets/manifest.js';
import { createPixiStage, type PixiStageController, type VisualTab } from '../canvas/pixi-stage.js';
import {
  aggregateCommandLogs,
  createClientAlertLogEntry,
  prependAggregatedLogs,
  type AggregatedLogEntry,
  type LogEntry,
} from './log-formatter.js';
import { DropConfirmModal, type PendingDropItem } from './DropConfirmModal.js';
import { getWinterFacilityBanner, resolveFacilityActionButton } from './facility-status.js';
import { shouldShowBuildingCost, shouldShowRecipeCost, sortBuildList, sortScienceRecipes, sortUpgradeChains } from './list-sorting.js';
import { FacilityPanelShell } from './FacilityPanelShell.js';
import {
  ImprovisedTacticsBench,
  ImprovisedVerdictCard,
  type ImprovisedResolvedEvent,
} from './ImprovisedTacticsBench.js';
import {
  checkCatalystStockSufficient,
  RemixCatalystForgingBar,
  RemixEcologyBanner,
  RemixScienceAssayPanel,
  RemixTacticalDrawer,
  RemixTopMutatorCapsules,
  resolveSelectedCatalyst,
} from './RemixHudWidgets.js';

interface Props {
  readonly ctx: PluginContext;
  readonly manifest?: AssetManifestPort;
  readonly improvisedTactics?: ImprovisedTacticsPort;
  readonly initialEventModalId?: string | null;
}

type SideTab = 'actions' | 'studio' | 'camp' | 'events' | 'bag' | 'log';
type LogFilterTab = 'all' | 'production' | 'combat' | 'alert';
type StudioSubTab = 'make' | 'alchemy' | 'science' | 'magic' | 'cook';
type CampSubTab = 'build' | 'upgrade' | 'farm' | 'trap' | 'alco' | 'utility';





const LOG_COLORS: Record<LogEntry['tone'], string> = {
  info: '#D6CFC2',
  gain: '#4ADE80',
  warn: '#FBBF24',
  danger: '#F87171',
  system: '#2DD4BF',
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

export function Renderer2DView({
  ctx,
  manifest: injectedManifest,
  improvisedTactics,
  initialEventModalId = null,
}: Props): React.ReactElement {
  const [vm, setVm] = useState<GameViewModel>(() => ctx.getViewModel());
  const [outboundMap, setOutboundMap] = useState(false);
  const [sideTab, setSideTab] = useState<SideTab>('bag');
  const [studioTab, setStudioTab] = useState<StudioSubTab>('make');
  const [campSubTab, setCampSubTab] = useState<CampSubTab>('build');
  const [bagContainerTab, setBagContainerTab] = useState<'bag' | 'bigBox'>('bag');
  const [showLockedRecipes, setShowLockedRecipes] = useState(false);
  const [showLockedBuildings, setShowLockedBuildings] = useState(false);
  const [selectedBagItemId, setSelectedBagItemId] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');
  const [logs, setLogs] = useState<AggregatedLogEntry[]>([]);
  const [logFilter, setLogFilter] = useState<LogFilterTab>('all');
  const [unreadAlertCount, setUnreadAlertCount] = useState<number>(0);
  const [animLabel, setAnimLabel] = useState<string | null>(null);
  const [activeEventModal, setActiveEventModal] = useState<{ eventId: string; resolvedDialog?: readonly string[]; unlockedPlaces?: readonly string[]; giftItems?: Readonly<Record<string, number>>; triggerMonsterId?: string } | null>(
    initialEventModalId ? { eventId: initialEventModalId } : null
  );
  const [latestCombatImprovisedVerdict, setLatestCombatImprovisedVerdict] = useState<ImprovisedResolvedEvent | null>(null);
  const [latestEventImprovisedVerdict, setLatestEventImprovisedVerdict] = useState<ImprovisedResolvedEvent | null>(null);
  const [trampModalOpen, setTrampModalOpen] = useState(false);
  const [trampFeedback, setTrampFeedback] = useState<string | null>(null);
  const [activeFacilityId, setActiveFacilityId] = useState<string | null>(null);
  const [highlightedBuildId, setHighlightedBuildId] = useState<string | null>(null);
  const [marketOpen, setMarketOpen] = useState(false);
  const [characterOpen, setCharacterOpen] = useState(false);
  const [pendingDrop, setPendingDrop] = useState<PendingDropItem | null>(null);
  const [selectedMerchant, setSelectedMerchant] = useState<string | null>(null);
  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);
  const [barterQty, setBarterQty] = useState<number>(1);
  const [barterOffers, setBarterOffers] = useState<Record<string, number>>({});
  const [selectedStationRecipeId, setSelectedStationRecipeId] = useState<string | null>(null);
  const [batchCount, setBatchCount] = useState<number>(1);
  const [remixPanelOpen, setRemixPanelOpen] = useState<boolean>(false);
  const [selectedCatalystId, setSelectedCatalystId] = useState<string>('');
  const [sleepHoursInput, setSleepHoursInput] = useState<number>(6);
  const [activeProgress, setActiveProgress] = useState<{ label: string; hours: number; pct: number } | null>(null);
  const progressCommitRef = useRef<(() => void) | null>(null);
  const progressRafRef = useRef<number | null>(null);
  const artManifest = injectedManifest ?? createFallbackAssetManifest();

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<PixiStageController | null>(null);
  const animTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deriveVisualTab = (nextVm: GameViewModel, showMap: boolean): VisualTab => {
    if (nextVm.battle) return 'battle';
    if (nextVm.dungeon.active) return 'dungeon';
    if (nextVm.scene.current === 'place') return 'place';
    return showMap ? 'map' : 'camp';
  };
  const outboundMapRef = useRef(outboundMap);
  outboundMapRef.current = outboundMap;
  const sideTabRef = useRef(sideTab);
  sideTabRef.current = sideTab;
  const logFilterRef = useRef(logFilter);
  logFilterRef.current = logFilter;

  const formatHoursLabel = (hours: number): string => `${Number(hours.toFixed(2))}h`;

  const formatMissingReqs = (reqs: ReadonlyArray<{ readonly name: string; readonly have: number; readonly need: number }>): string => {
    const lacking = reqs.filter((q) => q.have < q.need).map((q) => `${q.name} 缺 ${q.need - q.have}`);
    return lacking.length > 0 ? `材料不足（${lacking.join('、')}）` : '材料不足';
  };

  const checkCommandExecutable = (cmd: GameCommand, curVm: GameViewModel): { readonly ok: boolean; readonly reason?: string } => {
    switch (cmd.type) {
      case 'CRAFT_ITEM': {
        const rec = curVm.studio[cmd.station].find((r) => r.id === cmd.recipeId);
        if (!rec) return { ok: false, reason: '未知配方' };
        const n = Math.floor(cmd.count ?? 1);
        if (!Number.isFinite(n) || n < 1) return { ok: false, reason: '制造数量需至少为 1' };
        if (!rec.unlocked) return { ok: false, reason: rec.disabledReason ?? '尚未解锁该配方' };
        if (n > rec.maxCraftable) {
          const scaled = rec.requirements.map((q) => ({ name: q.name, have: q.have, need: q.need * n }));
          return { ok: false, reason: formatMissingReqs(scaled) };
        }
        if (cmd.catalystItemId) {
          const cat = resolveSelectedCatalyst(curVm, rec, cmd.catalystItemId);
          if (!cat) return { ok: false, reason: '所选触媒不可用（未鉴定秘药需先揭晓后方可作为触媒）' };
          const stock = checkCatalystStockSufficient(rec, cat, n);
          if (!stock.ok) {
            return { ok: false, reason: `触媒不足（${cat.catalystName} 缺 ${stock.totalNeed - cat.haveCount}）` };
          }
        }
        return { ok: true };
      }
      case 'IDENTIFY_ITEM': {
        if (curVm.worldMode !== 'remix' || !curVm.remix) return { ok: false, reason: '仅异变挑战模式支持秘药化验' };
        const cand = curVm.remix.assay.candidates.find((c) => c.publicId === cmd.itemId);
        if (!cand) return { ok: false, reason: '未找到待化验的未知药剂' };
        if (!cand.canAssay) return { ok: false, reason: cand.disabledReason ?? '当前无法进行试剂化验' };
        return { ok: true };
      }
      case 'RESEARCH_SCIENCE': {
        const rec = curVm.studio.science.find((r) => r.id === cmd.scienceId);
        if (!rec) return { ok: false, reason: '未知科技' };
        if (!rec.canExecute) return { ok: false, reason: rec.disabledReason === '材料不足' ? formatMissingReqs(rec.requirements) : (rec.disabledReason ?? '当前无法研发') };
        return { ok: true };
      }
      case 'COOK_RECIPE': {
        const rec = (cmd.recipeIndex !== undefined ? curVm.studio.cook.find((r) => r.recipeIndex === cmd.recipeIndex) : undefined) ?? curVm.studio.cook.find((r) => r.id === cmd.outputItemId);
        if (!rec) return { ok: false, reason: '未知食谱' };
        const n = Math.floor(cmd.count ?? 1);
        if (!Number.isFinite(n) || n < 1) return { ok: false, reason: '烹饪数量需至少为 1' };
        if (n > rec.maxCraftable) {
          const scaled = rec.requirements.map((q) => ({ name: q.name, have: q.have, need: q.need * n }));
          return { ok: false, reason: formatMissingReqs(scaled) };
        }
        return { ok: true };
      }
      case 'BUILD_OR_UPGRADE': {
        const bld = curVm.camp.find((b) => b.buildingId === cmd.buildingId);
        if (!bld) return { ok: false, reason: '未知设施' };
        if (!bld.canExecute) {
          return {
            ok: false,
            reason: `无法建造 ${bld.name}：${bld.disabledReason === '材料不足' ? formatMissingReqs(bld.requirements) : (bld.disabledReason ?? '条件不足')}`,
          };
        }
        return { ok: true };
      }
      case 'UPGRADE_BUILDING_CHAIN': {
        const chain = curVm.upgrades.find((u) => u.chainId === cmd.chainId);
        const next = chain?.nextUpgrade;
        if (!next) return { ok: false, reason: '已升至最高等级' };
        if (!next.canExecute) {
          return {
            ok: false,
            reason: `无法升级 ${next.name}：${next.disabledReason === '材料不足' ? formatMissingReqs(next.requirements) : (next.disabledReason ?? '条件不足')}`,
          };
        }
        return { ok: true };
      }
      case 'COLLECT_RESOURCE': {
        const res = curVm.placeResources.find((r) => r.resourceId === cmd.resourceId);
        if (!res) return { ok: false, reason: '当前地点无此资源' };
        if (!res.canExecute) return { ok: false, reason: res.disabledReason ?? '体力或工具不足，无法采集' };
        return { ok: true };
      }
      case 'SCAVENGE': {
        if (curVm.scene.current !== 'place') return { ok: false, reason: '仅可在野外拾荒' };
        if (!curVm.placeExploration.canScavenge) return { ok: false, reason: '当前无法拾荒（体力或环境不足）' };
        return { ok: true };
      }
      case 'PLANT_CROP': {
        const crop = curVm.facilities.farm.crops.find((c) => c.cropId === cmd.cropId);
        if (crop && !crop.canPlant) return { ok: false, reason: formatMissingReqs(crop.requirements) };
        return { ok: true };
      }
      case 'SET_TRAP': {
        const trap = curVm.facilities.traps.recipes.find((t) => t.trapId === cmd.trapId);
        if (trap && !trap.canSet) return { ok: false, reason: formatMissingReqs(trap.requirements) };
        return { ok: true };
      }
      case 'START_BREWING': {
        const brew = curVm.facilities.alco.recipes.find((r) => r.recipeId === cmd.recipeId);
        if (brew && !brew.canStart) return { ok: false, reason: formatMissingReqs(brew.requirements) };
        return { ok: true };
      }
      case 'DRAW_WELL_WATER': {
        if (curVm.facilities.well.water < 1) return { ok: false, reason: '水井蓄水不足' };
        return { ok: true };
      }
      case 'USE_TOILET': {
        if (cmd.action === 'excrete' && curVm.facilities.toilet.excreteCooldown > 0) return { ok: false, reason: '排泄冷却中' };
        if (cmd.action === 'shower' && (!curVm.facilities.toilet.hasShower || curVm.facilities.toilet.showerCooldown > 0)) return { ok: false, reason: '当前无法淋浴' };
        return { ok: true };
      }
      case 'SLEEP': {
        const h = Math.max(1, Math.min(12, Math.floor(cmd.hours)));
        if (curVm.sleepSummary.isWinter && !curVm.sleepSummary.hasHeatedBed) {
          return { ok: false, reason: '冬季睡觉需要先研发 [火炕]' };
        }
        if (curVm.sleepSummary.isWinter && curVm.sleepSummary.fuelHave < h) {
          return { ok: false, reason: `冬季生火燃料不足（需要 ${curVm.sleepSummary.fuelItemName} ${curVm.sleepSummary.fuelHave}/${h}）` };
        }
        return { ok: true };
      }
      case 'TRANSFER_ITEM':
      case 'TRANSFER_MATERIALS_TO_BOX':
      case 'TRANSFER_ALL_TO_BOX':
      case 'TOGGLE_SECURITY_ITEM': {
        if (!curVm.bigBox.accessible) return { ok: false, reason: '大箱子仅可在营地内使用' };
        return { ok: true };
      }
      default:
        return { ok: true };
    }
  };

  const estimateCommandHours = (cmd: GameCommand): number => {
    const curVm = ctx.getViewModel();
    switch (cmd.type) {
      case 'SLEEP':
        return Math.max(1, Math.min(12, cmd.hours));
      case 'TRAVEL_TO':
        return curVm.places.find((p) => p.placeId === cmd.placeId)?.timeNeed ?? 1;
      case 'RETURN_HOME':
        return curVm.scene.returnHomeHours || 1;
      case 'BUILD_OR_UPGRADE':
        return curVm.camp.find((b) => b.buildingId === cmd.buildingId)?.timeNeed ?? 4;
      case 'UPGRADE_BUILDING_CHAIN':
        return curVm.upgrades.find((u) => u.chainId === cmd.chainId)?.nextUpgrade?.timeNeed ?? 4;
      case 'COLLECT_RESOURCE':
        return curVm.placeResources.find((r) => r.resourceId === cmd.resourceId)?.timeNeed ?? 1;
      case 'SCAVENGE':
        return curVm.placeExploration.scavengeHours || 1.5;
      case 'CRAFT_ITEM': {
        const rec = curVm.studio[cmd.station].find((r) => r.id === cmd.recipeId);
        const unit = rec?.timeCostHours ?? 1;
        const n = Math.max(1, Math.floor(cmd.count ?? 1));
        return Math.max(0.1, Math.round(unit * n * 100) / 100);
      }
      case 'RESEARCH_SCIENCE': {
        const rec = curVm.studio.science.find((r) => r.id === cmd.scienceId);
        return rec?.timeCostHours ?? 2;
      }
      case 'IDENTIFY_ITEM':
        return curVm.remix?.assay.timeHours ?? 1;
      case 'COOK_RECIPE': {
        const rec = (cmd.recipeIndex !== undefined ? curVm.studio.cook.find((r) => r.recipeIndex === cmd.recipeIndex) : undefined) ?? curVm.studio.cook.find((r) => r.id === cmd.outputItemId);
        const unit = rec?.timeCostHours ?? 1;
        const n = Math.max(1, Math.floor(cmd.count ?? 1));
        return Math.max(0.1, Math.round(unit * n * 100) / 100);
      }
      default:
        return 0;
    }
  };

  const cancelProgressAndCommit = (): void => {
    if (progressRafRef.current !== null) {
      cancelAnimationFrame(progressRafRef.current);
      progressRafRef.current = null;
    }
    const fn = progressCommitRef.current;
    progressCommitRef.current = null;
    setActiveProgress(null);
    if (fn) fn();
  };

  const dispatchWithFeedback = (cmd: GameCommand, feedback?: string): void => {
    if (progressCommitRef.current) return;
    const curVm = ctx.getViewModel();
    const preflight = checkCommandExecutable(cmd, curVm);
    if (!preflight.ok) {
      const msg = preflight.reason ?? '当前条件不足，无法执行';
      if (animTimerRef.current) clearTimeout(animTimerRef.current);
      setAnimLabel(`⚠ ${msg}`);
      animTimerRef.current = setTimeout(() => setAnimLabel(null), 1600);
      const errEntry = createClientAlertLogEntry(`无法执行：${msg}`, curVm, 'danger');
      setLogs((prev) => prependAggregatedLogs(prev, [errEntry], 200));
      return;
    }
    const hours = estimateCommandHours(cmd);
    if (hours > 0 && typeof requestAnimationFrame !== 'undefined') {
      const durationMs = Math.max(380, Math.min(2200, Math.round(hours * 360)));
      const label = feedback || '执行中';
      const startTs = performance.now();
      const commit = () => {
        ctx.dispatch(cmd);
      };
      progressCommitRef.current = commit;
      setActiveProgress({ label, hours, pct: 0 });

      const step = (now: number) => {
        const pct = Math.min(100, Math.round(((now - startTs) / durationMs) * 100));
        if (pct >= 100) {
          progressRafRef.current = null;
          const fn = progressCommitRef.current;
          progressCommitRef.current = null;
          setActiveProgress(null);
          if (fn) fn();
        } else {
          setActiveProgress({ label, hours, pct });
          progressRafRef.current = requestAnimationFrame(step);
        }
      };
      progressRafRef.current = requestAnimationFrame(step);
      return;
    }

    const res = ctx.dispatch(cmd);
    if (res.ok && feedback) {
      if (animTimerRef.current) clearTimeout(animTimerRef.current);
      if (progressRafRef.current !== null) cancelAnimationFrame(progressRafRef.current);
      setAnimLabel(feedback);
      animTimerRef.current = setTimeout(() => setAnimLabel(null), 400);
    }
  };

  const handleItemRightClick = (
    e: React.MouseEvent,
    item: GameViewModel['bag']['items'][number],
    sourceBox: 'bag' | 'bigBox'
  ): void => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedBagItemId(item.itemId);
    if (sourceBox === 'bag') {
      if (item.canUse) {
        dispatchWithFeedback({ type: 'USE_ITEM', itemId: item.itemId }, `使用 ${item.name}`);
      } else if (item.equipped && item.equipSlot) {
        dispatchWithFeedback({ type: 'UNEQUIP_SLOT', slot: item.equipSlot }, `卸下 ${item.name}`);
      } else if (item.canEquip) {
        dispatchWithFeedback({ type: 'EQUIP_ITEM', itemId: item.itemId }, `装备 ${item.name}`);
      } else if (vm.bigBox.accessible) {
        dispatchWithFeedback({ type: 'TRANSFER_ITEM', fromBox: 'bag', toBox: 'bigBox', itemId: item.itemId, count: 1 }, `存入 ${item.name}`);
      }
      return;
    }
    if (vm.bigBox.accessible) {
      dispatchWithFeedback({ type: 'TRANSFER_ITEM', fromBox: 'bigBox', toBox: 'bag', itemId: item.itemId, count: 1 }, `取出 ${item.name}`);
    }
  };

  useEffect(() => {
    const manifest = injectedManifest ?? createFallbackAssetManifest();
    const stage = createPixiStage(
      manifest,
      (cmd) => dispatchWithFeedback(cmd, '执行指令中...'),
      (buildingId) => {
        setActiveFacilityId(buildingId);
        setSideTab('bag');
      },
      (buildingId) => {
        setHighlightedBuildId(buildingId);
        setActiveFacilityId('__build__');
        setOutboundMap(false);
        setMarketOpen(false);
        setSideTab('bag');
      },
      () => {
        setMarketOpen(true);
        setActiveFacilityId(null);
        setSideTab('bag');
      }
    );
    stageRef.current = stage;

    if (canvasHostRef.current) {
      void stage.mount(canvasHostRef.current).then(() => {
        stage.update(ctx.getViewModel(), deriveVisualTab(ctx.getViewModel(), outboundMapRef.current));
      });
    }

    const unsub = ctx.subscribe((nextVm: GameViewModel, events: readonly DomainEvent[], command?: GameCommand) => {
      setVm(nextVm);
      if (nextVm.scene.current !== 'home') {
        setActiveFacilityId(null);
      }
      if (nextVm.scene.current === 'place' && !nextVm.battle) {
        setOutboundMap(false);
        setSideTab((prev) => (prev === 'bag' || prev === 'log' ? prev : 'bag'));
        setBagContainerTab('bag');
      } else if (nextVm.scene.current !== 'home') {
        setOutboundMap(false);
        setSideTab((prev) => (prev === 'studio' || prev === 'camp' ? 'actions' : prev));
        setBagContainerTab('bag');
      } else {
        setTrampModalOpen(false);
      }
      const nextShowMap = nextVm.scene.current === 'home' ? outboundMapRef.current : false;
      stage.update(nextVm, deriveVisualTab(nextVm, nextShowMap), events);
      if (events.length > 0) {
        for (const ev of events) {
          if (ev.type === 'COMBAT_STARTED') {
            setLatestCombatImprovisedVerdict(null);
          }
          if (ev.type === 'EVENT_RESOLVED') {
            setActiveEventModal((prev) =>
              prev && prev.eventId === ev.eventId
                ? {
                    eventId: ev.eventId,
                    resolvedDialog: ev.dialog,
                    unlockedPlaces: ev.unlockedPlaces,
                    giftItems: ev.giftItems,
                    triggerMonsterId: ev.triggerMonsterId,
                  }
                : prev
            );
          }
        }
      }
      if (command || events.length > 0) {
        const batch = aggregateCommandLogs(command, events, nextVm);
        if (batch.length > 0) {
          setLogs((prev) => prependAggregatedLogs(prev, batch, 200));
          const alertAdds = batch.filter((b) => b.category === 'alert').length;
          if (
            alertAdds > 0 &&
            !(sideTabRef.current === 'log' && (logFilterRef.current === 'all' || logFilterRef.current === 'alert'))
          ) {
            setUnreadAlertCount((n) => n + alertAdds);
          }
        }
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
    stageRef.current?.update(vm, deriveVisualTab(vm, outboundMap));
  }, [outboundMap, vm]);

  useEffect(() => {
    if (sideTab === 'log' && (logFilter === 'all' || logFilter === 'alert')) {
      setUnreadAlertCount(0);
    }
  }, [sideTab, logFilter]);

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
  const activeBoxId: 'bag' | 'bigBox' = vm.bigBox.accessible && bagContainerTab === 'bigBox' ? 'bigBox' : 'bag';
  const slotCount = Math.max(12, Math.min(20, activeBox.capacity));
  const bagSlots = Array.from({ length: slotCount }, (_, i) => activeBox.items[i] ?? null);
  const selectedBagItem =
    activeBox.items.find((i) => i.itemId === selectedBagItemId) ?? activeBox.items[0] ?? null;

  const statusTip =
    v.hp < 40
      ? '生命垂危，建议及时休息或使用药剂。'
      : v.full < 35
        ? '肚子已经饿得咕咕叫了，尽快补充食物。'
        : v.moist < 35
          ? '口干舌燥，记得及时喝水。'
          : vm.clock.tempStatus.desc;

  return (
    <div className="kr2d-shell">
      <section className="kr2d-main">
        <div className="kr2d-vitals">
          <div className="kr2d-clock">
            <span title={`精确时间：${String(Math.floor(vm.clock.hour)).padStart(2, '0')}:00`}>
              {getSeasonLabel(vm.clock.season)} · 第 {vm.clock.day} 日 {vm.clock.timeOfDayLabel} · {vm.scene.placeName}
            </span>
            <span className="kr2d-pill">
              {vm.clock.isNight ? '🌙' : '☀️'} {String(Math.floor(vm.clock.hour)).padStart(2, '0')}:00 · {vm.clock.weather.label}
            </span>
            {vm.faction.choiceName && (
              <span className="kr2d-pill" style={{ borderColor: '#A78BFA', color: '#C4B5FD' }}>
                阵营：{vm.faction.choiceName}
              </span>
            )}
            <span
              className="kr2d-pill"
              title={`${vm.clock.tempStatus.desc}（温差指数 ${vm.clock.bodyTemp}，<-20 寒冷消耗体力，>20 炎热消耗水分）`}
              style={{ borderColor: tempBadgeColor(vm.clock.tempStatus.id), color: tempBadgeColor(vm.clock.tempStatus.id) }}
            >
              {t('vital.temp')} {vm.clock.tempStatus.label}
            </span>
            <RemixTopMutatorCapsules
              vm={vm}
              expanded={remixPanelOpen}
              onToggle={() => setRemixPanelOpen((prev) => !prev)}
            />
          </div>
          <div className="kr2d-bars">
            {([
              [t('vital.hp'), v.hp, vm.player.maxVitals.hp],
              [t('vital.full'), v.full, vm.player.maxVitals.full],
              [t('vital.moist'), v.moist, vm.player.maxVitals.moist],
              [t('vital.ps'), v.ps, vm.player.maxVitals.ps],
              [t('vital.san'), v.san, vm.player.maxVitals.san],
            ] as const).map(([lbl, val, maxVal]) => {
              const pct = Math.max(0, Math.min(100, (val / Math.max(1, maxVal)) * 100));
              return (
                <div className="kr2d-vital" key={lbl}>
                  <div className="kr2d-vital-row">
                    <span>{lbl}</span>
                    <strong>
                      {Math.round(val)}
                      {maxVal > 100 && <span style={{ opacity: 0.65, fontSize: 10.5, fontWeight: 500 }}> / {Math.round(maxVal)}</span>}
                    </strong>
                  </div>
                  <div className="kr2d-track"><div className="kr2d-fill" style={{ width: `${pct}%`, background: vitalColor(pct) }} /></div>
                </div>
              );
            })}
          </div>
        </div>
        <RemixTacticalDrawer
          vm={vm}
          expanded={remixPanelOpen}
          onClose={() => setRemixPanelOpen(false)}
        />

        <div className="kr2d-tabs desktop-only" style={{ justifyContent: 'space-between', alignItems: 'center', padding: '6px 12px' }}>
          <div style={{ fontSize: 12.5, fontWeight: 600, color: '#F2EDE4' }}>
            {vm.battle
              ? `${vm.battle.isElite ? '⚡ 精英乱入：' : '⚔️ 遭遇战斗：'}${vm.battle.monsterName ?? '敌人'}`
              : vm.dungeon.active
                ? `🕯️ 古老地牢 · 第 ${vm.dungeon.stairCount}/${vm.dungeon.maxFloor} 层`
                : vm.scene.current === 'place'
                  ? `🌲 野外探索：${vm.scene.placeName}`
                  : outboundMap
                    ? '🗺️ 出门选点（选择目的地出发）'
                    : '🏕️ 营地（家）'}
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {!vm.battle && !vm.dungeon.active && (
              <button
                type="button"
                className={`kr2d-btn ${characterOpen ? 'primary' : ''}`}
                style={{ padding: '3px 10px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                onClick={() => {
                  setCharacterOpen((v) => !v);
                  setMarketOpen(false);
                  setActiveFacilityId(null);
                }}
              >
                {artManifest.resolvePlayerPortrait() && (
                  <img
                    src={artManifest.resolvePlayerPortrait()!}
                    alt="角色"
                    style={{ width: 16, height: 16, borderRadius: '50%', objectFit: 'cover', border: '1px solid #D97706' }}
                  />
                )}
                <span>{characterOpen ? '关闭角色' : '角色'}</span>
              </button>
            )}
            {vm.scene.current === 'home' && !vm.battle && !vm.dungeon.active && (
              <>
                {vm.market.unlocked && (
                  <button
                    type="button"
                    className={`kr2d-btn ${marketOpen ? 'primary' : ''}`}
                    style={{ padding: '4px 11px', fontSize: 12 }}
                    onClick={() => {
                      setMarketOpen((v) => !v);
                      setActiveFacilityId(null);
                    }}
                  >
                    {marketOpen ? '关闭集市' : '集市'}
                  </button>
                )}
                <button
                  type="button"
                  className={`kr2d-btn ${activeFacilityId === '__build__' ? 'primary' : ''}`}
                  style={{ padding: '4px 11px', fontSize: 12, position: 'relative' }}
                  onClick={() => {
                    if (activeFacilityId === '__build__') {
                      setActiveFacilityId(null);
                    } else {
                      setHighlightedBuildId(null);
                      setOutboundMap(false);
                      setMarketOpen(false);
                      setActiveFacilityId('__build__');
                    }
                  }}
                >
                  {activeFacilityId === '__build__' ? '返回营地' : '建造'}
                  {activeFacilityId !== '__build__' && vm.camp.some((b) => !b.owned && b.canBuild) && (
                    <span
                      title="有可建造的新设施"
                      style={{
                        position: 'absolute',
                        top: -2,
                        right: -2,
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        background: '#F59E0B',
                        boxShadow: '0 0 5px #F59E0B',
                      }}
                    />
                  )}
                </button>
                <button
                  type="button"
                  className={`kr2d-btn ${outboundMap ? '' : 'primary'}`}
                  style={{ padding: '4px 12px', fontSize: 12 }}
                  onClick={() => {
                    setActiveFacilityId(null);
                    setOutboundMap((v) => !v);
                  }}
                >
                  {outboundMap ? '返回营地' : '出门'}
                </button>
              </>
            )}
            {vm.scene.current === 'place' && !vm.battle && (
              <button
                type="button"
                className="kr2d-btn primary"
                style={{ padding: '4px 12px', fontSize: 12 }}
                onClick={() => dispatchWithFeedback({ type: 'RETURN_HOME' }, `返回营地 (${vm.scene.returnHomeHours}h)`)}
              >
                回家（耗时 {vm.scene.returnHomeHours}h）
              </button>
            )}
          </div>
        </div>

        <div className="kr2d-stage-wrap">
          <div className={`kr2d-canvas-frame ${(marketOpen || activeFacilityId || vm.atAcademy) ? 'subview-open' : ''}`}>
            <div ref={canvasHostRef} style={{ width: '100%', height: '100%' }} />
            {characterOpen && !vm.battle && !vm.dungeon.active && (
              <FacilityPanelShell
                borderColor="#D97706"
                inset={10}
                zIndex={9}
                backLabel="← 关闭角色"
                onBack={() => setCharacterOpen(false)}
                title={
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                    {artManifest.resolvePlayerPortrait() && (
                      <img
                        src={artManifest.resolvePlayerPortrait()!}
                        alt="冒险者"
                        style={{ width: 32, height: 32, borderRadius: 8, objectFit: 'cover', border: '1px solid #D97706' }}
                      />
                    )}
                    <div>
                      <strong style={{ fontSize: 14.5, color: '#FDE68A' }}>🛡️ 角色属性 · 装备与技能</strong>
                      <div style={{ fontSize: 11, color: '#A69C8E' }}>
                        第 {vm.character.stats.generation + 1} 周目 · 存活第 {vm.clock.day} 日
                      </div>
                    </div>
                  </div>
                }
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#FDE68A', marginBottom: 6 }}>
                      当前穿戴装备（6 独立槽位）
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 6 }}>
                      {vm.character.slots.map((s) => {
                        const icon = s.item ? artManifest.resolveItemIcon(s.item.iconKey ?? s.item.itemId) : undefined;
                        return (
                          <div
                            key={s.slot}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              padding: '7px 9px',
                              borderRadius: 8,
                              background: '#141210',
                              border: `1px solid ${s.item ? '#574636' : '#2C2722'}`,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                              <div style={{ width: 34, height: 34, borderRadius: 6, background: '#1C1917', border: '1px solid #36312B', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                {icon ? (
                                  <img src={icon} alt={s.item?.name ?? s.slotLabel} style={{ width: 28, height: 28, objectFit: 'contain' }} />
                                ) : (
                                  <span style={{ fontSize: 10, color: '#78716C' }}>{s.slotLabel}</span>
                                )}
                              </div>
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontSize: 12, fontWeight: 700, color: s.item ? '#F59E0B' : '#78716C' }}>
                                  <span style={{ fontSize: 10.5, color: '#A69C8E', fontWeight: 500, marginRight: 5 }}>[{s.slotLabel}]</span>
                                  {s.item ? s.item.name : '空槽'}
                                </div>
                                {s.item && s.item.maxDurable !== undefined && s.item.durable !== undefined && (
                                  <div style={{ marginTop: 3, height: 3, borderRadius: 99, background: '#2A2520', overflow: 'hidden' }}>
                                    <div style={{ width: `${Math.max(0, Math.min(100, (s.item.durable / Math.max(1, s.item.maxDurable)) * 100))}%`, height: '100%', background: '#38BDF8' }} />
                                  </div>
                                )}
                                {s.item && s.item.statPills.length > 0 && (
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3, marginTop: 3 }}>
                                    {s.item.statPills.slice(0, 3).map((p, pi) => (
                                      <span key={`${s.slot}-p-${pi}`} style={{ fontSize: 9.5, color: p.tone === 'pos' ? '#4ADE80' : p.tone === 'neg' ? '#F87171' : '#FDE68A', background: '#1E1A16', border: '1px solid #3B352E', borderRadius: 999, padding: '0 5px' }}>
                                        {p.label}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                            {s.item && (
                              <button
                                type="button"
                                className="kr2d-btn"
                                style={{ padding: '3px 8px', fontSize: 11, flexShrink: 0 }}
                                onClick={() => dispatchWithFeedback({ type: 'UNEQUIP_SLOT', slot: s.slot }, `卸下 ${s.item!.name}`)}
                              >
                                卸下
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#2DD4BF', marginBottom: 6 }}>
                      实时汇总属性
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(145px, 1fr))', gap: 6 }}>
                      {[
                        ['总减伤', `${vm.character.stats.damageReductionPct}%`, '#4ADE80'],
                        ['近战加成', `+${vm.character.stats.meleeBonusPct}%`, '#F59E0B'],
                        ['远程加成', `+${vm.character.stats.shootBonusPct}%`, '#38BDF8'],
                        ['魔法加成', `+${vm.character.stats.magicBonusPct}%`, '#C084FC'],
                        ['射程加成', `+${vm.character.stats.rangeBonus}`, '#FDE68A'],
                        ['保暖修正', `${vm.character.stats.tempBuff >= 0 ? '+' : ''}${vm.character.stats.tempBuff}`, '#FB923C'],
                        ['移动加速', `+${vm.character.stats.travelSpeedBonusPct}%`, '#2DD4BF'],
                        ['采集加速', `+${vm.character.stats.collectSpeedBonusPct}%`, '#4ADE80'],
                        ['制造加速', `+${vm.character.stats.makeSpeedBonusPct}%`, '#FDE68A'],
                        ['烹饪加速', `+${vm.character.stats.cookSpeedBonusPct}%`, '#FB923C'],
                        ['逃跑加成', `+${vm.character.stats.runBonusPct}%`, '#93C5FD'],
                        ['轮回次数', `${vm.character.stats.generation} 次`, '#C4B5FD'],
                      ].map(([k, val, col]) => (
                        <div key={k} style={{ padding: '6px 9px', borderRadius: 7, background: '#141210', border: '1px solid #2C2722', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5 }}>
                          <span style={{ color: '#A69C8E' }}>{k}</span>
                          <strong style={{ color: col }}>{val}</strong>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#C4B5FD', marginBottom: 6 }}>
                      技能等级（{vm.skills.length} 项）
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 5 }}>
                      {vm.skills.map((sk) => (
                        <div key={`char-sk-${sk.skillId}`} style={{ padding: '6px 8px', borderRadius: 7, background: '#141210', border: `1px solid ${sk.level > 0 ? '#4C1D95' : '#2C2722'}` }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                            <strong style={{ color: sk.level > 0 ? '#F2EDE4' : '#A69C8E' }}>{sk.name}</strong>
                            <span style={{ color: sk.level > 0 ? '#2DD4BF' : '#78716C', fontWeight: 700, fontSize: 11 }}>Lv.{sk.level}</span>
                          </div>
                          <div style={{ fontSize: 10.5, color: '#A69C8E', marginTop: 2 }}>{sk.desc}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#4ADE80', marginBottom: 6 }}>
                      已生效生存科技（{vm.character.activeTechs.length} 项）
                    </div>
                    {vm.character.activeTechs.length === 0 ? (
                      <div style={{ fontSize: 11.5, color: '#78716C' }}>尚未研发任何生存科技，可在营地科研台解锁。</div>
                    ) : (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {vm.character.activeTechs.map((tk) => (
                          <div key={tk.id} title={tk.desc} style={{ padding: '4px 9px', borderRadius: 6, background: '#141210', border: '1px solid #1F4E48', fontSize: 11.5, color: '#5EEAD4' }}>
                            {tk.name}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </FacilityPanelShell>
            )}

            {vm.atAcademy && !vm.battle && !vm.dungeon.active && (
              <FacilityPanelShell
                borderColor="#7C3AED"
                inset={10}
                zIndex={8}
                backLabel={`← 回家 (${vm.scene.returnHomeHours}h)`}
                onBack={() => dispatchWithFeedback({ type: 'RETURN_HOME' }, `返回营地 (${vm.scene.returnHomeHours}h)`)}
                title={
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 14.5, color: '#FDE68A' }}>🎓 学院 · 技能进修</strong>
                    <span style={{ fontSize: 11.5, color: '#D6CFC2', background: '#141210', border: '1px solid #443E36', borderRadius: 999, padding: '2px 9px' }}>
                      持有 {vm.skills[0]?.costItemName ?? '金币'}：<strong style={{ color: '#FDE68A' }}>{vm.skills[0]?.costHave ?? 0}</strong>
                    </span>
                  </div>
                }
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {vm.skills.map((sk) => (
                    <div
                      key={sk.skillId}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: '#141210',
                        border: `1px solid ${sk.canLearn ? '#574636' : '#2C2722'}`,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 13, fontWeight: 700, color: '#F2EDE4' }}>{sk.name}</span>
                          <span style={{ fontSize: 11, fontWeight: 700, color: '#2DD4BF', background: '#132A27', border: '1px solid #1F4E48', borderRadius: 999, padding: '0 6px' }}>
                            Lv.{sk.level}
                          </span>
                          {sk.isTalent && (
                            <span style={{ fontSize: 10, fontWeight: 600, color: '#C4B5FD', background: '#231A33', border: '1px solid #4C1D95', borderRadius: 999, padding: '0 6px' }}>
                              天赋
                            </span>
                          )}
                          {sk.maxed && (
                            <span style={{ fontSize: 10, fontWeight: 600, color: '#4ADE80' }}>已满级</span>
                          )}
                        </div>
                        {sk.desc && (
                          <div style={{ fontSize: 11.5, color: '#C4BCB0', marginTop: 2 }}>{sk.desc}</div>
                        )}
                        {!sk.maxed && (
                          <div style={{ fontSize: 11, marginTop: 3 }}>
                            <span style={{ color: sk.costHave >= sk.costCount ? '#4ADE80' : '#F87171', fontWeight: 600 }}>
                              {sk.costItemName} 需{sk.costCount}/有{sk.costHave}
                            </span>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className={`kr2d-btn ${sk.canLearn ? 'primary' : ''}`}
                        style={{ padding: '4px 12px', fontSize: 11.5, flexShrink: 0 }}
                        disabled={!sk.canLearn}
                        onClick={() => dispatchWithFeedback({ type: 'LEARN_SKILL', skillId: sk.skillId }, `${sk.level > 0 ? '升级' : '学习'} ${sk.name}`)}
                      >
                        {sk.maxed ? '已满级' : sk.level > 0 ? '升级' : '学习'}
                      </button>
                    </div>
                  ))}
                </div>
              </FacilityPanelShell>
            )}

            {vm.scene.current === 'place' && !vm.atAcademy && !vm.battle && !vm.dungeon.active && (
              <div
                style={{
                  position: 'absolute',
                  inset: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  pointerEvents: 'none',
                  zIndex: 4,
                  gap: 8,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 8,
                    pointerEvents: 'auto',
                    maxHeight: '62%',
                    overflowY: 'auto',
                  }}
                >
                  <div
                    style={{
                      flex: '1 1 260px',
                      background: 'rgba(20, 18, 15, 0.86)',
                      border: '1px solid #4A4238',
                      borderRadius: 8,
                      padding: '8px 10px',
                      backdropFilter: 'blur(3px)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: '#FDE68A' }}>🧭 {vm.scene.placeName} · 实景探索</span>
                    </div>
                    {vm.worldMode === 'remix' && vm.placeExploration.ecology && (
                      <div style={{ marginBottom: 6 }}>
                        <RemixEcologyBanner ecology={vm.placeExploration.ecology} compact />
                      </div>
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))', gap: 6 }}>
                      {vm.placeResources.map((r) => (
                        <div
                          key={r.resourceId}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 6,
                            padding: '5px 8px',
                            borderRadius: 6,
                            background: 'rgba(34, 30, 26, 0.9)',
                            border: '1px solid #36312B',
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12, fontWeight: 600, color: '#F2EDE4' }}>
                              {r.name} <span style={{ fontSize: 10.5, color: '#A69C8E' }}>{r.remaining}/{r.cap}</span>
                              <span style={{ fontSize: 10.5, color: r.regen.color, marginLeft: 5 }}>
                                {r.regen.label}
                              </span>
                            </div>
                            <div style={{ fontSize: 10.5, color: '#D6CFC2', marginTop: 1 }}>
                              产出：{r.yields.map((y) => `${y.name} ${y.count}`).join(' · ')}
                            </div>
                            <div style={{ fontSize: 10, color: '#A69C8E', marginTop: 1, display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                              <span>{r.timeNeed}h</span>
                              {r.toolRequirements.map((req, ri) => (
                                <span key={`${r.resourceId}-req-${ri}`} style={{ color: req.satisfied ? '#4ADE80' : '#F87171', fontWeight: req.satisfied ? 500 : 700 }}>
                                  {req.label}
                                </span>
                              ))}
                            </div>
                          </div>
                          <button
                            type="button"
                            className={`kr2d-btn ${r.canExecute ? 'primary' : ''}`}
                            style={{ padding: '3px 9px', fontSize: 11, flexShrink: 0 }}
                            disabled={!r.canExecute}
                            title={r.disabledReason}
                            onClick={() =>
                              dispatchWithFeedback(
                                { type: 'COLLECT_RESOURCE', placeId: vm.scene.placeId!, resourceId: r.resourceId, times: 1 },
                                `${r.actionLabel} ${r.name}`
                              )
                            }
                          >
                            {r.actionLabel}
                          </button>
                        </div>
                      ))}

                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 6,
                          padding: '5px 8px',
                          borderRadius: 6,
                          background: 'rgba(34, 30, 26, 0.9)',
                          border: '1px solid #4A4238',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 12, fontWeight: 600, color: '#FDE68A' }}>拾荒</div>
                          <div style={{ fontSize: 10.5, color: '#D6CFC2', marginTop: 1 }}>
                            产出：{vm.placeExploration.scavengeSummary}
                          </div>
                          <div style={{ fontSize: 10, color: '#A69C8E', marginTop: 1, display: 'flex', gap: 6 }}>
                            <span>{vm.placeExploration.scavengeHours}h</span>
                            <span style={{ color: vm.player.vitals.ps >= vm.placeExploration.scavengePsCost ? '#4ADE80' : '#F87171', fontWeight: 600 }}>
                              {t('vital.ps')} {vm.placeExploration.scavengePsCost}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`kr2d-btn ${vm.placeExploration.canScavenge ? 'primary' : ''}`}
                          style={{ padding: '3px 9px', fontSize: 11, flexShrink: 0 }}
                          disabled={!vm.placeExploration.canScavenge}
                          onClick={() => dispatchWithFeedback({ type: 'SCAVENGE', placeId: vm.scene.placeId! }, '野外拾荒')}
                        >
                          拾荒
                        </button>
                      </div>

                      {vm.placeExploration.huntSummary !== '暂无野兽出没' && (
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 6,
                            padding: '5px 8px',
                            borderRadius: 6,
                            background: 'rgba(38, 24, 22, 0.9)',
                            border: '1px solid #7F1D1D',
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12, fontWeight: 600, color: '#FCA5A5' }}>狩猎</div>
                            <div style={{ fontSize: 10.5, color: '#D6CFC2', marginTop: 1 }}>
                              出没：{vm.placeExploration.huntSummary}
                            </div>
                            <div style={{ fontSize: 10, color: '#A69C8E', marginTop: 1, display: 'flex', gap: 6 }}>
                              <span>1h</span>
                              <span style={{ color: vm.player.vitals.ps >= vm.placeExploration.huntPsCost ? '#4ADE80' : '#F87171', fontWeight: 600 }}>
                                {t('vital.ps')} {vm.placeExploration.huntPsCost}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="kr2d-btn"
                            style={{ padding: '3px 9px', fontSize: 11, flexShrink: 0, borderColor: '#B91C1C', color: '#FCA5A5' }}
                            disabled={!vm.placeExploration.canHunt}
                            onClick={() => dispatchWithFeedback({ type: 'HUNT', placeId: vm.scene.placeId! }, '主动狩猎')}
                          >
                            狩猎
                          </button>
                        </div>
                      )}
                    </div>
                    {(vm.placeExploration.hasTramp || vm.events.length > 0 || vm.thief.canAttempt) && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 7, paddingTop: 6, borderTop: '1px dashed #36312B' }}>
                        {vm.placeExploration.hasTramp && (
                          <button
                            type="button"
                            className="kr2d-btn primary"
                            style={{ padding: '4px 10px', fontSize: 11.5 }}
                            onClick={() => {
                              setTrampFeedback(null);
                              setTrampModalOpen(true);
                            }}
                          >
                            {(() => { const url = artManifest.resolveNpcPortrait(vm.placeExploration.tramp.npcPortraitId ?? undefined); return url ? <img src={url} alt="流浪汉" style={{ width: 18, height: 18, borderRadius: '50%', objectFit: 'cover', verticalAlign: 'middle', marginRight: 5 }} /> : null; })()}饥饿的流浪汉 ({vm.placeExploration.tramp.foodValue}/{vm.placeExploration.tramp.targetValue})
                          </button>
                        )}
                        {vm.thief.atTheftPlace && vm.thief.unlocked && (
                          <button
                            type="button"
                            className="kr2d-btn"
                            style={{ padding: '4px 10px', fontSize: 11.5, borderColor: '#D97706', color: '#FDE68A' }}
                            disabled={!vm.thief.canAttempt}
                            onClick={() => dispatchWithFeedback({ type: 'ATTEMPT_THEFT' }, '暗影潜行')}
                          >
                            🗡️ 银溪镇偷窃 ({vm.thief.successChancePct}%)
                          </button>
                        )}
                        {vm.events
                          .filter((e) => (e.forever || !e.experienced) && e.eventId !== vm.placeExploration.tramp.eventId)
                          .slice(0, 8)
                          .map((ev) => {
                            const npcUrl = artManifest.resolveNpcPortrait(ev.npcPortraitId);
                            return (
                              <button
                                key={ev.eventId}
                                type="button"
                                className="kr2d-btn"
                                style={{ padding: '3px 9px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                onClick={() => setActiveEventModal({ eventId: ev.eventId })}
                              >
                                {npcUrl ? (
                                  <img src={npcUrl} alt={ev.name} style={{ width: 18, height: 18, borderRadius: '50%', objectFit: 'cover', border: '1px solid #574636' }} />
                                ) : (
                                  <span>💬</span>
                                )}
                                <span>{ev.name}</span>
                              </button>
                            );
                          })}
                      </div>
                    )}
                  </div>
                </div>

                {vm.groundLoot.length > 0 && (
                  <div
                    style={{
                      pointerEvents: 'auto',
                      background: 'rgba(28, 22, 16, 0.92)',
                      border: '1px solid #D97706',
                      borderRadius: 8,
                      padding: '7px 10px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: '#FDE68A' }}>
                        🎒 临时拾取箱（背包 {vm.bag.used}/{vm.bag.capacity} · 离开将丢弃）
                      </span>
                      <button
                        type="button"
                        className="kr2d-btn primary"
                        style={{ padding: '3px 9px', fontSize: 11 }}
                        onClick={() => dispatchWithFeedback({ type: 'TAKE_GROUND_LOOT', itemId: 'all', count: 'all' }, '全部拾取')}
                      >
                        全部拾取
                      </button>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {vm.groundLoot.map((g) => (
                        <div
                          key={g.itemId}
                          title="右键快捷拾取"
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            dispatchWithFeedback({ type: 'TAKE_GROUND_LOOT', itemId: g.itemId, count: 'all' }, `拾取 ${g.name}`);
                          }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '3px 7px',
                            borderRadius: 6,
                            background: '#1C1917',
                            border: '1px solid #4A4238',
                            fontSize: 11.5,
                          }}
                        >
                          {artManifest.resolveItemIcon(g.iconKey ?? g.itemId) && (
                            <img src={artManifest.resolveItemIcon(g.iconKey ?? g.itemId)!} alt={g.name} style={{ width: 20, height: 20, objectFit: 'contain' }} />
                          )}
                          <span>{g.name} <strong style={{ color: '#4ADE80' }}>×{g.count}</strong></span>
                          <button
                            type="button"
                            className="kr2d-btn"
                            style={{ padding: '1px 6px', fontSize: 10.5 }}
                            onClick={() => dispatchWithFeedback({ type: 'TAKE_GROUND_LOOT', itemId: g.itemId, count: 'all' })}
                          >
                            拾取
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}



            {marketOpen && vm.market.unlocked && !vm.battle && !vm.dungeon.active && (() => {
              const merchants = [...new Set(vm.market.trades.map((t) => t.merchantName))];
              const curMerchant = (selectedMerchant && merchants.includes(selectedMerchant)) ? selectedMerchant : (merchants[0] ?? null);
              const merchantWares = vm.market.trades.filter((t) => t.merchantName === curMerchant);
              const curWare = merchantWares.find((t) => t.tradeId === selectedTradeId) ?? merchantWares[0] ?? null;
              const safeQty = Math.max(1, Math.min(curWare?.stock || 1, Math.floor(barterQty || 1)));
              const wantTotal = curWare ? Math.round(curWare.giveItemValue * safeQty * 100) / 100 : 0;
              const offerEntries = Object.entries(barterOffers)
                .filter(([, n]) => n > 0)
                .map(([itemId, n]) => {
                  const bagIt = vm.bag.items.find((i) => i.itemId === itemId);
                  const unitVal = bagIt?.tradeValue ?? 0;
                  return { itemId, name: bagIt?.name ?? (vm.nameLookup[itemId] ?? itemId), count: n, maxHave: bagIt?.count ?? 0, unitVal };
                });
              const offerTotal = Math.round(offerEntries.reduce((sum, e) => sum + e.unitVal * e.count, 0) * 100) / 100;
              const allHaveEnough = offerEntries.every((e) => e.count <= e.maxHave);
              const canDeal = Boolean(curWare && curWare.stock >= safeQty && offerTotal >= wantTotal && wantTotal > 0 && allHaveEnough);
              const merchantPortrait = artManifest.resolveNpcPortrait('merchant');

              return (
                <FacilityPanelShell
                  borderColor="#D97706"
                  zIndex={9}
                  inset={10}
                  backLabel="← 返回大地图"
                  onBack={() => setMarketOpen(false)}
                  title={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      {merchantPortrait && (
                        <img src={merchantPortrait} alt="集市商人" style={{ width: 42, height: 42, borderRadius: 8, objectFit: 'cover', border: '1px solid #D97706' }} />
                      )}
                      <div>
                        <strong style={{ fontSize: 14.5, color: '#FDE68A' }}>🏪 银溪集市 · 以物易物</strong>
                        <div style={{ fontSize: 11, color: '#A69C8E' }}>
                          抵价券按原价 30 满额抵扣 · 其余物资按 {Math.round(vm.market.tradeMul * 100)}% 折算价值
                        </div>
                      </div>
                    </div>
                  }
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>

                  {merchants.length === 0 ? (
                    <div style={{ padding: '24px 12px', textAlign: 'center', fontSize: 13, color: '#A69C8E', background: '#141210', borderRadius: 8, border: '1px dashed #36312B' }}>
                      今日暂无商队来访，次日再来查看
                    </div>
                  ) : (
                    <>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {merchants.map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`kr2d-btn ${curMerchant === m ? 'primary' : ''}`}
                        style={{ padding: '3px 10px', fontSize: 11.5 }}
                        onClick={() => {
                          setSelectedMerchant(m);
                          setSelectedTradeId(null);
                          setBarterQty(1);
                        }}
                      >
                        {m}
                      </button>
                    ))}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, flex: 1, minHeight: 0 }}>
                    <div style={{ background: '#141210', border: '1px solid #36312B', borderRadius: 8, padding: 10, overflowY: 'auto' }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: '#FDE68A', marginBottom: 6 }}>
                        商人货架{curWare ? `（约 ${curWare.refreshRemainingHours}h 后补货）` : ''}
                      </div>
                      {merchantWares.map((w) => {
                        const isSel = curWare?.tradeId === w.tradeId;
                        const icon = artManifest.resolveItemIcon(w.giveItemId);
                        return (
                          <div
                            key={w.tradeId}
                            onClick={() => {
                              setSelectedTradeId(w.tradeId);
                              setBarterQty(1);
                            }}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 6,
                              padding: '6px 8px',
                              marginBottom: 5,
                              borderRadius: 6,
                              background: isSel ? '#26201B' : '#1A1714',
                              border: `1px solid ${isSel ? '#D95D24' : '#2C2722'}`,
                              cursor: 'pointer',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                              {icon && <img src={icon} alt={w.giveItemName} style={{ width: 22, height: 22, objectFit: 'contain' }} />}
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: 12, fontWeight: 700 }}>{w.giveItemName}</div>
                                <div style={{ fontSize: 10.5, color: '#A69C8E' }}>价值 {w.giveItemValue} · 余 {w.stock}/{w.maxStock}</div>
                              </div>
                            </div>
                            {isSel && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }} onClick={(e) => e.stopPropagation()}>
                                <button type="button" className="kr2d-btn" style={{ padding: '1px 6px', fontSize: 11 }} onClick={() => setBarterQty((q) => Math.max(1, q - 1))}>-</button>
                                <span style={{ fontSize: 12, fontWeight: 700, minWidth: 20, textAlign: 'center' }}>{safeQty}</span>
                                <button type="button" className="kr2d-btn" style={{ padding: '1px 6px', fontSize: 11 }} onClick={() => setBarterQty((q) => Math.min(Math.max(1, w.stock), q + 1))}>+</button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div style={{ background: '#141210', border: '1px solid #36312B', borderRadius: 8, padding: 10, overflowY: 'auto' }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: '#93C5FD', marginBottom: 6 }}>
                        玩家出价槽（点击背包物资加入）
                      </div>
                      {offerEntries.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 8, paddingBottom: 8, borderBottom: '1px solid #2C2722' }}>
                          {offerEntries.map((e) => (
                            <div key={e.itemId} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 7px', borderRadius: 6, background: '#26201B', border: '1px solid #574636', fontSize: 11 }}>
                              <span>{e.name} ×{e.count} ({Math.round(e.unitVal * e.count * 10) / 10})</span>
                              <button
                                type="button"
                                className="kr2d-btn"
                                style={{ padding: '0 4px', fontSize: 10 }}
                                onClick={() =>
                                  setBarterOffers((prev) => {
                                    const next = { ...prev };
                                    if ((next[e.itemId] ?? 0) <= 1) delete next[e.itemId];
                                    else next[e.itemId] = next[e.itemId]! - 1;
                                    return next;
                                  })
                                }
                              >
                                -
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {vm.bag.items.filter((it) => it.tradeValue > 0).map((it) => {
                          const offered = barterOffers[it.itemId] ?? 0;
                          return (
                            <div key={it.itemId} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, padding: '4px 6px', borderRadius: 6, background: '#1A1714', border: '1px solid #2C2722', fontSize: 11 }}>
                              <span style={{ minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {it.name} ×{it.count} <span style={{ color: '#A69C8E' }}>(折价 {it.tradeValue})</span>
                              </span>
                              <div style={{ display: 'flex', gap: 3, flexShrink: 0 }}>
                                <button
                                  type="button"
                                  className="kr2d-btn"
                                  style={{ padding: '1px 5px', fontSize: 10 }}
                                  disabled={offered <= 0}
                                  onClick={() =>
                                    setBarterOffers((prev) => {
                                      const next = { ...prev };
                                      if ((next[it.itemId] ?? 0) <= 1) delete next[it.itemId];
                                      else next[it.itemId] = next[it.itemId]! - 1;
                                      return next;
                                    })
                                  }
                                >
                                  -1
                                </button>
                                <button
                                  type="button"
                                  className="kr2d-btn"
                                  style={{ padding: '1px 5px', fontSize: 10 }}
                                  disabled={offered >= it.count}
                                  onClick={() => setBarterOffers((prev) => ({ ...prev, [it.itemId]: Math.min(it.count, (prev[it.itemId] ?? 0) + 1) }))}
                                >
                                  +1
                                </button>
                                <button
                                  type="button"
                                  className="kr2d-btn"
                                  style={{ padding: '1px 5px', fontSize: 10 }}
                                  disabled={offered >= it.count}
                                  onClick={() => setBarterOffers((prev) => ({ ...prev, [it.itemId]: Math.min(it.count, (prev[it.itemId] ?? 0) + 10) }))}
                                >
                                  +10
                                </button>
                                <button
                                  type="button"
                                  className="kr2d-btn"
                                  style={{ padding: '1px 5px', fontSize: 10 }}
                                  disabled={offered >= it.count}
                                  onClick={() => setBarterOffers((prev) => ({ ...prev, [it.itemId]: it.count }))}
                                >
                                  全放
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 10px', borderRadius: 8, background: '#141210', border: '1px solid #574636', flexWrap: 'wrap' }}>
                    <div style={{ fontSize: 12.5 }}>
                      我方出价总值：
                      <strong style={{ color: offerTotal >= wantTotal && wantTotal > 0 ? '#4ADE80' : '#F87171', marginRight: 10 }}>{offerTotal}</strong>
                      换取货品总值：
                      <strong style={{ color: '#FDE68A' }}>{wantTotal}</strong>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="kr2d-btn"
                        style={{ padding: '4px 10px', fontSize: 11.5 }}
                        onClick={() => setBarterOffers({})}
                      >
                        清空出价
                      </button>
                      <button
                        type="button"
                        className={`kr2d-btn ${canDeal ? 'primary' : ''}`}
                        style={{ padding: '4px 14px', fontSize: 12 }}
                        disabled={!canDeal}
                        onClick={() => {
                          if (!curWare) return;
                          const res = ctx.dispatch({ type: 'EXECUTE_BARTER', tradeId: curWare.tradeId, count: safeQty, offerItems: barterOffers });
                          if (res.ok) {
                            setBarterOffers({});
                            setBarterQty(1);
                          }
                        }}
                      >
                        成交
                      </button>
                    </div>
                  </div>
                    </>
                  )}
                  </div>
                </FacilityPanelShell>
              );
            })()}

            {vm.scene.current === 'home' && !outboundMap && !vm.battle && !vm.dungeon.active && activeFacilityId === '__build__' && (() => {
              const buildList = sortBuildList(vm.camp.filter((b) => !b.owned || b.buildingId === highlightedBuildId));
              return (
                <FacilityPanelShell
                  onBack={() => setActiveFacilityId(null)}
                  title={
                    <strong style={{ fontSize: 14.5, color: '#FDE68A' }}>
                      🔨 营地建造（待建 {vm.camp.filter((b) => !b.owned).length} 项）
                    </strong>
                  }
                >

                  {buildList.length === 0 ? (
                    <div style={{ fontSize: 12.5, color: '#4ADE80', padding: '16px 0' }}>
                      营地全部基础设施均已建造完成！
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 2 }}>
                      {buildList.map((b, idx) => {
                        const vis = artManifest.resolveBuilding(b.buildingId, idx);
                        const isHi = highlightedBuildId === b.buildingId;
                        return (
                          <div
                            key={b.buildingId}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'minmax(110px, 1fr) minmax(110px, 1.1fr) minmax(130px, 1.5fr) auto',
                              alignItems: 'center',
                              gap: 8,
                              padding: '8px 10px',
                              borderRadius: 8,
                              background: isHi ? '#26201B' : '#141210',
                              border: `1px solid ${isHi ? '#D95D24' : '#2C2722'}`,
                              opacity: b.owned ? 0.68 : 1,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                              {vis.spriteUrl && (
                                <img src={vis.spriteUrl} alt={b.name} style={{ width: 28, height: 28, objectFit: 'contain', flexShrink: 0 }} />
                              )}
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: 12.5, fontWeight: 700, color: b.owned ? '#2DD4BF' : '#F2EDE4' }}>{b.name}</div>
                                {shouldShowBuildingCost(b) && (
                                  <div style={{ fontSize: 10.5, color: '#A69C8E' }}>耗时 {b.timeNeed}h</div>
                                )}
                              </div>
                            </div>
                            <div style={{ fontSize: 11, lineHeight: 1.35 }}>
                              {shouldShowBuildingCost(b) ? (
                                <>
                                  {b.requirements.map((q) => (
                                    <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 6, display: 'inline-block' }}>
                                      {q.name} 需{q.need}/有{q.have}
                                    </span>
                                  ))}
                                  {!b.unlocked && b.prereqLabel && (
                                    <div style={{ fontSize: 10.5, color: '#EAB308', marginTop: 2 }}>{b.prereqLabel}</div>
                                  )}
                                </>
                              ) : (
                                <span style={{ color: '#4ADE80', fontWeight: 600 }}>已建成</span>
                              )}
                            </div>
                            <div style={{ fontSize: 11, color: '#C4BCB0', lineHeight: 1.35 }}>
                              {b.desc || '营地生存设施。'}
                            </div>
                            <button
                              type="button"
                              className={`kr2d-btn ${b.canBuild ? 'primary' : ''}`}
                              disabled={!b.canBuild || b.owned}
                              title={b.disabledReason}
                              style={{ padding: '4px 12px', fontSize: 11.5 }}
                              onClick={() => dispatchWithFeedback({ type: 'BUILD_OR_UPGRADE', buildingId: b.buildingId }, `建造 ${b.name}`)}
                            >
                              {b.owned ? '已建' : !b.unlocked ? '未解锁' : b.canBuild ? '建造' : '材料不足'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </FacilityPanelShell>
              );
            })()}

            {vm.scene.current === 'home' && activeFacilityId && activeFacilityId !== '__build__' && !vm.battle && !vm.dungeon.active && (() => {
              const facBld = vm.camp.find((b) => b.buildingId === activeFacilityId);
              const upgradeChain = vm.upgrades.find((u) => u.baseBuildingId === activeFacilityId);
              const renderUpgradeBar = () =>
                upgradeChain ? (
                  <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #36312B' }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#2DD4BF', marginBottom: 4 }}>
                      设施升级（Lv.{upgradeChain.currentLevel}/{upgradeChain.maxLevel}）
                    </div>
                    {upgradeChain.nextUpgrade ? (
                      <div className="kr2d-row" style={{ padding: '4px 0' }}>
                        <div>
                          <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                            {upgradeChain.nextUpgrade.name} · <span style={{ fontWeight: 400, color: '#D6CFC2' }}>{upgradeChain.nextUpgrade.desc}</span>
                          </div>
                          <div style={{ fontSize: 11, marginTop: 2 }}>
                            {upgradeChain.nextUpgrade.requirements.map((q) => (
                              <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 8 }}>
                                {q.name} 需{q.need}/有{q.have}
                              </span>
                            ))}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`kr2d-btn ${upgradeChain.nextUpgrade.canUpgrade ? 'primary' : ''}`}
                          disabled={!upgradeChain.nextUpgrade.canUpgrade}
                          onClick={() =>
                            dispatchWithFeedback(
                              { type: 'UPGRADE_BUILDING_CHAIN', chainId: upgradeChain.chainId, upgradeId: upgradeChain.nextUpgrade!.upgradeId },
                              `升级 ${upgradeChain.nextUpgrade!.name}`
                            )
                          }
                        >
                          升级
                        </button>
                      </div>
                    ) : (
                      <div style={{ fontSize: 11.5, color: '#4ADE80' }}>已升至最高等级</div>
                    )}
                  </div>
                ) : null;

              const role = facBld?.role ?? 'other';
              const stationKey =
                role === 'make' || role === 'science' || role === 'alchemy' || role === 'magic'
                  ? role
                  : role === 'cooker'
                    ? 'cook'
                    : null;

              return (
                <FacilityPanelShell
                  inset={10}
                  onBack={() => setActiveFacilityId(null)}
                  title={
                    <strong style={{ fontSize: 14.5, color: '#FDE68A' }}>
                      🏠 {facBld?.owned ? facBld.displayLabel : (facBld?.name ?? activeFacilityId)}
                      {role === 'sleep' && (
                        <span style={{ color: '#2DD4BF', marginLeft: 8, fontSize: 12.5 }}>
                          当前床铺等级：[{vm.sleepSummary.tierLabel}]
                        </span>
                      )}
                    </strong>
                  }
                >

                  {role === 'sleep' && (() => {
                    const estPs = Math.floor(sleepHoursInput * 10 * vm.sleepSummary.sleepBonus);
                    const estHp = Math.floor(sleepHoursInput * 0.5 * vm.sleepSummary.sleepBonus);
                    const estSan = Math.floor(sleepHoursInput * 0.5 * vm.sleepSummary.sleepBonus);
                    const winterFuelOk = !vm.sleepSummary.isWinter || (vm.sleepSummary.hasHeatedBed && vm.sleepSummary.fuelHave >= sleepHoursInput);
                    const canSleepNow = vm.sleepSummary.canSleep && winterFuelOk;
                    const bedThumbUrl = artManifest.resolveBuildingSprite(activeFacilityId, vm.sleepSummary.tierLevel);
                    return (
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: 10, borderRadius: 8, background: '#141210', border: '1px solid #36312B' }}>
                          {bedThumbUrl && (
                            <img
                              src={bedThumbUrl}
                              alt={vm.sleepSummary.tierLabel}
                              style={{ width: 54, height: 54, objectFit: 'contain', borderRadius: 8, background: '#1C1917', border: '1px solid #36312B', padding: 3, flexShrink: 0 }}
                            />
                          )}
                          <div style={{ fontSize: 12.5 }}>
                            预计恢复：
                            <span style={{ color: '#4ADE80', marginLeft: 6 }}>体力 {estPs}</span>
                            <span style={{ color: '#F87171', marginLeft: 8 }}>生命 {estHp}</span>
                            <span style={{ color: '#38BDF8', marginLeft: 8 }}>精神 {estSan}</span>
                            {vm.sleepSummary.isWinter && vm.sleepSummary.hasHeatedBed && (
                              <span style={{ color: '#F59E0B', marginLeft: 8 }}>
                                需 {vm.sleepSummary.fuelItemName} {vm.sleepSummary.fuelHave}/{sleepHoursInput} · 体温 +10
                              </span>
                            )}
                          </div>
                          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginLeft: 'auto' }}>
                            耗时(小时)：
                            <input
                              type="number"
                              min={1}
                              max={12}
                              value={sleepHoursInput}
                              onChange={(e) => setSleepHoursInput(Math.max(1, Math.min(12, Number(e.target.value) || 1)))}
                              style={{ width: 56, padding: '4px 6px', borderRadius: 6, background: '#1C1917', color: '#F2EDE4', border: '1px solid #574636', fontSize: 12.5 }}
                            />
                          </label>
                          <button
                            type="button"
                            className={`kr2d-btn ${canSleepNow ? 'primary' : ''}`}
                            disabled={!canSleepNow}
                            title={!canSleepNow ? (vm.sleepSummary.disabledReason ?? '燃料不足') : undefined}
                            style={{ padding: '5px 14px', fontSize: 12 }}
                            onClick={() => dispatchWithFeedback({ type: 'SLEEP', hours: sleepHoursInput }, `休息睡眠 (${sleepHoursInput}h)`)}
                          >
                            {canSleepNow ? '睡觉' : (vm.sleepSummary.isWinter && !vm.sleepSummary.hasHeatedBed ? '需火炕' : '燃料不足')}
                          </button>
                        </div>
                        {vm.sleepSummary.isWinter && !vm.sleepSummary.hasHeatedBed && (
                          <div style={{ marginTop: 6, fontSize: 11.5, color: '#F87171' }}>
                            ❄ 冬季严寒，需先在科研台研发 [火炕] 后才可入睡。
                          </div>
                        )}
                        {renderUpgradeBar()}
                      </div>
                    );
                  })()}

                  {role === 'well' && (() => {
                    const wellSprite = facBld ? artManifest.resolveBuildingSprite(facBld.buildingId, facBld.upgradeLevel) : undefined;
                    return (
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                        {wellSprite && (
                          <img src={wellSprite} alt={facBld?.displayLabel ?? '井'} style={{ width: 48, height: 48, objectFit: 'contain', borderRadius: 6, background: '#141210', border: '1px solid #36312B', padding: 2 }} />
                        )}
                        <div style={{ fontSize: 12.5 }}>
                          当前蓄水量：<strong style={{ color: '#38BDF8' }}>{vm.facilities.well.water} / {vm.facilities.well.cap}</strong>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="kr2d-btn primary"
                        disabled={vm.facilities.well.water < 1}
                        onClick={() => dispatchWithFeedback({ type: 'DRAW_WELL_WATER', amount: 1 }, '水井打水')}
                      >
                        打水 (+1 水)
                      </button>
                      {renderUpgradeBar()}
                    </div>
                    );
                  })()}

                  {role === 'toilet' && (() => {
                    const toiletSprite = facBld ? artManifest.resolveBuildingSprite(facBld.buildingId, facBld.upgradeLevel) : undefined;
                    return (
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                        {toiletSprite && (
                          <img src={toiletSprite} alt={facBld?.displayLabel ?? '卫生间'} style={{ width: 48, height: 48, objectFit: 'contain', borderRadius: 6, background: '#141210', border: '1px solid #36312B', padding: 2 }} />
                        )}
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="kr2d-btn primary"
                          disabled={vm.facilities.toilet.excreteCooldown > 0}
                          onClick={() => dispatchWithFeedback({ type: 'USE_TOILET', action: 'excrete' }, '使用卫生间')}
                        >
                          排泄（产肥料）{vm.facilities.toilet.excreteCooldown > 0 ? ` · 冷却 ${vm.facilities.toilet.excreteCooldown}h` : ''}
                        </button>
                        <button
                          type="button"
                          className="kr2d-btn"
                          disabled={!vm.facilities.toilet.hasShower || vm.facilities.toilet.showerCooldown > 0}
                          onClick={() => dispatchWithFeedback({ type: 'USE_TOILET', action: 'shower' }, '沐浴舒缓')}
                        >
                          {t('ui.toiletShower')}{!vm.facilities.toilet.hasShower ? ' · 需升级大水缸' : vm.facilities.toilet.showerCooldown > 0 ? ` · 冷却 ${vm.facilities.toilet.showerCooldown}h` : ''}
                        </button>
                        </div>
                      </div>
                      {renderUpgradeBar()}
                    </div>
                    );
                  })()}

                  {role === 'storage' && (() => {
                    const boxSprite = facBld ? artManifest.resolveBuildingSprite(facBld.buildingId, facBld.upgradeLevel) : undefined;
                    return (
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {boxSprite && (
                            <img src={boxSprite} alt={facBld?.displayLabel ?? '大箱子'} style={{ width: 40, height: 40, objectFit: 'contain', borderRadius: 6, background: '#141210', border: '1px solid #36312B', padding: 2 }} />
                          )}
                          <span style={{ fontSize: 12, color: '#D6CFC2' }}>
                            大箱子容量：{vm.bigBox.used}/{vm.bigBox.capacity} 格
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="kr2d-btn primary"
                            style={{ padding: '3px 9px', fontSize: 11 }}
                            onClick={() => dispatchWithFeedback({ type: 'TRANSFER_ALL_TO_BOX' }, '已全部放入未装备物品')}
                          >
                            全部放入
                          </button>
                          <button
                            type="button"
                            className="kr2d-btn"
                            style={{ padding: '3px 9px', fontSize: 11 }}
                            onClick={() => dispatchWithFeedback({ type: 'SORT_CONTAINER', boxId: 'bigBox' }, '大箱子整理完毕')}
                          >
                            整理
                          </button>
                        </div>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 6 }}>
                        {vm.bigBox.items.length === 0 ? (
                          <div style={{ fontSize: 12, color: '#A69C8E' }}>大箱子为空，可在右侧背包存入物资。</div>
                        ) : (
                          vm.bigBox.items.map((it) => {
                            const icon = artManifest.resolveItemIcon(it.iconKey ?? it.itemId);
                            return (
                              <div
                                key={it.itemId}
                                title="右键快捷取入背包"
                                onContextMenu={(e) => handleItemRightClick(e, it, 'bigBox')}
                                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '5px 7px', borderRadius: 6, background: '#141210', border: '1px solid #36312B', cursor: 'pointer' }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                  {icon && <img src={icon} alt={it.name} style={{ width: 24, height: 24, objectFit: 'contain' }} />}
                                  <span style={{ fontSize: 12, color: bagItemColor(it), whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.name} ×{it.count}</span>
                                </div>
                                <div style={{ display: 'flex', gap: 3, flexShrink: 0 }}>
                                  <button type="button" className="kr2d-btn primary" style={{ padding: '2px 6px', fontSize: 10.5 }} onClick={() => dispatchWithFeedback({ type: 'TRANSFER_ITEM', fromBox: 'bigBox', toBox: 'bag', itemId: it.itemId, count: 'all' }, `取出全部 ${it.name}`)}>全取</button>
                                  <button type="button" className="kr2d-btn" style={{ padding: '2px 5px', fontSize: 10.5 }} onClick={() => dispatchWithFeedback({ type: 'TRANSFER_ITEM', fromBox: 'bigBox', toBox: 'bag', itemId: it.itemId, count: 1 })}>取1</button>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                      {renderUpgradeBar()}
                    </div>
                    );
                  })()}

                  {role === 'farm' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 2 }}>
                      {getWinterFacilityBanner('farm', vm.clock.season) && (
                        <div style={{ marginBottom: 6, padding: '7px 10px', borderRadius: 7, background: 'rgba(14, 116, 144, 0.22)', border: '1px solid rgba(56, 189, 248, 0.45)', color: '#BAE6FD', fontSize: 12, fontWeight: 600 }}>
                          {getWinterFacilityBanner('farm', vm.clock.season)}
                        </div>
                      )}
                      <div style={{ fontSize: 12, color: '#A69C8E', marginBottom: 4 }}>
                        农田槽位：{vm.facilities.farm.slots.length} / {vm.facilities.farm.slotCap}
                      </div>
                      {vm.facilities.farm.slots.map((s) => (
                        <div className="kr2d-row" key={s.id}>
                          <div>
                            <strong>{s.itemName}</strong> ·{' '}
                            <span style={{ fontSize: 11, color: s.ready ? '#4ADE80' : '#A69C8E' }}>
                              {s.ready ? '已成熟，可收获' : `生长中 · 剩余 ${Math.ceil(s.remainingHours)}h (${Math.floor(s.elapsedHours)}/${s.timeMax}h)`}
                            </span>
                          </div>
                          <button type="button" className={`kr2d-btn ${s.ready ? 'primary' : ''}`} disabled={!s.ready} onClick={() => dispatchWithFeedback({ type: 'HARVEST_CROP', slotId: s.id }, `收获 ${s.itemName}`)}>收获</button>
                        </div>
                      ))}
                      {vm.facilities.farm.crops.map((c) => (
                        <div className="kr2d-row" key={c.cropId}>
                          <div>
                            <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                              播种 {c.name}{' '}
                              <span style={{ fontSize: 11, fontWeight: 400, color: '#FDE68A' }}>产出 {c.name} ×{c.yieldAmount}</span>{' '}
                              <span style={{ fontSize: 10.5, fontWeight: 400, color: '#A69C8E' }}>({c.timeMax}h)</span>
                            </div>
                            <div style={{ fontSize: 11, marginTop: 2 }}>
                              {c.requirements.map((q) => (
                                <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 8 }}>
                                  {q.name} 需{q.need}/有{q.have}
                                </span>
                              ))}
                            </div>
                          </div>
                          {(() => {
                            const btn = resolveFacilityActionButton({
                              facility: 'farm',
                              season: vm.clock.season,
                              slotsUsed: vm.facilities.farm.slots.length,
                              slotCap: vm.facilities.farm.slotCap,
                              canExecute: c.canPlant,
                            });
                            return (
                              <button type="button" className={`kr2d-btn ${btn.enabled ? 'primary' : ''}`} disabled={!btn.enabled} onClick={() => dispatchWithFeedback({ type: 'PLANT_CROP', cropId: c.cropId }, `播种 ${c.name}`)}>
                                {btn.label}
                              </button>
                            );
                          })()}
                        </div>
                      ))}
                    </div>
                  )}

                  {role === 'trap' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 2 }}>
                      <div style={{ fontSize: 12, color: '#A69C8E', marginBottom: 4 }}>
                        陷阱槽位：{vm.facilities.traps.slots.length} / {vm.facilities.traps.slotCap}
                      </div>
                      {vm.facilities.traps.slots.map((s) => (
                        <div className="kr2d-row" key={s.id}>
                          <div>
                            <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                              {s.trapName} ·{' '}
                              <span style={{ fontSize: 11, fontWeight: 500, color: s.triggered ? '#4ADE80' : s.isSentry ? '#F59E0B' : '#A69C8E' }}>
                                {s.triggered
                                  ? `已捕获 · ${s.rewardItems.map((it) => `${it.name} ×${it.count}`).join(' · ')}`
                                  : s.isSentry
                                    ? '防盗警戒中'
                                    : `等待捕获 · 剩余 ${Math.ceil(s.remainingHours)}h`}
                              </span>
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                            {!s.isSentry && (
                              <button
                                type="button"
                                className={`kr2d-btn ${s.triggered ? 'primary' : ''}`}
                                disabled={!s.triggered}
                                onClick={() => dispatchWithFeedback({ type: 'HARVEST_TRAP', slotId: s.id }, `收取 ${s.trapName}`)}
                              >
                                收取
                              </button>
                            )}
                            <button
                              type="button"
                              className="kr2d-btn"
                              style={{ color: '#FCA5A5' }}
                              onClick={() => dispatchWithFeedback({ type: 'REMOVE_TRAP', slotId: s.id }, `拆除 ${s.trapName}`)}
                            >
                              拆除
                            </button>
                          </div>
                        </div>
                      ))}
                      {vm.facilities.traps.recipes.map((t) => (
                        <div className="kr2d-row" key={t.trapId}>
                          <div>
                            <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                              布设 {t.name}{' '}
                              <span style={{ fontSize: 10.5, fontWeight: 500, color: t.isSentry ? '#F59E0B' : '#38BDF8', marginLeft: 4 }}>
                                {t.isSentry ? '防盗警戒' : `捕获率 ${t.chancePct}% · 每 ${t.cycleHours}h 结算`}
                              </span>
                            </div>
                            <div style={{ fontSize: 11, color: '#FDE68A', marginTop: 1 }}>
                              预期产出：{t.yields.map((y) => `${y.name} ×${y.count}`).join(' · ')}
                            </div>
                            <div style={{ fontSize: 11, marginTop: 2 }}>
                              {t.requirements.map((q) => (
                                <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 8 }}>
                                  {q.name} 需{q.need}/有{q.have}
                                </span>
                              ))}
                            </div>
                          </div>
                          {(() => {
                            const btn = resolveFacilityActionButton({
                              facility: 'trap',
                              season: vm.clock.season,
                              slotsUsed: vm.facilities.traps.slots.length,
                              slotCap: vm.facilities.traps.slotCap,
                              canExecute: t.canSet,
                            });
                            return (
                              <button type="button" className={`kr2d-btn ${btn.enabled ? 'primary' : ''}`} disabled={!btn.enabled} onClick={() => dispatchWithFeedback({ type: 'SET_TRAP', trapId: t.trapId }, `布设 ${t.name}`)}>
                                {btn.label}
                              </button>
                            );
                          })()}
                        </div>
                      ))}
                    </div>
                  )}

                  {role === 'alco' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 2 }}>
                      {getWinterFacilityBanner('alco', vm.clock.season) && (
                        <div style={{ marginBottom: 6, padding: '7px 10px', borderRadius: 7, background: 'rgba(14, 116, 144, 0.22)', border: '1px solid rgba(56, 189, 248, 0.45)', color: '#BAE6FD', fontSize: 12, fontWeight: 600 }}>
                          {getWinterFacilityBanner('alco', vm.clock.season)}
                        </div>
                      )}
                      <div style={{ fontSize: 12, color: '#A69C8E', marginBottom: 4 }}>
                        酿酒槽位：{vm.facilities.alco.slots.length} / {vm.facilities.alco.slotCap}
                      </div>
                      {vm.facilities.alco.slots.map((s) => (
                        <div className="kr2d-row" key={s.id}>
                          <div>
                            <strong>{s.itemName}</strong> ·{' '}
                            <span style={{ fontSize: 11, color: s.ready ? '#4ADE80' : '#A69C8E' }}>
                              {s.ready ? '发酵完成，可取出' : `发酵中 · 剩余 ${Math.ceil(s.remainingHours)}h (${Math.floor(s.elapsedHours)}/${s.timeMax}h)`}
                            </span>
                          </div>
                          <button type="button" className={`kr2d-btn ${s.ready ? 'primary' : ''}`} disabled={!s.ready} onClick={() => dispatchWithFeedback({ type: 'HARVEST_BREWING', slotId: s.id }, `取出 ${s.itemName}`)}>取出</button>
                        </div>
                      ))}
                      {vm.facilities.alco.recipes.map((r) => (
                        <div className="kr2d-row" key={r.recipeId}>
                          <div>
                            <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                              酿造 {r.name}{' '}
                              <span style={{ fontSize: 11, fontWeight: 400, color: '#FDE68A' }}>产出 ×{r.yieldAmount}</span>{' '}
                              <span style={{ fontSize: 10.5, fontWeight: 400, color: '#A69C8E' }}>({r.timeMax}h)</span>
                            </div>
                            <div style={{ fontSize: 11, marginTop: 2 }}>
                              {r.requirements.map((q) => (
                                <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 8 }}>
                                  {q.name} 需{q.need}/有{q.have}
                                </span>
                              ))}
                            </div>
                          </div>
                          {(() => {
                            const btn = resolveFacilityActionButton({
                              facility: 'alco',
                              season: vm.clock.season,
                              slotsUsed: vm.facilities.alco.slots.length,
                              slotCap: vm.facilities.alco.slotCap,
                              canExecute: r.canStart,
                            });
                            return (
                              <button type="button" className={`kr2d-btn ${btn.enabled ? 'primary' : ''}`} disabled={!btn.enabled} onClick={() => dispatchWithFeedback({ type: 'START_BREWING', recipeId: r.recipeId }, `酿造 ${r.name}`)}>
                                {btn.label}
                              </button>
                            );
                          })()}
                        </div>
                      ))}
                    </div>
                  )}

                  {stationKey && (() => {
                    const isBatchWorkshop = stationKey === 'make' || stationKey === 'cook' || stationKey === 'alchemy' || stationKey === 'magic';
                    const filteredRecipes = vm.studio[stationKey]
                      .filter((r) => (showLockedRecipes || r.unlocked) && (!filterText.trim() || r.name.includes(filterText.trim()) || r.desc.includes(filterText.trim())))
                      .sort((a, b) => Number(b.canExecute) - Number(a.canExecute));
                    const activeRec = isBatchWorkshop
                      ? (filteredRecipes.find((r) => r.recipeKey === selectedStationRecipeId) ?? filteredRecipes[0] ?? null)
                      : null;
                    const safeCount = Math.max(1, Math.floor(batchCount || 1));
                    const activeCatalyst = resolveSelectedCatalyst(vm, activeRec, selectedCatalystId);
                    const catalystStock = activeRec ? checkCatalystStockSufficient(activeRec, activeCatalyst, safeCount) : { ok: true, totalNeed: 0 };
                    const batchTotalHours = activeRec ? Math.max(0.1, Math.round(activeRec.timeCostHours * safeCount * 100) / 100) : 0;
                    const batchCanExec = Boolean(
                      activeRec &&
                      activeRec.unlocked &&
                      activeRec.canExecute &&
                      safeCount >= 1 &&
                      safeCount <= activeRec.maxCraftable &&
                      catalystStock.ok
                    );
                    const batchCommand: GameCommand | null = activeRec
                      ? stationKey === 'cook'
                        ? { type: 'COOK_RECIPE', outputItemId: activeRec.id, count: safeCount, ...(activeRec.recipeIndex !== undefined ? { recipeIndex: activeRec.recipeIndex } : {}) }
                        : {
                            type: 'CRAFT_ITEM',
                            station: stationKey as 'make' | 'alchemy' | 'magic',
                            recipeId: activeRec.id,
                            count: safeCount,
                            ...(activeCatalyst ? { catalystItemId: activeCatalyst.catalystItemId } : {}),
                          }
                      : null;

                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1, minHeight: 0 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                          <input
                            type="text"
                            value={filterText}
                            onChange={(e) => setFilterText(e.target.value)}
                            placeholder="搜索配方或描述..."
                            style={{ flex: 1, padding: '4px 8px', borderRadius: 6, background: '#141210', color: '#F2EDE4', border: '1px solid #36312B', fontSize: 12 }}
                          />
                          <label style={{ fontSize: 11, color: '#A69C8E', display: 'flex', alignItems: 'center', gap: 4 }}>
                            <input type="checkbox" checked={showLockedRecipes} onChange={(e) => setShowLockedRecipes(e.target.checked)} />
                            显示未解锁
                          </label>
                        </div>

                        {isBatchWorkshop ? (
                          <>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 2 }}>
                              {filteredRecipes.slice(0, 60).map((r) => {
                                const isSel = activeRec?.recipeKey === r.recipeKey;
                                const icon = (r.iconKey ? artManifest.resolveItemIcon(r.iconKey) : undefined) ?? artManifest.resolveItemIcon(r.id);
                                return (
                                  <div
                                    key={r.recipeKey}
                                    onClick={() => {
                                      setSelectedStationRecipeId(r.recipeKey);
                                      setBatchCount(1);
                                    }}
                                    style={{
                                      display: 'grid',
                                      gridTemplateColumns: 'minmax(110px, 1.1fr) minmax(115px, 1.15fr) minmax(125px, 1.45fr) auto',
                                      alignItems: 'center',
                                      gap: 8,
                                      padding: '6px 8px',
                                      borderRadius: 7,
                                      background: isSel ? '#26201B' : '#141210',
                                      border: `1px solid ${isSel ? '#D95D24' : '#2C2722'}`,
                                      cursor: 'pointer',
                                      flexShrink: 0,
                                    }}
                                  >
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                      {icon && <img src={icon} alt={r.name} style={{ width: 24, height: 24, objectFit: 'contain', flexShrink: 0 }} />}
                                      <div style={{ minWidth: 0 }}>
                                        <div style={{ fontSize: 12, fontWeight: 700, color: r.unlocked ? '#F2EDE4' : '#78716C', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                          {r.name}{r.yieldAmount > 1 ? ` ×${r.yieldAmount}` : ''}
                                        </div>
                                        <div style={{ fontSize: 10.5, color: '#A69C8E' }}>{formatHoursLabel(r.timeCostHours)}</div>
                                      </div>
                                    </div>
                                    <div style={{ fontSize: 11, lineHeight: 1.35 }}>
                                      {r.requirements.map((q) => (
                                        <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 6, display: 'inline-block' }}>
                                          {q.name} 需{q.need}/有{q.have}
                                        </span>
                                      ))}
                                    </div>
                                    <div style={{ fontSize: 11, color: '#C4BCB0', lineHeight: 1.35 }}>
                                      <div>{r.desc || '普通生存成品。'}</div>
                                      {r.outputBadges.length > 0 && (
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 3 }}>
                                          {r.outputBadges.slice(0, 4).map((b, bi) => (
                                            <span
                                              key={`${r.recipeKey}-ob-${bi}`}
                                              style={{
                                                fontSize: 9.5,
                                                fontWeight: 700,
                                                padding: '0.5px 5px',
                                                borderRadius: 999,
                                                background: '#1C1814',
                                                border: `1px solid ${b.tone === 'pos' ? '#166534' : b.tone === 'neg' ? '#991B1B' : '#4A4238'}`,
                                                color: b.tone === 'pos' ? '#4ADE80' : b.tone === 'neg' ? '#F87171' : '#FDE68A',
                                              }}
                                            >
                                              {b.label}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                    <span style={{ fontSize: 10.5, fontWeight: 700, color: r.maxCraftable > 0 ? '#4ADE80' : '#78716C', whiteSpace: 'nowrap' }}>
                                      {!r.unlocked ? '未解锁' : r.maxCraftable > 0 ? `可造 ${r.maxCraftable}` : '缺料'}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>

                            {activeRec && batchCommand && (
                              <div
                                style={{
                                  flexShrink: 0,
                                  padding: '9px 12px',
                                  borderRadius: 8,
                                  background: '#141210',
                                  border: '1px solid #574636',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: 7,
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                    <span style={{ fontSize: 11, color: '#A69C8E' }}>清单</span>
                                    {((activeRec.iconKey ? artManifest.resolveItemIcon(activeRec.iconKey) : undefined) ?? artManifest.resolveItemIcon(activeRec.id)) && (
                                      <img
                                        src={(activeRec.iconKey ? artManifest.resolveItemIcon(activeRec.iconKey) : undefined) ?? artManifest.resolveItemIcon(activeRec.id)}
                                        alt={activeRec.name}
                                        style={{ width: 22, height: 22, objectFit: 'contain', flexShrink: 0 }}
                                      />
                                    )}
                                    <strong style={{ fontSize: 13, color: '#FDE68A' }}>
                                      {activeRec.name}{activeRec.yieldAmount > 1 ? ` (每次×${activeRec.yieldAmount})` : ''}
                                    </strong>
                                    {activeRec.outputBadges.length > 0 && (
                                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                        {activeRec.outputBadges.map((b, bi) => (
                                          <span
                                            key={`active-ob-${bi}`}
                                            style={{
                                              fontSize: 10,
                                              fontWeight: 700,
                                              padding: '1px 6px',
                                              borderRadius: 999,
                                              background: '#1E1A16',
                                              border: `1px solid ${b.tone === 'pos' ? '#166534' : b.tone === 'neg' ? '#991B1B' : '#574636'}`,
                                              color: b.tone === 'pos' ? '#4ADE80' : b.tone === 'neg' ? '#F87171' : '#FDE68A',
                                            }}
                                          >
                                            {b.label}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                    <span style={{ fontSize: 11, color: '#A69C8E', marginRight: 2 }}>个数</span>
                                    <button
                                      type="button"
                                      className="kr2d-btn"
                                      style={{ padding: '2px 7px', fontSize: 11 }}
                                      onClick={() => setBatchCount((c) => Math.max(1, c - 1))}
                                    >
                                      -
                                    </button>
                                    <input
                                      type="number"
                                      min={1}
                                      max={99}
                                      value={safeCount}
                                      onChange={(e) => setBatchCount(Math.max(1, Math.min(99, Math.floor(Number(e.target.value) || 1))))}
                                      style={{
                                        width: 48,
                                        padding: '2px 5px',
                                        borderRadius: 5,
                                        background: '#1C1917',
                                        color: safeCount > activeRec.maxCraftable ? '#F87171' : '#F2EDE4',
                                        border: `1px solid ${safeCount > activeRec.maxCraftable ? '#F87171' : '#574636'}`,
                                        fontSize: 12,
                                        textAlign: 'center',
                                      }}
                                    />
                                    <button
                                      type="button"
                                      className="kr2d-btn"
                                      style={{ padding: '2px 7px', fontSize: 11 }}
                                      onClick={() => setBatchCount((c) => Math.min(Math.max(1, activeRec.maxCraftable || 99), c + 1))}
                                    >
                                      +
                                    </button>
                                    <button
                                      type="button"
                                      className="kr2d-btn"
                                      style={{ padding: '2px 7px', fontSize: 11 }}
                                      disabled={activeRec.maxCraftable < 1}
                                      onClick={() => setBatchCount(Math.max(1, activeRec.maxCraftable))}
                                    >
                                      最大({activeRec.maxCraftable})
                                    </button>
                                  </div>
                                </div>

                                {activeRec.canForgeAffix && (
                                  <RemixCatalystForgingBar
                                    vm={vm}
                                    recipe={activeRec}
                                    batchCount={safeCount}
                                    selectedCatalystId={selectedCatalystId}
                                    onSelectCatalyst={setSelectedCatalystId}
                                  />
                                )}

                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                                  <div style={{ fontSize: 11.5, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                                    <span style={{ color: '#A69C8E' }}>总消耗：</span>
                                    {activeRec.requirements.map((q) => {
                                      const totalNeed = q.need * safeCount;
                                      return (
                                        <span key={q.itemId} style={{ color: q.have >= totalNeed ? '#4ADE80' : '#F87171', fontWeight: 600 }}>
                                          {q.name} 需{totalNeed}/有{q.have}
                                        </span>
                                      );
                                    })}
                                    <span style={{ color: '#A69C8E', marginLeft: 4 }}>
                                      总耗时：<strong style={{ color: '#FDE68A' }}>{formatHoursLabel(batchTotalHours)}</strong>
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    className={`kr2d-btn ${batchCanExec ? 'primary' : ''}`}
                                    disabled={!batchCanExec}
                                    title={!batchCanExec ? (safeCount > activeRec.maxCraftable ? '材料不足' : activeRec.disabledReason) : undefined}
                                    style={{ padding: '5px 16px', fontSize: 12 }}
                                    onClick={() => dispatchWithFeedback(batchCommand, `${stationKey === 'cook' ? '烹饪' : '制作'} ${activeRec.name} ×${safeCount}`)}
                                  >
                                    执行
                                  </button>
                                </div>
                              </div>
                            )}
                          </>
                        ) : (
                          (() => {
                            const grouped = sortScienceRecipes(filteredRecipes);
                            return (
                              <>
                                <RemixScienceAssayPanel
                                  vm={vm}
                                  manifest={artManifest}
                                  onDispatch={dispatchWithFeedback}
                                />
                                {grouped.pending.map((r) => (
                                  <div className="kr2d-row" key={r.id}>
                                    <div>
                                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                                        {r.name}{' '}
                                        {shouldShowRecipeCost(r) && (
                                          <span style={{ fontSize: 10.5, color: '#A69C8E' }}>({formatHoursLabel(r.timeCostHours)})</span>
                                        )}
                                      </div>
                                      {r.desc && <div style={{ fontSize: 11, color: '#C4BCB0', marginTop: 1 }}>{r.desc}</div>}
                                      {shouldShowRecipeCost(r) && (
                                        <div style={{ fontSize: 11 }}>
                                          {r.requirements.map((q) => (
                                            <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 6 }}>
                                              {q.name} 需{q.need}/有{q.have}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      className={`kr2d-btn ${r.canExecute ? 'primary' : ''}`}
                                      disabled={!r.canExecute}
                                      title={r.disabledReason}
                                      onClick={() => dispatchWithFeedback(r.command, r.name)}
                                    >
                                      {r.unlocked ? (r.canExecute ? '研发' : (r.disabledReason ?? '材料不足')) : '未解锁'}
                                    </button>
                                  </div>
                                ))}
                                {grouped.completed.length > 0 && (
                                  <details style={{ marginTop: 8, borderTop: '1px solid #2E2924', paddingTop: 6 }}>
                                    <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#8A8073', padding: '4px 2px', userSelect: 'none' }}>
                                      已研发（{grouped.completed.length}）
                                    </summary>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                                      {grouped.completed.map((r) => (
                                        <div className="kr2d-row" key={r.id} style={{ opacity: 0.68 }}>
                                          <div>
                                            <div style={{ fontSize: 12.5, fontWeight: 600, color: '#D6CFC2' }}>{r.name}</div>
                                            {r.desc && <div style={{ fontSize: 11, color: '#A69C8E', marginTop: 1 }}>{r.desc}</div>}
                                          </div>
                                          <span style={{ fontSize: 11, fontWeight: 600, color: '#4ADE80', background: 'rgba(20, 83, 45, 0.35)', border: '1px solid rgba(74, 222, 128, 0.35)', borderRadius: 999, padding: '2px 9px', whiteSpace: 'nowrap' }}>
                                            已研发
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </details>
                                )}
                              </>
                            );
                          })()
                        )}
                        {role === 'cooker' && renderUpgradeBar()}
                      </div>
                    );
                  })()}
                </FacilityPanelShell>
              );
            })()}

            {activeProgress && (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  zIndex: 20,
                  background: 'rgba(10, 9, 8, 0.72)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 20,
                }}
              >
                <div
                  style={{
                    width: 'min(340px, 100%)',
                    background: '#1C1917',
                    border: '1px solid #D97706',
                    borderRadius: 10,
                    padding: '14px 16px',
                    boxShadow: '0 16px 40px rgba(0, 0, 0, 0.65)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#FDE68A' }}>
                      ⏳ {activeProgress.label} ({formatHoursLabel(activeProgress.hours)})...
                    </span>
                    <button
                      type="button"
                      className="kr2d-btn"
                      style={{ padding: '2px 8px', fontSize: 11 }}
                      onClick={cancelProgressAndCommit}
                    >
                      跳过
                    </button>
                  </div>
                  <div style={{ height: 8, borderRadius: 99, background: '#2E2924', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${activeProgress.pct}%`,
                        height: '100%',
                        background: 'linear-gradient(90deg, #D97706, #FACC15)',
                        transition: 'width 60ms linear',
                      }}
                    />
                  </div>
                </div>
              </div>
            )}

            {animLabel && (
              <div className="kr2d-anim">
                <span>{animLabel}</span>
                <button type="button" className="kr2d-btn" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => setAnimLabel(null)}>跳过</button>
              </div>
            )}
          </div>
        </div>

        {vm.battle && vm.combatPreview && (
          <div style={{ padding: '10px 14px', borderTop: '1px solid #4A3832', background: '#181412', display: 'flex', flexDirection: 'column', gap: 7 }}>
            {vm.worldMode === 'remix' && vm.remix?.activeEcology && (
              <RemixEcologyBanner ecology={vm.remix.activeEcology} />
            )}
            {vm.combatPreview.weapons.slice(0, 2).map((w, idx) => (
              <div key={`slot-${idx}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 10px', borderRadius: 8, background: '#211C19', border: '1px solid #3B322C' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <select
                    value={w.weaponId ?? ''}
                    onChange={(e) => {
                      const chosen = e.target.value;
                      const currentIds = vm.combatPreview!.weapons.map((x) => x.weaponId).filter((x): x is string => Boolean(x));
                      const next = [...currentIds];
                      if (chosen) next[idx] = chosen;
                      else next.splice(idx, 1);
                      const valid = next.filter(Boolean);
                      if (valid.length > 0) ctx.dispatch({ type: 'SET_QUICK_WEAPONS', weaponIds: valid });
                    }}
                    style={{ background: '#141210', color: '#F2EDE4', border: '1px solid #574636', borderRadius: 6, padding: '3px 7px', fontSize: 12 }}
                  >
                    <option value="">赤手空拳</option>
                    {vm.quickWeapons.map((qw) => (
                      <option key={qw.itemId} value={qw.itemId}>{qw.name}</option>
                    ))}
                  </select>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: w.rangeAdvantagePct >= 0 ? '#4ADE80' : '#F87171' }}>
                    射程优势 {w.rangeAdvantagePct >= 0 ? `+${w.rangeAdvantagePct}%` : `${w.rangeAdvantagePct}%`}
                  </span>
                  <span style={{ fontSize: 12, color: '#FDE68A', fontWeight: 600 }}>
                    {w.playerDamage} vs {w.monsterDamage}
                  </span>
                  {vm.worldMode === 'remix' && w.ecologyRelation === 'weakness' && (
                    <span
                      data-combat-ecology-relation="weakness"
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        padding: '1px 6px',
                        borderRadius: 999,
                        background: 'rgba(20, 83, 45, 0.42)',
                        border: '1px solid rgba(74, 222, 128, 0.45)',
                        color: '#86EFAC',
                      }}
                    >
                      🎯 弱点克制 ×{w.ecologyMultiplier ?? 1.35}
                    </span>
                  )}
                  {vm.worldMode === 'remix' && w.ecologyRelation === 'resistance' && (
                    <span
                      data-combat-ecology-relation="resistance"
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        padding: '1px 6px',
                        borderRadius: 999,
                        background: 'rgba(127, 29, 29, 0.45)',
                        border: '1px solid rgba(248, 113, 113, 0.45)',
                        color: '#FECACA',
                      }}
                    >
                      🛡️ 生态抗性 ×{w.ecologyMultiplier ?? 0.65}
                    </span>
                  )}
                  {w.ammoLabel && (
                    <span style={{ fontSize: 11, fontWeight: 600, color: (w.ammoHave ?? 0) >= (w.ammoNeed ?? 1) ? '#93C5FD' : '#F87171' }}>
                      {w.ammoLabel} {w.ammoNeed ?? 1}/{w.ammoHave ?? 0}
                    </span>
                  )}
                  {w.sanCost !== undefined && (
                    <span style={{ fontSize: 11, fontWeight: 600, color: (w.sanHave ?? 0) >= w.sanCost ? '#C084FC' : '#F87171' }}>
                      精神 {w.sanCost}
                    </span>
                  )}
                  {w.disabledReason && <span style={{ fontSize: 11, color: '#F87171' }}>({w.disabledReason})</span>}
                </div>
                <button
                  type="button"
                  className="kr2d-btn primary"
                  style={{ padding: '4px 14px', fontSize: 12 }}
                  disabled={!w.canAttack}
                  onClick={() =>
                    dispatchWithFeedback(
                      { type: 'COMBAT_ACTION', action: 'attack', ...(w.weaponId ? { weaponId: w.weaponId } : {}) },
                      `${w.name} 攻击`
                    )
                  }
                >
                  攻击
                </button>
              </div>
            ))}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 10px', borderRadius: 8, background: '#1D1916', border: '1px solid #36312B' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 12, color: '#38BDF8', fontWeight: 600 }}>
                  成功几率 ({vm.combatPreview.fleeSuccessPct}%)
                </span>
                <span style={{ fontSize: 12, color: '#A69C8E' }}>
                  0 vs {vm.combatPreview.fleeChaseDamage}
                </span>
              </div>
              <button
                type="button"
                className="kr2d-btn"
                style={{ padding: '4px 14px', fontSize: 12 }}
                onClick={() => dispatchWithFeedback({ type: 'COMBAT_ACTION', action: 'flee' }, '尝试跑路')}
              >
                跑路
              </button>
            </div>
            <ImprovisedTacticsBench
              ctx={ctx}
              vm={vm}
              targetKind="combat"
              improvisedTactics={improvisedTactics}
              manifest={artManifest}
              onResolvedVerdict={(verdict) => setLatestCombatImprovisedVerdict(verdict)}
            />
          </div>
        )}

        {!vm.battle && latestCombatImprovisedVerdict && (
          <div style={{ padding: '10px 14px', borderTop: '1px solid #4A3832', background: '#181412' }}>
            <ImprovisedVerdictCard
              verdict={latestCombatImprovisedVerdict}
              nameLookup={vm.nameLookup}
              onDismiss={() => setLatestCombatImprovisedVerdict(null)}
            />
          </div>
        )}

        <div style={{ padding: '7px 16px', fontSize: 11.5, color: '#A69C8E', borderTop: '1px solid #36312B', background: '#1A1815' }}>
          💡 {statusTip}
        </div>
      </section>

      <aside className="kr2d-side">
        <div className="kr2d-tabs" style={{ overflowX: 'auto' }}>
          {([
            ['bag', vm.bigBox.accessible ? '背包/箱' : '背包'],
            ['log', '日志'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`kr2d-tab ${sideTab === id ? 'active' : ''}`}
              onClick={() => setSideTab(id)}
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
            >
              <span>{label}</span>
              {id === 'log' && unreadAlertCount > 0 && (
                <span
                  style={{
                    fontSize: 10,
                    lineHeight: 1,
                    padding: '2px 5px',
                    borderRadius: 999,
                    background: '#DC2626',
                    color: '#FFFBEB',
                    fontWeight: 700,
                  }}
                >
                  {unreadAlertCount > 99 ? '99+' : unreadAlertCount}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="kr2d-side-body">
          {sideTab === 'actions' && (
            <>
              <div style={{ fontSize: 11.5, color: '#A69C8E', marginBottom: 6 }}>
                当前位置：<strong style={{ color: '#F2EDE4' }}>{vm.scene.placeName}</strong>
              </div>
              {vm.scene.current === 'place' && vm.groundLoot.length > 0 && (
                <div style={{ marginBottom: 10, padding: 10, borderRadius: 8, background: '#241F19', border: '1px solid #D97706' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: '#FDE68A' }}>
                      🎒 野外临时拾取区（背包 {vm.bag.used}/{vm.bag.capacity}）
                    </span>
                    <button
                      type="button"
                      className="kr2d-btn primary"
                      style={{ padding: '3px 9px', fontSize: 11 }}
                      onClick={() => dispatchWithFeedback({ type: 'TAKE_GROUND_LOOT', itemId: 'all', count: 'all' }, '全部拾取')}
                    >
                      全部拾取
                    </button>
                  </div>
                  <div style={{ fontSize: 10.5, color: '#A69C8E', marginBottom: 6 }}>
                    离开地点或回家时，未收入背包的物资将自动丢弃；背包满时请先到「背包」丢弃多余物品。
                  </div>
                  {vm.groundLoot.map((g) => (
                    <div
                      className="kr2d-row"
                      key={g.itemId}
                      title="右键快捷拾取"
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        dispatchWithFeedback({ type: 'TAKE_GROUND_LOOT', itemId: g.itemId, count: 'all' }, `拾取 ${g.name}`);
                      }}
                      style={{ padding: '5px 0', cursor: 'pointer' }}
                    >
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                        {g.name} <span style={{ color: '#4ADE80' }}>×{g.count}</span>
                      </div>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className="kr2d-btn"
                          style={{ padding: '3px 7px', fontSize: 11 }}
                          onClick={() => dispatchWithFeedback({ type: 'TAKE_GROUND_LOOT', itemId: g.itemId, count: 1 })}
                        >
                          拿1
                        </button>
                        <button
                          type="button"
                          className="kr2d-btn primary"
                          style={{ padding: '3px 7px', fontSize: 11 }}
                          onClick={() => dispatchWithFeedback({ type: 'TAKE_GROUND_LOOT', itemId: g.itemId, count: 'all' })}
                        >
                          全拿
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {vm.scene.current === 'place' && vm.placeResources.length > 0 && (
                <div style={{ marginBottom: 10, paddingBottom: 8, borderBottom: '1px solid #36312B' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#D6CFC2', marginBottom: 6 }}>
                    当地资源点（采集自动入包，满包暂存拾取区）
                  </div>
                  {vm.placeResources.map((r) => (
                    <div className="kr2d-row" key={r.resourceId}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>
                          {r.name}
                          <span style={{ fontSize: 11, color: '#A69C8E', marginLeft: 6 }}>
                            储量 {r.remaining}/{r.cap}
                          </span>
                          <span style={{ fontSize: 11, fontWeight: 700, color: r.regen.color, marginLeft: 6 }}>
                            再生：{r.regen.label}
                          </span>
                        </div>
                        <div style={{ fontSize: 11, color: '#A69C8E', marginTop: 2 }}>
                          耗时 {r.timeNeed}h{r.psCost > 0 ? ` · 体力 -${r.psCost}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`kr2d-btn ${r.canCollect ? 'primary' : ''}`}
                        style={{ padding: '4px 10px', fontSize: 11.5 }}
                        disabled={!r.canCollect}
                        onClick={() =>
                          dispatchWithFeedback(
                            { type: 'COLLECT_RESOURCE', placeId: vm.scene.placeId!, resourceId: r.resourceId, times: 1 },
                            `采集 ${r.name}`
                          )
                        }
                      >
                        采集
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {vm.availableActions.filter((a) => !(vm.scene.current === 'place' && a.command.type === 'COLLECT_RESOURCE')).map((a) => (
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

              {vm.atAcademy && (
                <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid #36312B' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#A78BFA', marginBottom: 6 }}>
                    🎓 学院技能进修（{vm.skills.length} 项）
                  </div>
                  {vm.skills.map((sk) => (
                    <div className="kr2d-row" key={sk.skillId}>
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                          {sk.name} <span style={{ fontSize: 11, color: '#2DD4BF' }}>Lv.{sk.level}</span>
                        </div>
                        <div style={{ fontSize: 11, color: '#A69C8E', marginTop: 2 }}>{sk.desc}</div>
                        {!sk.maxed && (
                          <div style={{ fontSize: 10.5, color: '#FDE68A', marginTop: 2 }}>
                            学费：{sk.costItemName} ×{sk.costCount}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className={`kr2d-btn ${sk.canLearn ? 'primary' : ''}`}
                        style={{ padding: '4px 9px', fontSize: 11 }}
                        disabled={!sk.canLearn}
                        onClick={() => dispatchWithFeedback({ type: 'LEARN_SKILL', skillId: sk.skillId }, `习得 ${sk.name}`)}
                      >
                        {sk.maxed ? '已满级' : '进修'}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {vm.battle && vm.quickWeapons.length > 0 && (
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #36312B' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#FCA5A5', marginBottom: 6 }}>
                    战斗快捷武器栏（点击直接出手，无需换装）
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {vm.quickWeapons.map((w) => (
                      <div key={w.itemId} style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                        <button
                          type="button"
                          className={`kr2d-btn ${w.pinned ? 'primary' : ''}`}
                          style={{ padding: '4px 8px', fontSize: 11 }}
                          disabled={!w.hasAmmo}
                          title={`伤害 ${w.damage} · 射程 ${w.range}m${w.bulletName ? ` · 消耗 ${w.bulletName}` : ''}`}
                          onClick={() =>
                            dispatchWithFeedback(
                              { type: 'COMBAT_ACTION', action: 'attack', weaponId: w.itemId },
                              `${w.name} 攻击`
                            )
                          }
                        >
                          {w.name} ({w.damage}/{w.range}m)
                        </button>
                        <button
                          type="button"
                          className="kr2d-btn"
                          style={{ padding: '4px 5px', fontSize: 10 }}
                          title={w.pinned ? '取消快捷置顶' : '设为快捷武器'}
                          onClick={() => {
                            const curPinned = vm.quickWeapons.filter((x) => x.pinned).map((x) => x.itemId);
                            const next = w.pinned
                              ? curPinned.filter((id) => id !== w.itemId)
                              : [...curPinned, w.itemId].slice(-3);
                            dispatchWithFeedback({ type: 'SET_QUICK_WEAPONS', weaponIds: next });
                          }}
                        >
                          {w.pinned ? '★' : '☆'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {vm.thief.atTheftPlace && vm.thief.unlocked && (
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #36312B' }}>
                  <div className="kr2d-row">
                    <div>
                      <div style={{ fontSize: 12.5, fontWeight: 700, color: '#F59E0B' }}>
                        银溪镇暗影偷窃（持 {vm.thief.requiredItemName} 解锁）
                      </div>
                      <div style={{ fontSize: 11, color: '#A69C8E', marginTop: 2 }}>
                        成功率 {vm.thief.successChancePct}% · 失手将遭卫兵反击
                        {vm.thief.cooldownHours > 0 ? ` · 冷却剩余 ${vm.thief.cooldownHours}h` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="kr2d-btn primary"
                      style={{ padding: '4px 10px', fontSize: 11 }}
                      disabled={!vm.thief.canAttempt}
                      onClick={() => dispatchWithFeedback({ type: 'ATTEMPT_THEFT' }, '暗影潜行')}
                    >
                      潜行偷窃
                    </button>
                  </div>
                </div>
              )}

              {vm.faction.options.some((f) => f.placeId === vm.scene.placeId) && (
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #36312B' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#C4B5FD', marginBottom: 6 }}>
                    阵营抉择（二选一互斥）
                  </div>
                  {vm.faction.options.map((f) => (
                    <div className="kr2d-row" key={f.id}>
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                          {f.name} · 专属技能「{f.skillName}」
                        </div>
                        <div style={{ fontSize: 11, color: '#A69C8E', marginTop: 2 }}>{f.desc}</div>
                      </div>
                      <button
                        type="button"
                        className={`kr2d-btn ${!vm.faction.choice ? 'primary' : ''}`}
                        style={{ padding: '4px 10px', fontSize: 11 }}
                        disabled={Boolean(vm.faction.choice)}
                        onClick={() => dispatchWithFeedback({ type: 'CHOOSE_FACTION', factionId: f.id }, `加入 ${f.name}`)}
                      >
                        {f.chosen ? '已加入' : f.locked ? '已敌对' : '宣誓加入'}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {vm.trades.length > 0 && (
                <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid #36312B' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#FDE68A', marginBottom: 6 }}>
                    银溪镇商队交易（{vm.trades.length} 项）
                  </div>
                  {vm.trades.slice(0, 15).map((t) => (
                    <div className="kr2d-row" key={t.tradeId}>
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                          {t.merchantName} · {t.giveItemName}
                          <span style={{ fontSize: 10.5, color: '#A69C8E', marginLeft: 6 }}>
                            存 {t.stock}/{t.maxStock} · {t.refreshRemainingHours}h 刷新
                          </span>
                        </div>
                        <div style={{ fontSize: 11, color: '#A69C8E', marginTop: 2 }}>
                          需 {t.currencyName} {t.unitCost}
                          {t.couponCost !== null && ` · 抵价券 ${t.couponCost}`}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className={`kr2d-btn ${t.canBuyWithCurrency ? 'primary' : ''}`}
                          style={{ padding: '4px 8px', fontSize: 11 }}
                          disabled={!t.canBuyWithCurrency}
                          title="点击买1 · Shift买5 · Ctrl全买"
                          onClick={(e) => {
                            const qty = e.ctrlKey || e.metaKey ? Math.max(1, t.stock) : e.shiftKey ? Math.min(5, Math.max(1, t.stock)) : 1;
                            dispatchWithFeedback({ type: 'TRADE', tradeId: t.tradeId, count: qty, payItemId: t.currencyItemId }, `购买 ${t.giveItemName} ×${qty}`);
                          }}
                        >
                          购买
                        </button>
                        {t.stock >= 5 && (
                          <button
                            type="button"
                            className="kr2d-btn"
                            style={{ padding: '4px 6px', fontSize: 11 }}
                            disabled={!t.canBuyWithCurrency}
                            onClick={() => dispatchWithFeedback({ type: 'TRADE', tradeId: t.tradeId, count: 5, payItemId: t.currencyItemId }, `购买 ${t.giveItemName} ×5`)}
                          >
                            ×5
                          </button>
                        )}
                        {t.couponItemId && (
                          <button
                            type="button"
                            className="kr2d-btn"
                            style={{ padding: '4px 7px', fontSize: 11 }}
                            disabled={!t.canBuyWithCoupon}
                            onClick={() => dispatchWithFeedback({ type: 'TRADE', tradeId: t.tradeId, count: 1, payItemId: t.couponItemId! }, `抵价券兑换 ${t.giveItemName}`)}
                          >
                            券兑
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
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
              {studioTab === 'science' && (
                <RemixScienceAssayPanel
                  vm={vm}
                  manifest={artManifest}
                  onDispatch={dispatchWithFeedback}
                />
              )}
              {studioItems.length === 0 ? (
                <div className="kr2d-empty">暂无已解锁的配方，请先建造对应工坊或研发前置科技。</div>
              ) : (
                (studioTab === 'science' ? sortScienceRecipes(studioItems).ordered : studioItems).slice(0, 40).map((r) => (
                  <div className="kr2d-row" key={`${r.station}-${r.id}`} style={r.completed ? { opacity: 0.68 } : undefined}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>
                        {r.name}
                        {shouldShowRecipeCost(r) && <span style={{ fontSize: 11, color: '#A69C8E' }}> ({r.timeCostHours}h)</span>}
                      </div>
                      {shouldShowRecipeCost(r) ? (
                        <div style={{ fontSize: 11, color: '#A69C8E', marginTop: 2 }}>
                          {r.requirements.map((q) => (
                            <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 8 }}>
                              {q.name} 需{q.need}/有{q.have}
                            </span>
                          ))}
                          {r.requirements.length === 0 && '无材料消耗'}
                        </div>
                      ) : (
                        r.desc && <div style={{ fontSize: 11, color: '#A69C8E', marginTop: 2 }}>{r.desc}</div>
                      )}
                    </div>
                    {r.completed ? (
                      <span style={{ fontSize: 11, fontWeight: 600, color: '#4ADE80', background: 'rgba(20, 83, 45, 0.35)', border: '1px solid rgba(74, 222, 128, 0.35)', borderRadius: 999, padding: '2px 9px', whiteSpace: 'nowrap' }}>
                        已研发
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={`kr2d-btn ${r.canExecute ? 'primary' : ''}`}
                        disabled={!r.canExecute}
                        onClick={() => dispatchWithFeedback(r.command, `${r.name}...`)}
                      >
                        {r.canExecute ? (r.station === 'science' ? '研发' : '制作') : (r.disabledReason ?? '不可用')}
                      </button>
                    )}
                  </div>
                ))
              )}
            </>
          )}

          {sideTab === 'camp' && (
            <>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
                {([
                  ['build', '基础建造'],
                  ['upgrade', '设施升级'],
                  ['farm', `农田(${vm.facilities.farm.slots.length}/${vm.facilities.farm.slotCap})`],
                  ['trap', `陷阱(${vm.facilities.traps.slots.length}/${vm.facilities.traps.slotCap})`],
                  ['alco', `酿酒(${vm.facilities.alco.slots.length}/${vm.facilities.alco.slotCap})`],
                  ['utility', '水井/卫生'],
                ] as const).map(([sub, lbl]) => (
                  <button
                    key={sub}
                    type="button"
                    className={`kr2d-btn ${campSubTab === sub ? 'primary' : ''}`}
                    style={{ padding: '4px 7px', fontSize: 11 }}
                    onClick={() => setCampSubTab(sub)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {campSubTab === 'build' && (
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
                  {sortBuildList(visibleBuildings).map((b) => (
                    <div className="kr2d-row" key={b.buildingId} style={b.owned ? { opacity: 0.68 } : undefined}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                          {b.owned ? b.displayLabel : b.name}
                          {shouldShowBuildingCost(b) && (
                            <span style={{ fontSize: 11, color: '#A69C8E', marginLeft: 6 }}>
                              耗时 {b.timeNeed}h
                            </span>
                          )}
                        </div>
                        {b.desc && <div style={{ fontSize: 11.5, color: '#D6CFC2', marginTop: 2 }}>{b.desc}</div>}
                        {shouldShowBuildingCost(b) && (
                          <div style={{ fontSize: 11, marginTop: 3 }}>
                            {b.requirements.map((q) => (
                              <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 8 }}>
                                {q.name} 需{q.need}/有{q.have}
                              </span>
                            ))}
                          </div>
                        )}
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
                        {!b.unlocked ? '未解锁' : b.owned ? '已建' : '建造'}
                      </button>
                    </div>
                  ))}
                </>
              )}

              {campSubTab === 'upgrade' && sortUpgradeChains(vm.upgrades).map((u) => (
                <div className="kr2d-row" key={u.chainId} style={!u.nextUpgrade ? { opacity: 0.68 } : undefined}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      {u.baseBuildingName}升级 <span style={{ fontSize: 11, color: '#2DD4BF' }}>Lv.{u.currentLevel}/{u.maxLevel}</span>
                    </div>
                    {u.nextUpgrade ? (
                      <>
                        <div style={{ fontSize: 11.5, color: '#D6CFC2', marginTop: 2 }}>{u.nextUpgrade.name} · {u.nextUpgrade.desc}</div>
                        <div style={{ fontSize: 11, marginTop: 2 }}>
                          {u.nextUpgrade.requirements.map((q) => (
                            <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 8 }}>
                              {q.name} 需{q.need}/有{q.have}
                            </span>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div style={{ fontSize: 11, color: '#4ADE80' }}>已升至满级</div>
                    )}
                  </div>
                  {u.nextUpgrade && (
                    <button
                      type="button"
                      className={`kr2d-btn ${u.nextUpgrade.canUpgrade ? 'primary' : ''}`}
                      disabled={!u.nextUpgrade.canUpgrade}
                      onClick={() => dispatchWithFeedback({ type: 'UPGRADE_BUILDING_CHAIN', chainId: u.chainId, upgradeId: u.nextUpgrade!.upgradeId }, `升级 ${u.baseBuildingName}...`)}
                    >
                      {u.baseOwned ? '升级' : '需先建'}
                    </button>
                  )}
                </div>
              ))}

              {campSubTab === 'farm' && (
                !vm.facilities.farm.owned ? (
                  <div className="kr2d-empty">尚未建造农田，请先在「基础建造」中修建农田。</div>
                ) : (
                  <>
                    {getWinterFacilityBanner('farm', vm.clock.season) && (
                        <div style={{ marginBottom: 6, padding: '7px 10px', borderRadius: 7, background: 'rgba(14, 116, 144, 0.22)', border: '1px solid rgba(56, 189, 248, 0.45)', color: '#BAE6FD', fontSize: 12, fontWeight: 600 }}>
                          {getWinterFacilityBanner('farm', vm.clock.season)}
                        </div>
                      )}
                    {vm.facilities.farm.slots.map((s) => (
                      <div className="kr2d-row" key={s.id}>
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 600 }}>{s.itemName}</div>
                          <div style={{ fontSize: 11, color: s.ready ? '#4ADE80' : '#A69C8E' }}>
                            {s.ready ? '已成熟，可收获' : `生长进度 ${Math.floor(s.elapsedHours)} / ${s.timeMax}h`}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`kr2d-btn ${s.ready ? 'primary' : ''}`}
                          disabled={!s.ready}
                          onClick={() => dispatchWithFeedback({ type: 'HARVEST_CROP', slotId: s.id }, `收获 ${s.itemName}`)}
                        >
                          收获
                        </button>
                      </div>
                    ))}
                    {vm.facilities.farm.crops.map((c) => (
                      <div className="kr2d-row" key={c.cropId}>
                        <div>
                          <div style={{ fontSize: 12.5, fontWeight: 600 }}>播种 · {c.name} ({c.timeMax}h)</div>
                          <div style={{ fontSize: 11 }}>
                            {c.requirements.map((q) => (
                              <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 6 }}>
                                {q.name} 需{q.need}/有{q.have}
                              </span>
                            ))}
                          </div>
                        </div>
                        {(() => {
                          const btn = resolveFacilityActionButton({
                            facility: 'farm',
                            season: vm.clock.season,
                            slotsUsed: vm.facilities.farm.slots.length,
                            slotCap: vm.facilities.farm.slotCap,
                            canExecute: c.canPlant,
                          });
                          return (
                            <button
                              type="button"
                              className={`kr2d-btn ${btn.enabled ? 'primary' : ''}`}
                              disabled={!btn.enabled}
                              onClick={() => dispatchWithFeedback({ type: 'PLANT_CROP', cropId: c.cropId }, `播种 ${c.name}`)}
                            >
                              {btn.label}
                            </button>
                          );
                        })()}
                      </div>
                    ))}
                  </>
                )
              )}

              {campSubTab === 'trap' && (
                !vm.facilities.traps.owned ? (
                  <div className="kr2d-empty">尚未建造陷阱，请先在「基础建造」中修建陷阱。</div>
                ) : (
                  <>
                    {vm.facilities.traps.slots.map((s) => (
                      <div className="kr2d-row" key={s.id}>
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 600 }}>{s.trapName}</div>
                          <div style={{ fontSize: 11, color: s.triggered ? '#4ADE80' : s.isSentry ? '#F59E0B' : '#A69C8E' }}>
                            {s.triggered
                              ? `已捕获 · ${s.rewardItems.map((it) => `${it.name} ×${it.count}`).join(' · ')}`
                              : s.isSentry
                                ? '防盗警戒中'
                                : `等待捕获 · 剩余 ${Math.ceil(s.remainingHours)}h`}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 4 }}>
                          {!s.isSentry && (
                            <button
                              type="button"
                              className={`kr2d-btn ${s.triggered ? 'primary' : ''}`}
                              disabled={!s.triggered}
                              onClick={() => dispatchWithFeedback({ type: 'HARVEST_TRAP', slotId: s.id }, `收取 ${s.trapName}`)}
                            >
                              收取
                            </button>
                          )}
                          <button
                            type="button"
                            className="kr2d-btn"
                            style={{ color: '#FCA5A5' }}
                            onClick={() => dispatchWithFeedback({ type: 'REMOVE_TRAP', slotId: s.id }, `拆除 ${s.trapName}`)}
                          >
                            拆除
                          </button>
                        </div>
                      </div>
                    ))}
                    {vm.facilities.traps.recipes.map((r) => (
                      <div className="kr2d-row" key={r.trapId}>
                        <div>
                          <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                            布设 · {r.name}{' '}
                            <span style={{ fontSize: 10.5, fontWeight: 500, color: r.isSentry ? '#F59E0B' : '#38BDF8' }}>
                              {r.isSentry ? '防盗警戒' : `捕获率 ${r.chancePct}%`}
                            </span>
                          </div>
                          <div style={{ fontSize: 10.5, color: '#FDE68A' }}>
                            产出：{r.yields.map((y) => `${y.name} ×${y.count}`).join(' · ')}
                          </div>
                          <div style={{ fontSize: 11 }}>
                            {r.requirements.map((q) => (
                              <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 6 }}>
                                {q.name} 需{q.need}/有{q.have}
                              </span>
                            ))}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`kr2d-btn ${r.canSet ? 'primary' : ''}`}
                          disabled={!r.canSet}
                          onClick={() => dispatchWithFeedback({ type: 'SET_TRAP', trapId: r.trapId }, `布设 ${r.name}`)}
                        >
                          布设
                        </button>
                      </div>
                    ))}
                  </>
                )
              )}

              {campSubTab === 'alco' && (
                !vm.facilities.alco.owned ? (
                  <div className="kr2d-empty">尚未建造酿酒桶，请先修建炊具后再建造酿酒桶。</div>
                ) : (
                  <>
                    {getWinterFacilityBanner('alco', vm.clock.season) && (
                        <div style={{ marginBottom: 6, padding: '7px 10px', borderRadius: 7, background: 'rgba(14, 116, 144, 0.22)', border: '1px solid rgba(56, 189, 248, 0.45)', color: '#BAE6FD', fontSize: 12, fontWeight: 600 }}>
                          {getWinterFacilityBanner('alco', vm.clock.season)}
                        </div>
                      )}
                    {vm.facilities.alco.slots.map((s) => (
                      <div className="kr2d-row" key={s.id}>
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 600 }}>{s.itemName}</div>
                          <div style={{ fontSize: 11, color: s.ready ? '#4ADE80' : '#A69C8E' }}>
                            {s.ready ? '发酵完成，可取出' : `发酵中 ${Math.floor(s.elapsedHours)} / ${s.timeMax}h`}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`kr2d-btn ${s.ready ? 'primary' : ''}`}
                          disabled={!s.ready}
                          onClick={() => dispatchWithFeedback({ type: 'HARVEST_BREWING', slotId: s.id }, `取出 ${s.itemName}`)}
                        >
                          取出
                        </button>
                      </div>
                    ))}
                    {vm.facilities.alco.recipes.map((r) => (
                      <div className="kr2d-row" key={r.recipeId}>
                        <div>
                          <div style={{ fontSize: 12.5, fontWeight: 600 }}>酿造 · {r.name} ({r.timeMax}h)</div>
                          <div style={{ fontSize: 11 }}>
                            {r.requirements.map((q) => (
                              <span key={q.itemId} style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', marginRight: 6 }}>
                                {q.name} 需{q.need}/有{q.have}
                              </span>
                            ))}
                          </div>
                        </div>
                        {(() => {
                          const btn = resolveFacilityActionButton({
                            facility: 'alco',
                            season: vm.clock.season,
                            slotsUsed: vm.facilities.alco.slots.length,
                            slotCap: vm.facilities.alco.slotCap,
                            canExecute: r.canStart,
                          });
                          return (
                            <button
                              type="button"
                              className={`kr2d-btn ${btn.enabled ? 'primary' : ''}`}
                              disabled={!btn.enabled}
                              onClick={() => dispatchWithFeedback({ type: 'START_BREWING', recipeId: r.recipeId }, `酿造 ${r.name}`)}
                            >
                              {btn.label}
                            </button>
                          );
                        })()}
                      </div>
                    ))}
                  </>
                )
              )}

              {campSubTab === 'utility' && (
                <>
                  <div className="kr2d-row">
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>水井蓄水：{vm.facilities.well.water} / {vm.facilities.well.cap}</div>
                      <div style={{ fontSize: 11, color: '#A69C8E' }}>
                        {vm.facilities.well.owned ? '每次打水消耗少量体力与 0.5h' : '尚未建造水井'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`kr2d-btn ${vm.facilities.well.owned && vm.facilities.well.water > 0 ? 'primary' : ''}`}
                      disabled={!vm.facilities.well.owned || vm.facilities.well.water < 1}
                      onClick={() => dispatchWithFeedback({ type: 'DRAW_WELL_WATER', amount: 2 }, '从水井打水...')}
                    >
                      打水
                    </button>
                  </div>
                  <div className="kr2d-row">
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>卫生间 · 排泄</div>
                      <div style={{ fontSize: 11, color: '#A69C8E' }}>
                        {!vm.facilities.toilet.owned
                          ? '尚未建造卫生间'
                          : vm.facilities.toilet.excreteCooldown > 0
                            ? `冷却中（剩余 ${Math.ceil(vm.facilities.toilet.excreteCooldown)}h）`
                            : '收集肥料原料，供炼金与种植使用'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`kr2d-btn ${vm.facilities.toilet.owned && vm.facilities.toilet.excreteCooldown <= 0 ? 'primary' : ''}`}
                      disabled={!vm.facilities.toilet.owned || vm.facilities.toilet.excreteCooldown > 0}
                      onClick={() => dispatchWithFeedback({ type: 'USE_TOILET', action: 'excrete' }, '使用卫生间...')}
                    >
                      排泄
                    </button>
                  </div>
                  <div className="kr2d-row">
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>卫生间 · 沐浴</div>
                      <div style={{ fontSize: 11, color: '#A69C8E' }}>
                        {!vm.facilities.toilet.owned
                          ? '尚未建造卫生间'
                          : !vm.facilities.toilet.hasShower
                            ? '需先在「设施升级」中升级淋浴间'
                            : vm.facilities.toilet.showerCooldown > 0
                              ? `冷却中（剩余 ${Math.ceil(vm.facilities.toilet.showerCooldown)}h）`
                              : '恢复大量精神与体力'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`kr2d-btn ${vm.facilities.toilet.owned && vm.facilities.toilet.hasShower && vm.facilities.toilet.showerCooldown <= 0 ? 'primary' : ''}`}
                      disabled={!vm.facilities.toilet.owned || !vm.facilities.toilet.hasShower || vm.facilities.toilet.showerCooldown > 0}
                      onClick={() => dispatchWithFeedback({ type: 'USE_TOILET', action: 'shower' }, '沐浴中...')}
                    >
                      沐浴
                    </button>
                  </div>
                </>
              )}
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
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 8 }}>
                {vm.bigBox.accessible ? (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <button
                      type="button"
                      className={`kr2d-btn ${activeBoxId === 'bag' ? 'primary' : ''}`}
                      style={{ padding: '3px 8px', fontSize: 11 }}
                      onClick={() => setBagContainerTab('bag')}
                    >
                      背包 {vm.bag.items.length}/{vm.bag.capacity}
                    </button>
                    <button
                      type="button"
                      className={`kr2d-btn ${activeBoxId === 'bigBox' ? 'primary' : ''}`}
                      style={{ padding: '3px 8px', fontSize: 11 }}
                      onClick={() => setBagContainerTab('bigBox')}
                    >
                      大箱子 {vm.bigBox.items.length}/{vm.bigBox.capacity}
                    </button>
                  </div>
                ) : (
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#D6CFC2', fontFamily: 'ui-monospace, Menlo, monospace' }}>
                    背包 {vm.bag.items.length}/{vm.bag.capacity}
                  </span>
                )}
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {vm.bigBox.accessible && activeBoxId === 'bag' && (
                    <button
                      type="button"
                      className="kr2d-btn"
                      style={{ padding: '3px 7px', fontSize: 11 }}
                      onClick={() => dispatchWithFeedback({ type: 'TRANSFER_MATERIALS_TO_BOX' }, '已存入全部材料')}
                    >
                      一键存材料
                    </button>
                  )}
                  <button
                    type="button"
                    className="kr2d-btn"
                    style={{ padding: '3px 8px', fontSize: 11 }}
                    onClick={() => dispatchWithFeedback({ type: 'SORT_CONTAINER', boxId: activeBoxId }, '整理完毕')}
                  >
                    排序
                  </button>
                </div>
              </div>

              <div className="kr2d-bag-grid">
                {bagSlots.map((item, idx) =>
                  item ? (
                    <button
                      key={item.itemId}
                      type="button"
                      className={`kr2d-bag-cell ${selectedBagItem?.itemId === item.itemId ? 'selected' : ''}`}
                      onClick={() => {
                        setSelectedBagItemId(item.itemId);
                        if (marketOpen && activeBoxId === 'bag' && item.tradeValue > 0) {
                          setBarterOffers((prev) => ({
                            ...prev,
                            [item.itemId]: Math.min(item.count, (prev[item.itemId] ?? 0) + 1),
                          }));
                        }
                      }}
                      onContextMenu={(e) => handleItemRightClick(e, item, activeBoxId)}
                      title={`${item.name} [${item.categoryLabel}] ×${item.count}${item.statPills.length > 0 ? ' · ' + item.statPills.map((p) => p.label).join(' ') : ''}（右键快捷${activeBoxId === 'bag' ? (item.canUse ? '使用' : item.equipped ? '卸下' : item.canEquip ? '装备' : '存入') : '取出'}）`}
                    >
                      {item.equipped && <span className="kr2d-bag-equipped" title="已装备" />}
                      <div className="kr2d-bag-icon-wrap">
                        {artManifest.resolveItemIcon(item.iconKey ?? item.itemId) ? (
                          <img
                            src={artManifest.resolveItemIcon(item.iconKey ?? item.itemId)!}
                            alt={item.name}
                            className="kr2d-bag-icon"
                          />
                        ) : (
                          <span
                            style={{
                              width: 34,
                              height: 34,
                              borderRadius: 7,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: 13,
                              fontWeight: 700,
                              background: 'rgba(255,255,255,0.06)',
                              border: `1px solid ${bagItemColor(item)}`,
                              color: bagItemColor(item),
                            }}
                          >
                            {item.name.slice(0, 1)}
                          </span>
                        )}
                      </div>
                      <span className="kr2d-bag-name" style={{ color: bagItemColor(item) }}>{item.name}</span>
                      {item.count > 1 && <span className="kr2d-bag-count">×{item.count}</span>}
                      {item.maxDurable !== undefined && item.durable !== undefined && (
                        <div className="kr2d-bag-dur-track">
                          <div
                            className="kr2d-bag-dur-fill"
                            style={{ width: `${Math.max(0, Math.min(100, (item.durable / Math.max(1, item.maxDurable)) * 100))}%` }}
                          />
                        </div>
                      )}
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
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 13.5, color: bagItemColor(selectedBagItem) }}>{selectedBagItem.name}</strong>
                        <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: '#26211C', border: '1px solid #4A4238', color: '#D6CFC2' }}>
                          {selectedBagItem.categoryLabel}
                        </span>
                        <span style={{ fontSize: 11, color: '#A69C8E' }}>×{selectedBagItem.count}</span>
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
                        {activeBoxId === 'bag' && (
                          <button
                            type="button"
                            className="kr2d-btn"
                            style={{ padding: '4px 8px', fontSize: 11, color: '#FCA5A5' }}
                            title="丢弃物品以腾出背包格（Shift 丢弃1个）"
                            onClick={(e) => {
                              const countArg: number | 'all' = e.shiftKey ? 1 : 'all';
                              const dropCount = countArg === 1 ? 1 : selectedBagItem.count;
                              const isGear =
                                selectedBagItem.canEquip ||
                                selectedBagItem.type === 'weapon' ||
                                selectedBagItem.type === 'equip' ||
                                Boolean(selectedBagItem.equipSlot);
                              setPendingDrop({
                                itemId: selectedBagItem.itemId,
                                name: selectedBagItem.name,
                                dropCount,
                                countArg,
                                equipped: selectedBagItem.equipped,
                                isGear,
                              });
                            }}
                          >
                            丢弃
                          </button>
                        )}
                        {selectedBagItem.canEquip && !selectedBagItem.equipped && (
                          <button
                            type="button"
                            className="kr2d-btn"
                            style={{ padding: '4px 9px', fontSize: 11 }}
                            onClick={() => dispatchWithFeedback({ type: 'EQUIP_ITEM', itemId: selectedBagItem.itemId }, `装备 ${selectedBagItem.name}`)}
                          >
                            装备
                          </button>
                        )}
                        {selectedBagItem.equipped && selectedBagItem.equipSlot && (
                          <button
                            type="button"
                            className="kr2d-btn"
                            style={{ padding: '4px 9px', fontSize: 11 }}
                            onClick={() => dispatchWithFeedback({ type: 'UNEQUIP_SLOT', slot: selectedBagItem.equipSlot! }, `卸下 ${selectedBagItem.name}`)}
                          >
                            卸下
                          </button>
                        )}
                        {vm.bigBox.accessible && (
                          <>
                            <button
                              type="button"
                              className="kr2d-btn"
                              style={{ padding: '4px 8px', fontSize: 11 }}
                              title="点击×1 · Shift×5 · Ctrl全部"
                              onClick={(e) =>
                                dispatchWithFeedback({
                                  type: 'TRANSFER_ITEM',
                                  fromBox: activeBoxId,
                                  toBox: activeBoxId === 'bag' ? 'bigBox' : 'bag',
                                  itemId: selectedBagItem.itemId,
                                  count: e.ctrlKey || e.metaKey ? 'all' : e.shiftKey ? 5 : 1,
                                })
                              }
                            >
                              {activeBoxId === 'bag' ? '存1' : '取1'}
                            </button>
                            <button
                              type="button"
                              className="kr2d-btn"
                              style={{ padding: '4px 7px', fontSize: 11 }}
                              onClick={() =>
                                dispatchWithFeedback({
                                  type: 'TRANSFER_ITEM',
                                  fromBox: activeBoxId,
                                  toBox: activeBoxId === 'bag' ? 'bigBox' : 'bag',
                                  itemId: selectedBagItem.itemId,
                                  count: 5,
                                })
                              }
                            >
                              {activeBoxId === 'bag' ? '存5' : '取5'}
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
                    {selectedBagItem.statPills.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 6 }}>
                        {selectedBagItem.statPills.map((pill, pi) => (
                          <span
                            key={`pill-${pi}`}
                            style={{
                              fontSize: 10.5,
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: 999,
                              background: '#1E1A16',
                              border: `1px solid ${pill.tone === 'pos' ? '#166534' : pill.tone === 'neg' ? '#991B1B' : '#574636'}`,
                              color: pill.tone === 'pos' ? '#4ADE80' : pill.tone === 'neg' ? '#F87171' : '#FDE68A',
                            }}
                          >
                            {pill.label}
                          </span>
                        ))}
                      </div>
                    )}
                    {selectedBagItem.identifiedFromDisguise && (
                      <div style={{ fontSize: 11, color: '#C4B5FD', marginBottom: 4 }}>
                        🧪 本局已揭晓秘药（原伪装：{selectedBagItem.identifiedFromDisguise}）
                      </div>
                    )}
                    {selectedBagItem.affixBadge && (
                      <div style={{ fontSize: 11, marginBottom: 5, padding: '4px 7px', borderRadius: 6, background: 'rgba(88, 28, 135, 0.18)', border: '1px solid #6B21A8', display: 'flex', flexDirection: 'column', gap: 2 }}>
                        {selectedBagItem.affixPositiveDesc && (
                          <span style={{ color: '#4ADE80' }}>✦ {selectedBagItem.affixBadge}增益：{selectedBagItem.affixPositiveDesc}</span>
                        )}
                        {selectedBagItem.affixNegativeDesc && (
                          <span style={{ color: '#FCA5A5' }}>✦ {selectedBagItem.affixBadge}代价：{selectedBagItem.affixNegativeDesc}</span>
                        )}
                      </div>
                    )}
                    <div style={{ fontSize: 12, color: '#D6CFC2', lineHeight: 1.5 }}>
                      {selectedBagItem.desc || '普通生存物资。'}
                    </div>
                    <div style={{ fontSize: 10.5, color: '#8C8275', marginTop: 4 }}>
                      💡 右键道具格可快捷使用 / 装备 / 卸下{vm.bigBox.accessible ? ' / 转移' : ''}
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: 12, color: '#A69C8E' }}>
                    {activeBoxId === 'bag' ? '背包空空如也，出门采集些物资吧。' : '大箱子目前为空。'}
                  </div>
                )}
              </div>
            
              <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid #36312B' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#A69C8E' }}>近期日志</span>
                  {logs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSideTab('log')}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        padding: 0,
                        fontSize: 11,
                        color: '#D97706',
                        cursor: 'pointer',
                      }}
                    >
                      全部 ({logs.length}) →
                    </button>
                  )}
                </div>
                {logs.length === 0 ? (
                  <div style={{ fontSize: 11, color: '#78716C' }}>暂无记录</div>
                ) : (
                  logs.slice(0, 6).map((entry) => (
                    <div
                      key={`mini-${entry.id}`}
                      style={{
                        display: 'flex',
                        alignItems: 'baseline',
                        gap: 6,
                        fontSize: 11.5,
                        lineHeight: 1.45,
                        color: LOG_COLORS[entry.tone],
                        padding: entry.category === 'alert' ? '3px 6px' : '2px 0',
                        margin: entry.category === 'alert' ? '2px 0' : 0,
                        borderRadius: entry.category === 'alert' ? 5 : 0,
                        background:
                          entry.category === 'alert'
                            ? entry.tone === 'danger'
                              ? 'rgba(239, 68, 68, 0.12)'
                              : 'rgba(245, 158, 11, 0.10)'
                            : 'transparent',
                        borderLeft:
                          entry.category === 'alert'
                            ? `2px solid ${entry.tone === 'danger' ? '#EF4444' : '#F59E0B'}`
                            : 'none',
                      }}
                    >
                      <span
                        style={{
                          fontSize: 10.5,
                          color: '#8A8073',
                          fontVariantNumeric: 'tabular-nums',
                          flexShrink: 0,
                        }}
                      >
                        {entry.time.clockLabel}
                      </span>
                      <span style={{ flex: 1, minWidth: 0 }}>{entry.text}</span>
                      {entry.repeatCount > 1 && (
                        <span
                          style={{
                            fontSize: 10,
                            lineHeight: 1.2,
                            padding: '1px 5px',
                            borderRadius: 999,
                            background: 'rgba(217, 119, 6, 0.18)',
                            border: '1px solid rgba(245, 158, 11, 0.38)',
                            color: '#FDE68A',
                            fontWeight: 700,
                            flexShrink: 0,
                          }}
                        >
                          ×{entry.repeatCount} 次
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>
</>
          )}

          {sideTab === 'log' && (() => {
            const alertTotal = logs.filter((e) => e.category === 'alert').length;
            const filteredLogs = logs.filter((entry) => {
              if (logFilter === 'all') return true;
              if (logFilter === 'production') return entry.category === 'production' || entry.category === 'explore';
              if (logFilter === 'combat') return entry.category === 'combat';
              return entry.category === 'alert';
            });
            const filterTabs: ReadonlyArray<readonly [LogFilterTab, string, number?]> = [
              ['all', '全部', logs.length],
              ['production', '生产/收获'],
              ['combat', '战斗'],
              ['alert', '告警/事件', alertTotal > 0 ? alertTotal : undefined],
            ];

            return (
              <div style={{ fontSize: 12.5, lineHeight: 1.55 }}>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 5,
                    marginBottom: 8,
                    paddingBottom: 7,
                    borderBottom: '1px solid #36312B',
                  }}
                >
                  {filterTabs.map(([fid, flabel, badgeCount]) => {
                    const active = logFilter === fid;
                    const isAlertTab = fid === 'alert';
                    return (
                      <button
                        key={fid}
                        type="button"
                        onClick={() => setLogFilter(fid)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '3px 9px',
                          borderRadius: 999,
                          fontSize: 11.5,
                          fontWeight: active ? 700 : 500,
                          cursor: 'pointer',
                          border: active
                            ? `1px solid ${isAlertTab ? '#F87171' : '#D97706'}`
                            : '1px solid #3E3730',
                          background: active
                            ? isAlertTab
                              ? 'rgba(239, 68, 68, 0.20)'
                              : 'rgba(217, 119, 6, 0.22)'
                            : '#1F1C18',
                          color: active ? (isAlertTab ? '#FECACA' : '#FDE68A') : '#C4B9A8',
                        }}
                      >
                        <span>{flabel}</span>
                        {badgeCount !== undefined && badgeCount > 0 && (
                          <span
                            style={{
                              fontSize: 10,
                              padding: '0 4px',
                              borderRadius: 999,
                              background: isAlertTab ? 'rgba(239, 68, 68, 0.32)' : 'rgba(255,255,255,0.08)',
                              color: isAlertTab ? '#FCA5A5' : '#D6CFC2',
                            }}
                          >
                            {badgeCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {logs.length === 0 ? (
                  <div className="kr2d-empty">冒险尚未开始，出门探索或建造营地以记录生存日志。</div>
                ) : filteredLogs.length === 0 ? (
                  <div className="kr2d-empty">当前筛选分类暂无日志记录。</div>
                ) : (
                  filteredLogs.map((entry, i) => {
                    const prevEntry = i > 0 ? filteredLogs[i - 1] : undefined;
                    const showDayHeader = !prevEntry || prevEntry.time.day !== entry.time.day;
                    const isAlert = entry.category === 'alert';
                    return (
                      <React.Fragment key={entry.id}>
                        {showDayHeader && (
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              margin: i === 0 ? '2px 0 6px' : '10px 0 6px',
                              padding: '2px 8px',
                              borderRadius: 6,
                              background: '#231F1B',
                              border: '1px solid #3A332C',
                              fontSize: 11,
                              fontWeight: 700,
                              color: '#E7D5B8',
                              letterSpacing: '0.02em',
                            }}
                          >
                            <span>
                              {getSeasonLabel(entry.time.season)} · 第 {entry.time.day} 日
                            </span>
                          </div>
                        )}
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'baseline',
                            gap: 7,
                            padding: isAlert ? '6px 8px' : '5px 2px',
                            margin: isAlert ? '3px 0' : 0,
                            borderRadius: isAlert ? 6 : 0,
                            borderBottom: isAlert ? 'none' : '1px dashed #36312B',
                            borderLeft: isAlert
                              ? `3px solid ${entry.tone === 'danger' ? '#EF4444' : entry.tone === 'gain' ? '#4ADE80' : '#F59E0B'}`
                              : 'none',
                            background: isAlert
                              ? entry.tone === 'danger'
                                ? 'rgba(239, 68, 68, 0.13)'
                                : entry.tone === 'gain'
                                  ? 'rgba(74, 222, 128, 0.10)'
                                  : 'rgba(245, 158, 11, 0.10)'
                              : 'transparent',
                            color: LOG_COLORS[entry.tone],
                          }}
                        >
                          <span
                            style={{
                              fontSize: 11,
                              color: '#8A8073',
                              fontVariantNumeric: 'tabular-nums',
                              flexShrink: 0,
                            }}
                          >
                            {entry.time.clockLabel}
                          </span>
                          <span style={{ flex: 1, minWidth: 0 }}>{entry.text}</span>
                          {entry.repeatCount > 1 && (
                            <span
                              style={{
                                fontSize: 10.5,
                                lineHeight: 1.25,
                                padding: '1px 6px',
                                borderRadius: 999,
                                background: 'rgba(217, 119, 6, 0.20)',
                                border: '1px solid rgba(245, 158, 11, 0.42)',
                                color: '#FDE68A',
                                fontWeight: 700,
                                flexShrink: 0,
                              }}
                            >
                              ×{entry.repeatCount} 次
                            </span>
                          )}
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
              </div>
            );
          })()}
        </div>
      </aside>

      {activeEventModal && (() => {
        const ev = vm.events.find((x) => x.eventId === activeEventModal.eventId);
        if (!ev) return null;
        const portraitUrl = artManifest.resolveNpcPortrait(ev.npcPortraitId);
        const resolved = activeEventModal.resolvedDialog !== undefined;
        const deliveryLabel = ev.giveDesc
          ? ev.giveDesc
          : ev.want.length > 0
            ? `给 ${ev.want.map((w) => `${w.name} ${w.need}`).join(' · ')}`
            : '交付';

        return (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 56,
              background: 'rgba(8, 7, 6, 0.80)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 16,
            }}
          >
            <div
              style={{
                width: 'min(480px, 100%)',
                background: '#1C1917',
                border: '1px solid #574636',
                borderRadius: 12,
                padding: 18,
                color: '#F2EDE4',
                boxShadow: '0 22px 54px rgba(0, 0, 0, 0.72)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
                {portraitUrl && (
                  <img
                    src={portraitUrl}
                    alt={ev.name}
                    style={{ width: 64, height: 64, borderRadius: 10, objectFit: 'cover', border: '1.5px solid #D97706', flexShrink: 0 }}
                  />
                )}
                <div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: '#FDE68A' }}>{ev.name}</div>
                  {ev.desc && <div style={{ fontSize: 12, color: '#A69C8E', marginTop: 2 }}>{ev.desc}</div>}
                </div>
              </div>

              {(ev.interactionType === 'quest' || ev.interactionType === 'quest_repeatable') && (
                <>
                  <div style={{ fontSize: 13, lineHeight: 1.65, color: '#E7E0D4', padding: '10px 12px', borderRadius: 8, background: '#141210', border: '1px solid #36312B', marginBottom: 12 }}>
                    {(resolved ? (activeEventModal.resolvedDialog?.length ? activeEventModal.resolvedDialog : ev.d2) : (ev.d1.length > 0 ? ev.d1 : [ev.desc || '...'])).map((line, i) => (
                      <p key={i} style={{ margin: '0 0 5px' }}>{line}</p>
                    ))}
                    {resolved && (activeEventModal.unlockedPlaces?.length ?? 0) > 0 && (
                      <p style={{ margin: '6px 0 0', color: '#4ADE80', fontWeight: 700 }}>
                        新地点已解锁：[{activeEventModal.unlockedPlaces!.join('、')}]
                      </p>
                    )}
                    {resolved && activeEventModal.giftItems && Object.keys(activeEventModal.giftItems).length > 0 && (
                      <p style={{ margin: '6px 0 0', color: '#FDE68A' }}>
                        获得物资：{Object.entries(activeEventModal.giftItems).map(([k, v]) => `${vm.nameLookup[k] ?? k} ×${v}`).join(' · ')}（已放至背包/拾取区）
                      </p>
                    )}
                  </div>

                  {(!resolved || ev.forever) && ev.want.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                      {ev.want.map((w) => (
                        <span
                          key={w.itemId}
                          style={{
                            padding: '3px 8px',
                            borderRadius: 6,
                            fontSize: 11.5,
                            background: '#141210',
                            border: `1px solid ${w.have >= w.need ? '#15803D' : '#991B1B'}`,
                            color: w.have >= w.need ? '#4ADE80' : '#F87171',
                          }}
                        >
                          {w.name} {w.have}/{w.need}
                        </span>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                    {(!resolved || ev.forever) && (
                      <button
                        type="button"
                        className="kr2d-btn primary"
                        disabled={!ev.canResolve}
                        onClick={() => ctx.dispatch({ type: 'RESOLVE_EVENT', eventId: ev.eventId })}
                      >
                        {deliveryLabel}
                      </button>
                    )}
                    {resolved && activeEventModal.triggerMonsterId && (
                      <button
                        type="button"
                        className="kr2d-btn primary"
                        onClick={() => {
                          const mid = activeEventModal.triggerMonsterId!;
                          setActiveEventModal(null);
                          ctx.dispatch({ type: 'START_COMBAT', monsterId: mid });
                        }}
                      >
                        挑战
                      </button>
                    )}
                    <button type="button" className="kr2d-btn" onClick={() => setActiveEventModal(null)}>
                      返回
                    </button>
                  </div>
                </>
              )}

              {ev.interactionType === 'story_gift' && (
                <>
                  <div style={{ fontSize: 13, lineHeight: 1.65, color: '#E7E0D4', padding: '10px 12px', borderRadius: 8, background: '#141210', border: '1px solid #36312B', marginBottom: 12 }}>
                    {(ev.d2.length > 0 ? ev.d2 : [ev.desc]).map((line, i) => (
                      <p key={i} style={{ margin: '0 0 5px' }}>{line}</p>
                    ))}
                    {ev.placeUnlockLabel && (
                      <p style={{ margin: '6px 0 0', color: '#4ADE80', fontWeight: 700 }}>
                        标出新地点：[{ev.placeUnlockLabel}]
                      </p>
                    )}
                    {ev.gifts.length > 0 && (
                      <p style={{ margin: '6px 0 0', color: '#FDE68A' }}>
                        赠礼：{ev.gifts.map((g) => `${g.name} ×${g.count}`).join(' · ')}
                      </p>
                    )}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    {!ev.experienced && !resolved && (
                      <button
                        type="button"
                        className="kr2d-btn primary"
                        onClick={() => ctx.dispatch({ type: 'RESOLVE_EVENT', eventId: ev.eventId })}
                      >
                        {ev.gifts.length > 0 ? '领取' : '确认'}
                      </button>
                    )}
                    <button type="button" className="kr2d-btn" onClick={() => setActiveEventModal(null)}>
                      返回
                    </button>
                  </div>
                </>
              )}

              {ev.interactionType === 'boss' && (
                <>
                  <div style={{ fontSize: 13, color: '#FCA5A5', padding: '10px 12px', borderRadius: 8, background: '#141210', border: '1px solid #7F1D1D', marginBottom: 12 }}>
                    <p style={{ margin: '0 0 6px' }}>邪恶的封印阵正在震颤，当前魔王强度：Lv.{vm.reincarnation.maouLevel + 1}。</p>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button
                      type="button"
                      className="kr2d-btn primary"
                      onClick={() => {
                        setActiveEventModal(null);
                        ctx.dispatch({ type: 'DUNGEON_STEP', action: 'boss' });
                      }}
                    >
                      挑战
                    </button>
                    <button type="button" className="kr2d-btn" onClick={() => setActiveEventModal(null)}>
                      返回
                    </button>
                  </div>
                </>
              )}

              {ev.interactionType === 'reincarnation' && (
                <>
                  <div style={{ fontSize: 13, color: '#C4B5FD', padding: '10px 12px', borderRadius: 8, background: '#141210', border: '1px solid #4C1D95', marginBottom: 12 }}>
                    <p style={{ margin: '0 0 6px' }}>转生之石允许你携带至多 {vm.reincarnation.keepLimit} 件遗产与天赋进入第 {vm.generation + 2} 周目。</p>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button
                      type="button"
                      className="kr2d-btn primary"
                      disabled={!vm.reincarnation.canReincarnate}
                      onClick={() => {
                        setActiveEventModal(null);
                        ctx.dispatch({ type: 'REINCARNATE' });
                      }}
                    >
                      转生
                    </button>
                    <button type="button" className="kr2d-btn" onClick={() => setActiveEventModal(null)}>
                      返回
                    </button>
                  </div>
                </>
              )}

              {ev.interactionType === 'faction' && (
                <>
                  <div style={{ fontSize: 12.5, color: '#D6CFC2', marginBottom: 10 }}>
                    {vm.faction.choiceName ? `当前已加入阵营：${vm.faction.choiceName}` : '选择一个阵营加入（二选一互斥）：'}
                  </div>
                  {vm.faction.options.map((f) => (
                    <div className="kr2d-row" key={f.id}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{f.name} · 技能「{f.skillName}」</div>
                        <div style={{ fontSize: 11, color: '#A69C8E' }}>{f.desc}</div>
                      </div>
                      <button
                        type="button"
                        className={`kr2d-btn ${!vm.faction.choice ? 'primary' : ''}`}
                        disabled={Boolean(vm.faction.choice)}
                        onClick={() => ctx.dispatch({ type: 'CHOOSE_FACTION', factionId: f.id })}
                      >
                        {f.chosen ? '已加入' : f.locked ? '敌对' : '加入'}
                      </button>
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                    <button type="button" className="kr2d-btn" onClick={() => setActiveEventModal(null)}>
                      返回
                    </button>
                  </div>
                </>
              )}

              {(ev.interactionType === 'thief' || ev.interactionType === 'trainer') && (
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  {ev.interactionType === 'thief' && vm.thief.canAttempt && (
                    <button
                      type="button"
                      className="kr2d-btn primary"
                      onClick={() => {
                        setActiveEventModal(null);
                        ctx.dispatch({ type: 'ATTEMPT_THEFT' });
                      }}
                    >
                      潜行偷窃
                    </button>
                  )}
                  <button type="button" className="kr2d-btn" onClick={() => setActiveEventModal(null)}>
                    返回
                  </button>
                </div>
              )}

              {(!resolved || ev.forever) &&
                !ev.experienced &&
                (ev.interactionType === 'quest' ||
                  ev.interactionType === 'quest_repeatable' ||
                  ev.interactionType === 'story_gift') && (
                  <div style={{ marginTop: 10 }}>
                    <ImprovisedTacticsBench
                      ctx={ctx}
                      vm={vm}
                      targetKind="event"
                      eventId={ev.eventId}
                      improvisedTactics={improvisedTactics}
                      manifest={artManifest}
                      onResolvedVerdict={(verdict) => setLatestEventImprovisedVerdict(verdict)}
                    />
                  </div>
                )}

              {resolved && !ev.forever && latestEventImprovisedVerdict?.eventId === ev.eventId && (
                <div style={{ marginTop: 10 }}>
                  <ImprovisedVerdictCard
                    verdict={latestEventImprovisedVerdict}
                    nameLookup={vm.nameLookup}
                    onDismiss={() => setLatestEventImprovisedVerdict(null)}
                  />
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {trampModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 55,
            background: 'rgba(8, 7, 6, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            style={{
              width: 'min(460px, 100%)',
              background: '#1C1917',
              border: '1px solid #574636',
              borderRadius: 12,
              padding: 18,
              color: '#F2EDE4',
              boxShadow: '0 20px 50px rgba(0, 0, 0, 0.65)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <strong style={{ fontSize: 15, color: '#FDE68A' }}>🥖 饥饿的流浪汉</strong>
              <button type="button" className="kr2d-btn" style={{ padding: '3px 9px', fontSize: 11 }} onClick={() => setTrampModalOpen(false)}>
                离开
              </button>
            </div>
            <div style={{ fontSize: 13, color: '#E7E0D4', padding: '8px 10px', borderRadius: 6, background: '#141210', border: '1px solid #36312B', marginBottom: 10 }}>
              「{vm.placeExploration.tramp.dialog}」
            </div>
            <div style={{ fontSize: 11.5, color: '#A69C8E', marginBottom: 8 }}>
              施舍进度：<strong style={{ color: '#4ADE80' }}>{vm.placeExploration.tramp.foodValue} / {vm.placeExploration.tramp.targetValue}</strong>
              {t('ui.trampHint')}
            </div>
            {trampFeedback && (
              <div style={{ fontSize: 12, color: '#FCA5A5', marginBottom: 8 }}>
                {trampFeedback}
              </div>
            )}
            <div style={{ fontSize: 11.5, color: '#D6CFC2', marginBottom: 6 }}>从背包选择物品施舍：</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 180, overflowY: 'auto' }}>
              {vm.bag.items.length === 0 ? (
                <div style={{ fontSize: 12, color: '#A69C8E' }}>背包里空空如也。</div>
              ) : (
                vm.bag.items.map((item) => (
                  <button
                    key={item.itemId}
                    type="button"
                    className={`kr2d-btn ${item.type === 'food' || item.type === 'cooked' ? 'primary' : ''}`}
                    style={{ padding: '4px 9px', fontSize: 11.5 }}
                    onClick={() => {
                      const res = ctx.dispatch({ type: 'FEED_TRAMP', foodItemId: item.itemId });
                      if (!res.ok) {
                        setTrampFeedback(
                          res.errorCode === 'TRAMP_WANTS_FOOD'
                            ? '流浪汉摇了摇头：「拜托..我要食物啊...」'
                            : '无法施舍该物品。'
                        );
                      } else {
                        setTrampFeedback(null);
                      }
                    }}
                  >
                    {item.name} ×{item.count}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {vm.dead && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 60,
            background: 'rgba(8, 7, 6, 0.84)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            style={{
              width: 'min(440px, 100%)',
              background: '#1C1917',
              border: '1px solid #7F1D1D',
              borderRadius: 12,
              padding: 20,
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.72)',
              color: '#F2EDE4',
            }}
          >
            <div style={{ fontSize: 18, fontWeight: 800, color: '#FCA5A5', marginBottom: 4 }}>
              ☠️ 冒险终结 · 旅途复盘
            </div>
            <div style={{ fontSize: 12.5, color: '#A69C8E', marginBottom: 14 }}>
              你的冒险在荒野的寒夜与硝烟中画上了句号。
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 8,
                marginBottom: 16,
                padding: 12,
                borderRadius: 8,
                background: '#141210',
                border: '1px solid #36312B',
                fontSize: 12.5,
              }}
            >
              <div>存活天数：<strong style={{ color: '#FDE68A' }}>第 {vm.clock.day} 日</strong></div>
              <div>当前周目：<strong style={{ color: '#C4B5FD' }}>第 {vm.generation + 1} 周目</strong></div>
              <div>
                阵亡原因：
                <strong style={{ color: '#F87171' }}>
                  {vm.deathCause === 'starvation'
                    ? '饥饿力竭'
                    : vm.deathCause === 'dehydration'
                      ? '严重脱水'
                      : vm.deathCause === 'hypothermia'
                        ? '失温冻毙'
                        : vm.deathCause === 'insanity'
                          ? t('ui.sanityCollapse')
                          : vm.deathCause?.startsWith('combat:')
                            ? '战死沙场'
                            : '精疲力竭'}
                </strong>
              </div>
              <div>最深地牢：<strong style={{ color: '#38BDF8' }}>第 {vm.dungeon.deepest}/{vm.dungeon.maxFloor} 层</strong></div>
              <div>已完成奇遇：<strong style={{ color: '#4ADE80' }}>{vm.eventStats.completed}/{vm.eventStats.total}</strong></div>
              <div>魔王难度：<strong style={{ color: '#FB923C' }}>Lv.{vm.reincarnation.maouLevel}</strong></div>
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              {vm.reincarnation.canReincarnate && (
                <button
                  type="button"
                  className="kr2d-btn primary"
                  style={{ padding: '7px 14px', fontSize: 12.5 }}
                  onClick={() => dispatchWithFeedback({ type: 'REINCARNATE' }, '开启转生轮回')}
                >
                  转生继承（第 {vm.generation + 2} 周目）
                </button>
              )}
              <button
                type="button"
                className="kr2d-btn"
                style={{ padding: '7px 14px', fontSize: 12.5 }}
                onClick={() => dispatchWithFeedback({ type: 'REINCARNATE', keepItemIds: [], keepSkillIds: [] }, '重新开始冒险')}
              >
                重新开始
              </button>
            </div>
          </div>
        </div>
      )}

      <nav className="kr2d-mobile-nav" aria-label="移动端底部导航">
        <button type="button" className={`kr2d-mbtn ${vm.scene.current === 'home' && !outboundMap && sideTab === 'actions' ? 'active' : ''}`} onClick={() => { setOutboundMap(false); setSideTab('actions'); }}>⛺ 营地</button>
        <button type="button" className={`kr2d-mbtn ${outboundMap || vm.scene.current === 'place' ? 'active' : ''}`} onClick={() => { setOutboundMap(true); setSideTab('actions'); }}>🗺️ 探索</button>
        <button type="button" className={`kr2d-mbtn ${sideTab === 'studio' ? 'active' : ''}`} onClick={() => setSideTab('studio')}>⚒️ 工坊</button>
        <button type="button" className={`kr2d-mbtn ${sideTab === 'events' || sideTab === 'bag' ? 'active' : ''}`} onClick={() => setSideTab(sideTab === 'events' ? 'bag' : 'events')}>📜 奇遇/包</button>
      </nav>
      <DropConfirmModal
        item={pendingDrop}
        onCancel={() => setPendingDrop(null)}
        onConfirm={(item) => {
          setPendingDrop(null);
          dispatchWithFeedback(
            { type: 'DROP_BAG_ITEM', itemId: item.itemId, count: item.countArg },
            `丢弃 ${item.name} ×${item.dropCount}`
          );
        }}
      />
    </div>
  );
}
