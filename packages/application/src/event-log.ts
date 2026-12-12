import type { DomainEvent, EquipSlot, Season } from '@kubition/domain';
import type { GameCommand } from './commands.js';
import { getSeasonLabel, t, translateErrorCode } from './i18n.js';
import type { GameViewModel } from './view-model.js';

export interface LogEntry {
  readonly text: string;
  readonly tone: 'info' | 'gain' | 'warn' | 'danger' | 'system';
}

export type LogCategory = 'production' | 'explore' | 'combat' | 'alert' | 'system';

export interface LogTimestamp {
  readonly day: number;
  readonly hour: number;
  readonly clockLabel: string;
  readonly season: Season;
}

export type VitalKey = 'hp' | 'full' | 'moist' | 'ps' | 'san' | 'temp';

export type FoldTemplateKind =
  | 'craft'
  | 'collect'
  | 'harvest'
  | 'seed_or_set'
  | 'use_item'
  | 'sleep'
  | 'toilet_shower'
  | 'toilet_excrete'
  | 'transfer'
  | 'trade'
  | 'take_loot';

export interface LogFoldPayload {
  readonly kind: FoldTemplateKind;
  readonly prefixLabel: string;
  readonly targetLabel?: string;
  readonly gained: Readonly<Record<string, number>>;
  readonly consumed: Readonly<Record<string, number>>;
  readonly overflow: Readonly<Record<string, number>>;
  readonly vitals: Readonly<Partial<Record<VitalKey, number>>>;
  readonly hours: number;
  readonly nameLookup: Readonly<Record<string, string>>;
}

export interface AggregatedLogEntry {
  readonly id: string;
  readonly text: string;
  readonly tone: LogEntry['tone'];
  readonly category: LogCategory;
  readonly time: LogTimestamp;
  readonly mergeKey?: string;
  readonly repeatCount: number;
  readonly foldPayload?: LogFoldPayload;
}

const DEATH_CAUSE_LABELS: Record<string, string> = {
  starvation: '饥荒',
  dehydration: '脱水',
  frozen: '严寒',
  hypothermia: '严寒',
  insanity: '精神崩溃',
  exhaustion: '力竭',
};

const EQUIP_SLOT_LABELS: Record<EquipSlot, string> = {
  weapon: '武器',
  head: '头部',
  body: '护甲',
  hand: '手部',
  foot: '鞋靴',
  neck: '饰品',
};

let nextLogSeq = 1;
function allocLogId(): string {
  const id = `log_${nextLogSeq}`;
  nextLogSeq += 1;
  return id;
}

export function formatClockHHMM(hour: number): string {
  const safeHour = Number.isFinite(hour) ? hour : 0;
  const normalized = ((safeHour % 24) + 24) % 24;
  const totalMinutes = Math.round(normalized * 60) % (24 * 60);
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatCompactHours(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return '0';
  const rounded = Math.round(hours * 10) / 10;
  if (rounded === 0 && hours > 0) {
    return String(Math.round(hours * 100) / 100);
  }
  return String(rounded);
}

function buildTimestamp(vm: GameViewModel): LogTimestamp {
  return {
    day: vm.clock.day,
    hour: vm.clock.hour,
    clockLabel: formatClockHHMM(vm.clock.hour),
    season: vm.clock.season,
  };
}

function resolveName(id: string | undefined, nameLookup?: Readonly<Record<string, string>>): string {
  if (!id) return '未知';
  return nameLookup?.[id] ?? id;
}

function resolveDeathCause(cause: string, nameLookup?: Readonly<Record<string, string>>): string {
  if (cause.startsWith('combat:')) {
    const mid = cause.slice('combat:'.length);
    return `战败于 ${resolveName(mid, nameLookup)}`;
  }
  return DEATH_CAUSE_LABELS[cause] ?? cause;
}

function formatVitalDelta(delta: Readonly<Partial<Record<VitalKey, number>>>): string {
  const fields: ReadonlyArray<readonly [VitalKey, string]> = [
    ['hp', t('vital.hp')],
    ['full', t('vital.full')],
    ['moist', t('vital.moist')],
    ['ps', t('vital.ps')],
    ['san', t('vital.san')],
    ['temp', t('vital.temp')],
  ];
  const parts: string[] = [];
  for (const [k, label] of fields) {
    const raw = delta[k];
    if (typeof raw !== 'number' || Math.abs(raw) < 0.05) continue;
    const rounded = Math.round(raw * 10) / 10;
    if (rounded === 0) continue;
    parts.push(`${label} ${rounded > 0 ? '+' : ''}${rounded}`);
  }
  return parts.join('、');
}

function addCountMap(
  base: Record<string, number>,
  itemId: string,
  count: number
): void {
  if (!itemId || !Number.isFinite(count) || count <= 0) return;
  base[itemId] = (base[itemId] ?? 0) + count;
}

function subtractCountMap(
  base: Record<string, number>,
  itemId: string,
  count: number
): void {
  if (!itemId || !Number.isFinite(count) || count <= 0) return;
  const cur = base[itemId] ?? 0;
  if (cur <= count) {
    delete base[itemId];
  } else {
    base[itemId] = cur - count;
  }
}

function mergeCountMaps(
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>
): Record<string, number> {
  const out: Record<string, number> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    addCountMap(out, k, v);
  }
  return out;
}

function mergeVitalMaps(
  a: Readonly<Partial<Record<VitalKey, number>>>,
  b: Readonly<Partial<Record<VitalKey, number>>>
): Partial<Record<VitalKey, number>> {
  const keys: readonly VitalKey[] = ['hp', 'full', 'moist', 'ps', 'san', 'temp'];
  const out: Partial<Record<VitalKey, number>> = {};
  for (const k of keys) {
    const va = a[k] ?? 0;
    const vb = b[k] ?? 0;
    const sum = Math.round((va + vb) * 100) / 100;
    if (Math.abs(sum) >= 0.01) {
      out[k] = sum;
    }
  }
  return out;
}

function formatItemMap(
  items: Readonly<Record<string, number>>,
  nameLookup?: Readonly<Record<string, string>>
): string {
  return Object.entries(items)
    .filter(([, c]) => c > 0)
    .map(([id, c]) => `${resolveName(id, nameLookup)} ×${c}`)
    .join('、');
}

function formatCostAndTimeParen(
  consumedText: string,
  hours: number
): string {
  const parts: string[] = [];
  if (consumedText) parts.push(`耗：${consumedText}`);
  if (hours > 0.001) parts.push(`${consumedText ? '' : '· '}${formatCompactHours(hours)}h`);
  if (parts.length === 0) return '';
  if (parts.length === 2) {
    return `（${parts[0]} · ${formatCompactHours(hours)}h）`;
  }
  return `（${parts[0]}）`;
}

function formatGainAndOverflow(
  gained: Readonly<Record<string, number>>,
  overflow: Readonly<Record<string, number>>,
  nameLookup?: Readonly<Record<string, string>>,
  gainVerb = '获得 '
): string {
  const gainedStr = formatItemMap(gained, nameLookup);
  const overflowStr = formatItemMap(overflow, nameLookup);
  if (gainedStr && overflowStr) {
    return `${gainVerb}${gainedStr}，溢出 ${overflowStr} 暂存地面`;
  }
  if (gainedStr) {
    return `${gainVerb}${gainedStr}`;
  }
  if (overflowStr) {
    return `溢出 ${overflowStr} 暂存地面`;
  }
  return '';
}

export function renderFoldPayloadText(payload: LogFoldPayload): string {
  const lookup = payload.nameLookup;
  const consumedStr = formatItemMap(payload.consumed, lookup);
  const vitalStr = formatVitalDelta(payload.vitals);

  switch (payload.kind) {
    case 'craft': {
      const gainStr = formatGainAndOverflow(payload.gained, payload.overflow, lookup, '获得 ');
      const tail = formatCostAndTimeParen(consumedStr, payload.hours);
      return `${payload.prefixLabel}：${gainStr || (payload.targetLabel ? `获得 ${payload.targetLabel}` : '完成')}${tail}`;
    }
    case 'collect': {
      const gainStr = formatGainAndOverflow(payload.gained, payload.overflow, lookup, '获得 ');
      const tail = formatCostAndTimeParen(consumedStr, payload.hours);
      return `${payload.prefixLabel}：${gainStr || '一无所获'}${tail}`;
    }
    case 'harvest': {
      const gainStr = formatGainAndOverflow(payload.gained, payload.overflow, lookup, '获得 ');
      const tail = formatCostAndTimeParen(consumedStr, payload.hours);
      return `${payload.prefixLabel}：${gainStr || '完成收获'}${tail}`;
    }
    case 'seed_or_set': {
      const tail = formatCostAndTimeParen(consumedStr, payload.hours);
      const countSum = Object.values(payload.gained).reduce((s, n) => s + n, 0);
      const target = payload.targetLabel ?? '目标';
      return `${payload.prefixLabel}：「${target}」${countSum > 1 ? ` ×${countSum}` : ''}${tail}`;
    }
    case 'use_item': {
      const usedText = consumedStr || (payload.targetLabel ? `${payload.targetLabel} ×1` : '物品');
      return `使用 ${usedText}（${vitalStr || '体征已满'}）`;
    }
    case 'sleep': {
      const hText = `${formatCompactHours(payload.hours)}h`;
      const header = payload.targetLabel ? `${payload.targetLabel} · 睡了 ${hText}` : `睡了 ${hText}`;
      const costTail = consumedStr ? `（耗：${consumedStr}）` : '';
      return `睡眠（${header}）：${vitalStr || '体征已满'}${costTail}`;
    }
    case 'toilet_shower': {
      const tail = formatCostAndTimeParen(consumedStr, payload.hours);
      return `淋浴休整：${vitalStr || '体征已满'}${tail}`;
    }
    case 'toilet_excrete': {
      const gainStr = formatGainAndOverflow(payload.gained, payload.overflow, lookup, '获得 ');
      const tail = formatCostAndTimeParen(consumedStr, payload.hours);
      return `如厕施肥：${gainStr || '完成排泄'}${tail}`;
    }
    case 'transfer': {
      const movedStr = formatItemMap(payload.gained, lookup);
      return `转移物资（${payload.prefixLabel}）：${movedStr}`;
    }
    case 'trade': {
      const gainStr = formatGainAndOverflow(payload.gained, payload.overflow, lookup, '换得 ');
      const costTail = consumedStr ? `（耗：${consumedStr}）` : '';
      return `${payload.prefixLabel}：${gainStr || '成交'}${costTail}`;
    }
    case 'take_loot': {
      const takenStr = formatItemMap(payload.gained, lookup);
      return `拾取地面物资：${takenStr || '完成拾取'}`;
    }
  }
}

export function createClientAlertLogEntry(
  text: string,
  vm: GameViewModel,
  tone: LogEntry['tone'] = 'danger'
): AggregatedLogEntry {
  return {
    id: allocLogId(),
    text,
    tone,
    category: 'alert',
    time: buildTimestamp(vm),
    repeatCount: 1,
  };
}

function makeFoldEntry(params: {
  readonly category: LogCategory;
  readonly tone: LogEntry['tone'];
  readonly time: LogTimestamp;
  readonly mergeKey: string;
  readonly payload: LogFoldPayload;
}): AggregatedLogEntry {
  return {
    id: allocLogId(),
    text: renderFoldPayloadText(params.payload),
    tone: params.tone,
    category: params.category,
    time: params.time,
    mergeKey: params.mergeKey,
    repeatCount: 1,
    foldPayload: params.payload,
  };
}

function makePlainEntry(params: {
  readonly text: string;
  readonly category: LogCategory;
  readonly tone: LogEntry['tone'];
  readonly time: LogTimestamp;
  readonly mergeKey?: string;
}): AggregatedLogEntry {
  return {
    id: allocLogId(),
    text: params.text,
    tone: params.tone,
    category: params.category,
    time: params.time,
    ...(params.mergeKey ? { mergeKey: params.mergeKey } : {}),
    repeatCount: 1,
  };
}

export function aggregateCommandLogs(
  command: GameCommand | undefined,
  events: readonly DomainEvent[],
  vm: GameViewModel
): AggregatedLogEntry[] {
  if (!command && events.length === 0) {
    return [];
  }

  const lookup = vm.nameLookup;
  const time = buildTimestamp(vm);

  // 1. Collect net numbers across the entire transaction
  const gained: Record<string, number> = {};
  const consumed: Record<string, number> = {};
  const overflow: Record<string, number> = {};
  const transferred: Record<string, number> = {};
  const lootTaken: Record<string, number> = {};
  const dropped: Record<string, number> = {};
  let vitalsDelta: Partial<Record<VitalKey, number>> = {};
  let sleepMeta: { readonly hours?: number; readonly label?: string; readonly heated?: boolean } | undefined;
  let totalHours = 0;
  let groundLootCleared = false;

  // Chronological passive alerts (we will reverse them for newest-first UI stacking)
  const alertsChronological: AggregatedLogEntry[] = [];
  const secondaryChronological: AggregatedLogEntry[] = [];

  let rejectedEv: Extract<DomainEvent, { type: 'ACTION_REJECTED' }> | undefined;
  let eventBlockedEv: Extract<DomainEvent, { type: 'EVENT_BLOCKED_DIALOG' }> | undefined;
  let eventResolvedEv: Extract<DomainEvent, { type: 'EVENT_RESOLVED' }> | undefined;
  let improvisedResolvedEv: Extract<DomainEvent, { type: 'IMPROVISED_TACTIC_RESOLVED' }> | undefined;
  let itemIdentifiedEv: Extract<DomainEvent, { type: 'ITEM_IDENTIFIED' }> | undefined;
  let forgedAffixEv: Extract<DomainEvent, { type: 'ITEM_FORGED_WITH_AFFIX' }> | undefined;
  let combatEcologyEv: Extract<DomainEvent, { type: 'COMBAT_ECOLOGY_MODIFIED' }> | undefined;
  let combatStartedEv: Extract<DomainEvent, { type: 'COMBAT_STARTED' }> | undefined;
  let combatEndedEv: Extract<DomainEvent, { type: 'COMBAT_ENDED' }> | undefined;
  let skillLearnedEv: Extract<DomainEvent, { type: 'SKILL_LEARNED' }> | undefined;
  let buildingChangedEv: Extract<DomainEvent, { type: 'BUILDING_CHANGED' }> | undefined;
  let buildingUpgradedEv: Extract<DomainEvent, { type: 'BUILDING_UPGRADED' }> | undefined;
  let scienceUnlockedEv: Extract<DomainEvent, { type: 'SCIENCE_UNLOCKED' }> | undefined;
  let batchTransferEv: Extract<DomainEvent, { type: 'BATCH_TRANSFERRED_TO_BOX' }> | undefined;
  let trampFedEv: Extract<DomainEvent, { type: 'TRAMP_FED' }> | undefined;
  let townEventEv: Extract<DomainEvent, { type: 'TOWN_EVENT_TRIGGERED' }> | undefined;
  let factionChosenEv: Extract<DomainEvent, { type: 'FACTION_CHOSEN' }> | undefined;
  let theftResolvedEv: Extract<DomainEvent, { type: 'THEFT_RESOLVED' }> | undefined;
  let quickWeaponsEv: Extract<DomainEvent, { type: 'QUICK_WEAPONS_UPDATED' }> | undefined;
  let securityBoxEv: Extract<DomainEvent, { type: 'SECURITY_BOX_UPDATED' }> | undefined;
  let trapHarvestedEv: Extract<DomainEvent, { type: 'TRAP_HARVESTED' }> | undefined;
  let trapRemovedEv: Extract<DomainEvent, { type: 'TRAP_REMOVED' }> | undefined;
  let dungeonSteppedEv: Extract<DomainEvent, { type: 'DUNGEON_STEPPED' }> | undefined;
  let reincarnatedEv: Extract<DomainEvent, { type: 'REINCARNATED' }> | undefined;

  const combatHits: Array<Extract<DomainEvent, { type: 'COMBAT_HIT' }>> = [];
  const combatMoves: Array<Extract<DomainEvent, { type: 'COMBAT_MOVED' }>> = [];
  const combatStatusTicks: Array<Extract<DomainEvent, { type: 'COMBAT_STATUS_TICK' }>> = [];
  let combatFleeFailedEv: Extract<DomainEvent, { type: 'COMBAT_FLEE_FAILED' }> | undefined;

  const brokenItems: Array<{ itemId: string; count: number }> = [];
  const robberClueGains: Array<{ itemId: string; count: number }> = [];

  for (const ev of events) {
    switch (ev.type) {
      case 'TIME_ADVANCED':
        totalHours += ev.hours;
        break;
      case 'ITEM_GAINED':
        addCountMap(gained, ev.itemId, ev.count);
        break;
      case 'ITEM_CONSUMED':
        addCountMap(consumed, ev.itemId, ev.count);
        break;
      case 'GROUND_LOOT_ADDED':
        for (const [id, c] of Object.entries(ev.items)) {
          addCountMap(overflow, id, c);
        }
        break;
      case 'GROUND_LOOT_TAKEN':
        addCountMap(lootTaken, ev.itemId, ev.count);
        break;
      case 'GROUND_LOOT_CLEARED':
        groundLootCleared = true;
        break;
      case 'ITEM_DROPPED':
        addCountMap(dropped, ev.itemId, ev.count);
        break;
      case 'ITEMS_TRANSFERRED':
        addCountMap(transferred, ev.itemId, ev.count);
        break;
      case 'VITALS_CHANGED':
        if (ev.reason !== 'time_decay') {
          vitalsDelta = mergeVitalMaps(vitalsDelta, ev.delta);
          if (ev.reason === 'sleep' && ev.meta) {
            sleepMeta = ev.meta;
          }
        }
        break;
      case 'ACTION_REJECTED':
        rejectedEv = ev;
        break;
      case 'EVENT_BLOCKED_DIALOG':
        eventBlockedEv = ev;
        break;
      case 'EVENT_RESOLVED':
        eventResolvedEv = ev;
        break;
      case 'IMPROVISED_TACTIC_RESOLVED':
        improvisedResolvedEv = ev;
        break;
      case 'ITEM_IDENTIFIED':
        itemIdentifiedEv = ev;
        if (ev.method === 'drink') {
          alertsChronological.push(
            makePlainEntry({
              text: `🧪 试药揭晓：「${ev.disguiseName}」实为【${ev.realName}】（本局同类秘药已永久解锁真实名称与属性）！`,
              category: 'alert',
              tone: 'gain',
              time,
            })
          );
        }
        break;
      case 'ITEM_FORGED_WITH_AFFIX':
        forgedAffixEv = ev;
        break;
      case 'COMBAT_ECOLOGY_MODIFIED':
        combatEcologyEv = ev;
        break;
      case 'COMBAT_STARTED':
        combatStartedEv = ev;
        break;
      case 'COMBAT_HIT':
        combatHits.push(ev);
        break;
      case 'COMBAT_MOVED':
        combatMoves.push(ev);
        break;
      case 'COMBAT_STATUS_TICK':
        combatStatusTicks.push(ev);
        break;
      case 'COMBAT_FLEE_FAILED':
        combatFleeFailedEv = ev;
        break;
      case 'COMBAT_ENDED':
        combatEndedEv = ev;
        break;
      case 'SKILL_LEARNED':
        skillLearnedEv = ev;
        break;
      case 'BUILDING_CHANGED':
        buildingChangedEv = ev;
        break;
      case 'BUILDING_UPGRADED':
        buildingUpgradedEv = ev;
        break;
      case 'SCIENCE_UNLOCKED':
        scienceUnlockedEv = ev;
        break;
      case 'BATCH_TRANSFERRED_TO_BOX':
        batchTransferEv = ev;
        break;
      case 'TRAMP_FED':
        trampFedEv = ev;
        break;
      case 'TOWN_EVENT_TRIGGERED':
        townEventEv = ev;
        break;
      case 'FACTION_CHOSEN':
        factionChosenEv = ev;
        break;
      case 'THEFT_RESOLVED':
        theftResolvedEv = ev;
        break;
      case 'QUICK_WEAPONS_UPDATED':
        quickWeaponsEv = ev;
        break;
      case 'SECURITY_BOX_UPDATED':
        securityBoxEv = ev;
        break;
      case 'TRAP_HARVESTED':
        trapHarvestedEv = ev;
        break;
      case 'TRAP_REMOVED':
        trapRemovedEv = ev;
        break;
      case 'DUNGEON_STEPPED':
        dungeonSteppedEv = ev;
        break;
      case 'REINCARNATED':
        reincarnatedEv = ev;
        break;

      // --- Independent World & Crisis Alerts ---
      case 'REMIX_MUTATORS_ACTIVATED':
        alertsChronological.push(
          makePlainEntry({
            text: `⚠️ 异变灾变降临（第 ${ev.day} 日）：世界法则「${ev.mutatorNames.join(' · ')}」负面压力已全面激活！`,
            category: 'alert',
            tone: 'danger',
            time,
          })
        );
        break;
      case 'REMIX_FOOD_SPOILED': {
        const spoiledStr = formatItemMap(ev.spoiled, lookup);
        alertsChronological.push(
          makePlainEntry({
            text: `🍄 潮湿霉变：跨天存放的熟食发生霉变损耗（损失 ${spoiledStr || '部分熟食'}）`,
            category: 'alert',
            tone: 'warn',
            time,
          })
        );
        break;
      }
      case 'SEASON_CHANGED':
        alertsChronological.push(
          makePlainEntry({
            text: `🍂 季节更替：${getSeasonLabel(ev.from)} → ${getSeasonLabel(ev.to)}`,
            category: 'alert',
            tone: 'warn',
            time,
          })
        );
        break;
      case 'WEATHER_CHANGED':
        alertsChronological.push(
          makePlainEntry({
            text: `🌦️ 天气变化：转为「${ev.label}」（环境温差 ${ev.tempDelta >= 0 ? '+' : ''}${ev.tempDelta}）`,
            category: 'alert',
            tone: ev.tempDelta <= -4 || ev.tempDelta >= 5 ? 'warn' : 'info',
            time,
          })
        );
        break;
      case 'RESOURCES_REGENERATED':
        alertsChronological.push(
          makePlainEntry({
            text: `🌱 自然再生：经过 ${ev.daysPassed} 天，${ev.placesUpdated} 处野外采集点资源已恢复`,
            category: 'alert',
            tone: 'system',
            time,
          })
        );
        break;
      case 'ITEM_BROKEN':
        brokenItems.push({ itemId: ev.itemId, count: 1 });
        alertsChronological.push(
          makePlainEntry({
            text: `⚠️ 装备损坏：你的「${ev.name}」已损坏${ev.replacedWithSpare ? '（已自动切换备用件）' : '（已自动卸下）'}！`,
            category: 'alert',
            tone: 'danger',
            time,
          })
        );
        break;
      case 'ROBBER_RAIDED': {
        if (ev.clueItemId && ev.clueCount > 0) {
          robberClueGains.push({ itemId: ev.clueItemId, count: ev.clueCount });
        }
        const stolenList = Object.entries(ev.stolen)
          .filter(([, c]) => c > 0)
          .map(([id, c]) => `${resolveName(id, lookup)} ×${c}`);
        const clueText =
          ev.clueCount > 0
            ? ev.clueItemId
              ? `（现场留下 ${resolveName(ev.clueItemId, lookup)} ×${ev.clueCount}）`
              : '（现场留下蛛丝马迹）'
            : '';
        const robberText =
          stolenList.length > 0
            ? `⚠️ 强盗夜袭营地（防御 Lv.${ev.defenseLevel}）！失窃：${stolenList.join('、')}${clueText}`
            : `🛡️ 强盗企图夜袭营地，被营地防御（Lv.${ev.defenseLevel}）成功击退！`;
        alertsChronological.push(
          makePlainEntry({
            text: robberText,
            category: 'alert',
            tone: stolenList.length > 0 ? 'danger' : 'warn',
            time,
          })
        );
        break;
      }
      case 'ELITE_ENCOUNTERED':
        alertsChronological.push(
          makePlainEntry({
            text: `⚠️ 精英乱入：遭遇凶悍的「${ev.monsterName}」！击败可获丰厚战利品！`,
            category: 'alert',
            tone: 'danger',
            time,
          })
        );
        break;
      case 'BOSS_DEFEATED':
        alertsChronological.push(
          makePlainEntry({
            text: `👑 讨伐成功：击败深渊魔王「${ev.monsterName}」！魔王层级升至 Lv.${ev.maouLevel + 1}`,
            category: 'alert',
            tone: 'gain',
            time,
          })
        );
        break;
      case 'PLAYER_DIED':
        alertsChronological.push(
          makePlainEntry({
            text: `💀 第 ${ev.day} 日冒险者倒下了（死因：${resolveDeathCause(ev.cause, lookup)}）`,
            category: 'alert',
            tone: 'danger',
            time,
          })
        );
        break;
      default:
        break;
    }
  }

  // Exclude broken equipment units & robber clue items from main action's net cost/gain maps
  for (const b of brokenItems) {
    subtractCountMap(consumed, b.itemId, b.count);
  }
  for (const c of robberClueGains) {
    subtractCountMap(gained, c.itemId, c.count);
  }

  let mainEntry: AggregatedLogEntry | null = null;

  // Handle blocked event dialog or rejected command first
  if (eventBlockedEv) {
    mainEntry = makePlainEntry({
      text: `💬 ${eventBlockedEv.name}：「${eventBlockedEv.dialog.join(' ')}」`,
      category: 'alert',
      tone: 'warn',
      time,
    });
  } else if (rejectedEv) {
    mainEntry = makePlainEntry({
      text: t('log.actionRejected', { reason: translateErrorCode(rejectedEv.reasonCode) }),
      category: 'alert',
      tone: 'warn',
      time,
    });
  } else if (command) {
    const consumedStr = formatItemMap(consumed, lookup);
    const gainAndOverflow = formatGainAndOverflow(gained, overflow, lookup, '获得 ');
    const costTimeTail = formatCostAndTimeParen(consumedStr, totalHours);
    const timeOnlyTail = totalHours > 0.001 ? `（· ${formatCompactHours(totalHours)}h）` : '';

    switch (command.type) {
      case 'COOK_RECIPE': {
        mainEntry = makeFoldEntry({
          category: 'production',
          tone: 'gain',
          time,
          mergeKey: `cook:${command.outputItemId}:${command.recipeIndex ?? 0}`,
          payload: {
            kind: 'craft',
            prefixLabel: '烹饪',
            targetLabel: resolveName(command.outputItemId, lookup),
            gained,
            consumed,
            overflow,
            vitals: {},
            hours: totalHours,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'CRAFT_ITEM': {
        if (forgedAffixEv) {
          mainEntry = makePlainEntry({
            text: `🔮 触媒锻造：注入「${resolveName(forgedAffixEv.catalystItemId, lookup)}」打造出 ${resolveName(forgedAffixEv.outputItemId, lookup)} ×${forgedAffixEv.count}${costTimeTail}`,
            category: 'production',
            tone: 'gain',
            time,
          });
          break;
        }
        const stationLabel =
          command.station === 'alchemy' ? '炼金' : command.station === 'magic' ? '秘术' : '制造';
        mainEntry = makeFoldEntry({
          category: 'production',
          tone: 'gain',
          time,
          mergeKey: `craft:${command.station}:${command.recipeId}`,
          payload: {
            kind: 'craft',
            prefixLabel: stationLabel,
            targetLabel: resolveName(command.recipeId, lookup),
            gained,
            consumed,
            overflow,
            vitals: {},
            hours: totalHours,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'IDENTIFY_ITEM': {
        if (itemIdentifiedEv) {
          mainEntry = makePlainEntry({
            text: `🧪 试剂化验：「${itemIdentifiedEv.disguiseName}」鉴定揭晓为【${itemIdentifiedEv.realName}】${costTimeTail}`,
            category: 'production',
            tone: 'gain',
            time,
          });
        } else {
          mainEntry = makePlainEntry({
            text: `🧪 试剂化验：鉴定完成${costTimeTail}`,
            category: 'production',
            tone: 'gain',
            time,
          });
        }
        break;
      }
      case 'COLLECT_RESOURCE': {
        const placeName = resolveName(command.placeId, lookup);
        const hasAnyYield = Object.keys(gained).length > 0 || Object.keys(overflow).length > 0;
        mainEntry = makeFoldEntry({
          category: 'explore',
          tone: hasAnyYield ? 'gain' : 'warn',
          time,
          mergeKey: `collect:${command.placeId}:${command.resourceId}`,
          payload: {
            kind: 'collect',
            prefixLabel: `采集（${placeName}）`,
            gained,
            consumed,
            overflow,
            vitals: {},
            hours: totalHours,
            nameLookup: lookup,
          },
        });
        if (combatStartedEv) {
          secondaryChronological.push(
            makePlainEntry({
              text: `⚔️ 野外遭遇偷袭：「${combatStartedEv.monsterName}」！`,
              category: 'combat',
              tone: 'warn',
              time,
            })
          );
        }
        break;
      }
      case 'SCAVENGE': {
        const placeName = resolveName(command.placeId, lookup);
        const hasAnyYield = Object.keys(gained).length > 0 || Object.keys(overflow).length > 0;
        mainEntry = makeFoldEntry({
          category: 'explore',
          tone: hasAnyYield ? 'gain' : 'info',
          time,
          mergeKey: `scavenge:${command.placeId}`,
          payload: {
            kind: 'collect',
            prefixLabel: `拾荒（${placeName}）`,
            gained,
            consumed,
            overflow,
            vitals: {},
            hours: totalHours,
            nameLookup: lookup,
          },
        });
        if (combatStartedEv) {
          secondaryChronological.push(
            makePlainEntry({
              text: `⚔️ 拾荒惊动敌人：「${combatStartedEv.monsterName}」！`,
              category: 'combat',
              tone: 'warn',
              time,
            })
          );
        }
        break;
      }
      case 'HUNT': {
        const placeName = resolveName(command.placeId, lookup);
        if (combatStartedEv) {
          mainEntry = makePlainEntry({
            text: `⚔️ 狩猎（${placeName}）：发现并迎战「${combatStartedEv.monsterName}」${costTimeTail}`,
            category: 'combat',
            tone: 'warn',
            time,
          });
        } else {
          mainEntry = makePlainEntry({
            text: `狩猎（${placeName}）：${gainAndOverflow || '未寻获猎物'}${costTimeTail}`,
            category: 'explore',
            tone: gainAndOverflow ? 'gain' : 'info',
            time,
          });
        }
        break;
      }
      case 'TRAVEL_TO': {
        const destName = resolveName(command.placeId, lookup);
        const discardNote = groundLootCleared ? '，未拾取地面物资已遗留' : '';
        const hPart = totalHours > 0.001 ? `（耗时 ${formatCompactHours(totalHours)}h${discardNote}）` : discardNote ? `（${discardNote.slice(1)}）` : '';
        mainEntry = makePlainEntry({
          text: `前往「${destName}」${hPart}`,
          category: 'explore',
          tone: 'info',
          time,
        });
        break;
      }
      case 'RETURN_HOME': {
        const discardNote = groundLootCleared ? '，未拾取地面物资已遗留' : '';
        const hPart = totalHours > 0.001 ? `（耗时 ${formatCompactHours(totalHours)}h${discardNote}）` : discardNote ? `（${discardNote.slice(1)}）` : '';
        mainEntry = makePlainEntry({
          text: `返回营地${hPart}`,
          category: 'explore',
          tone: 'info',
          time,
        });
        break;
      }
      case 'USE_ITEM': {
        const itemName = resolveName(command.itemId, lookup);
        if (skillLearnedEv) {
          mainEntry = makePlainEntry({
            text: `使用 ${itemName}：技能「${skillLearnedEv.name}」提升至 Lv.${skillLearnedEv.level}`,
            category: 'production',
            tone: 'gain',
            time,
          });
        } else {
          const useConsumed = Object.keys(consumed).length > 0 ? consumed : { [command.itemId]: 1 };
          mainEntry = makeFoldEntry({
            category: 'production',
            tone: 'gain',
            time,
            mergeKey: `use:${command.itemId}`,
            payload: {
              kind: 'use_item',
              prefixLabel: '使用',
              targetLabel: itemName,
              gained: {},
              consumed: useConsumed,
              overflow: {},
              vitals: vitalsDelta,
              hours: totalHours,
              nameLookup: lookup,
            },
          });
        }
        break;
      }
      case 'SLEEP': {
        const bedLabel = sleepMeta?.label
          ? sleepMeta.heated
            ? `火炕·${sleepMeta.label}`
            : sleepMeta.label
          : '';
        const sleepHours = totalHours > 0.001 ? totalHours : sleepMeta?.hours ?? command.hours;
        mainEntry = makeFoldEntry({
          category: 'production',
          tone: 'gain',
          time,
          mergeKey: `sleep:${bedLabel}`,
          payload: {
            kind: 'sleep',
            prefixLabel: '睡眠',
            targetLabel: bedLabel,
            gained: {},
            consumed,
            overflow: {},
            vitals: vitalsDelta,
            hours: sleepHours,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'USE_TOILET': {
        if (command.action === 'shower') {
          mainEntry = makeFoldEntry({
            category: 'production',
            tone: 'gain',
            time,
            mergeKey: 'toilet:shower',
            payload: {
              kind: 'toilet_shower',
              prefixLabel: '淋浴休整',
              gained: {},
              consumed,
              overflow: {},
              vitals: vitalsDelta,
              hours: totalHours,
              nameLookup: lookup,
            },
          });
        } else {
          mainEntry = makeFoldEntry({
            category: 'production',
            tone: 'gain',
            time,
            mergeKey: 'toilet:excrete',
            payload: {
              kind: 'toilet_excrete',
              prefixLabel: '如厕施肥',
              gained,
              consumed,
              overflow,
              vitals: vitalsDelta,
              hours: totalHours,
              nameLookup: lookup,
            },
          });
        }
        break;
      }
      case 'DRAW_WELL_WATER': {
        mainEntry = makeFoldEntry({
          category: 'production',
          tone: 'gain',
          time,
          mergeKey: 'well:draw',
          payload: {
            kind: 'collect',
            prefixLabel: '水井打水',
            gained,
            consumed,
            overflow,
            vitals: {},
            hours: totalHours,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'BUILD_OR_UPGRADE': {
        const bId = buildingChangedEv?.buildingId ?? command.buildingId;
        const lv = buildingChangedEv?.newLevel;
        mainEntry = makePlainEntry({
          text: `建造营地设施：「${resolveName(bId, lookup)}」${lv !== undefined ? ` Lv.${lv}` : ''}${costTimeTail}`,
          category: 'production',
          tone: 'gain',
          time,
        });
        break;
      }
      case 'UPGRADE_BUILDING_CHAIN': {
        const uId = buildingUpgradedEv?.upgradeId ?? command.upgradeId;
        const lv = buildingUpgradedEv?.level;
        mainEntry = makePlainEntry({
          text: `升级营地设施：「${resolveName(uId, lookup)}」${lv !== undefined ? `（Lv.${lv}）` : ''}${costTimeTail}`,
          category: 'production',
          tone: 'gain',
          time,
        });
        break;
      }
      case 'RESEARCH_SCIENCE': {
        const sId = scienceUnlockedEv?.scienceId ?? command.scienceId;
        mainEntry = makePlainEntry({
          text: `科研完成：解锁「${resolveName(sId, lookup)}」${costTimeTail}`,
          category: 'production',
          tone: 'gain',
          time,
        });
        break;
      }
      case 'LEARN_SKILL': {
        const skName = skillLearnedEv?.name ?? resolveName(command.skillId, lookup);
        const lv = skillLearnedEv?.level;
        mainEntry = makePlainEntry({
          text: `技能提升：「${skName}」${lv !== undefined ? ` Lv.${lv}` : ''}${costTimeTail}`,
          category: 'production',
          tone: 'gain',
          time,
        });
        break;
      }
      case 'PLANT_CROP': {
        const cropName = resolveName(command.cropId, lookup);
        mainEntry = makeFoldEntry({
          category: 'production',
          tone: 'system',
          time,
          mergeKey: `plant:${command.cropId}`,
          payload: {
            kind: 'seed_or_set',
            prefixLabel: '农田播种',
            targetLabel: cropName,
            gained: { [command.cropId]: 1 },
            consumed,
            overflow: {},
            vitals: {},
            hours: totalHours,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'HARVEST_CROP': {
        mainEntry = makeFoldEntry({
          category: 'production',
          tone: 'gain',
          time,
          mergeKey: 'harvest:farm',
          payload: {
            kind: 'harvest',
            prefixLabel: '农田丰收',
            gained,
            consumed,
            overflow,
            vitals: {},
            hours: totalHours,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'SET_TRAP': {
        const trapName = resolveName(command.trapId, lookup);
        mainEntry = makeFoldEntry({
          category: 'production',
          tone: 'system',
          time,
          mergeKey: `set_trap:${command.trapId}`,
          payload: {
            kind: 'seed_or_set',
            prefixLabel: '布设陷阱',
            targetLabel: trapName,
            gained: { [command.trapId]: 1 },
            consumed,
            overflow: {},
            vitals: {},
            hours: totalHours,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'HARVEST_TRAP': {
        const trapLabel = trapHarvestedEv ? `收获「${resolveName(trapHarvestedEv.trapId, lookup)}」` : '收获陷阱';
        mainEntry = makeFoldEntry({
          category: 'production',
          tone: 'gain',
          time,
          mergeKey: `harvest_trap:${trapHarvestedEv?.trapId ?? 'any'}`,
          payload: {
            kind: 'harvest',
            prefixLabel: trapLabel,
            gained,
            consumed,
            overflow,
            vitals: {},
            hours: totalHours,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'REMOVE_TRAP': {
        const trapName = trapRemovedEv ? resolveName(trapRemovedEv.trapId, lookup) : '陷阱';
        mainEntry = makePlainEntry({
          text: `拆除陷阱：「${trapName}」`,
          category: 'production',
          tone: 'info',
          time,
        });
        break;
      }
      case 'START_BREWING': {
        const recipeName = resolveName(command.recipeId, lookup);
        mainEntry = makeFoldEntry({
          category: 'production',
          tone: 'system',
          time,
          mergeKey: `brew_start:${command.recipeId}`,
          payload: {
            kind: 'seed_or_set',
            prefixLabel: '酿酒投料',
            targetLabel: recipeName,
            gained: { [command.recipeId]: 1 },
            consumed,
            overflow: {},
            vitals: {},
            hours: totalHours,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'HARVEST_BREWING': {
        mainEntry = makeFoldEntry({
          category: 'production',
          tone: 'gain',
          time,
          mergeKey: 'harvest:alco',
          payload: {
            kind: 'harvest',
            prefixLabel: '酿酒出桶',
            gained,
            consumed,
            overflow,
            vitals: {},
            hours: totalHours,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'TRADE': {
        mainEntry = makeFoldEntry({
          category: 'production',
          tone: 'gain',
          time,
          mergeKey: `trade:${command.tradeId}`,
          payload: {
            kind: 'trade',
            prefixLabel: '商队交易',
            gained,
            consumed,
            overflow,
            vitals: {},
            hours: totalHours,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'EXECUTE_BARTER': {
        mainEntry = makeFoldEntry({
          category: 'production',
          tone: 'gain',
          time,
          mergeKey: `barter:${command.tradeId}`,
          payload: {
            kind: 'trade',
            prefixLabel: '集市易物',
            gained,
            consumed,
            overflow,
            vitals: {},
            hours: totalHours,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'FEED_TRAMP': {
        const vitalStr = formatVitalDelta(vitalsDelta);
        const anchorTownName = vm.market.anchorPlaceId ? resolveName(vm.market.anchorPlaceId, lookup) : '新城镇';
        const progressNote = trampFedEv?.unlockedTown
          ? `，获指明前往「${anchorTownName}」的道路！`
          : trampFedEv
            ? `（好感累计 ${trampFedEv.totalFed} 次）`
            : '';
        mainEntry = makePlainEntry({
          text: `施舍食物：赠予 ${consumedStr || resolveName(command.foodItemId, lookup)}${progressNote}${vitalStr ? `（${vitalStr}）` : ''}`,
          category: trampFedEv?.unlockedTown ? 'alert' : 'explore',
          tone: trampFedEv?.unlockedTown ? 'gain' : 'system',
          time,
        });
        break;
      }
      case 'TRIGGER_TOWN_EVENT': {
        const lv = townEventEv?.level ?? vm.townProgress.townEventLevel;
        mainEntry = makePlainEntry({
          text: `参与城镇事务：城镇声望提升至 Lv.${lv}${gainAndOverflow ? `，${gainAndOverflow}` : ''}${costTimeTail}`,
          category: 'explore',
          tone: 'gain',
          time,
        });
        break;
      }
      case 'EQUIP_ITEM': {
        mainEntry = makePlainEntry({
          text: `装备物品：「${resolveName(command.itemId, lookup)}」`,
          category: 'system',
          tone: 'info',
          time,
        });
        break;
      }
      case 'UNEQUIP_SLOT': {
        mainEntry = makePlainEntry({
          text: `卸下装备（${EQUIP_SLOT_LABELS[command.slot] ?? command.slot}栏）`,
          category: 'system',
          tone: 'info',
          time,
        });
        break;
      }
      case 'TRANSFER_ITEM': {
        const dirLabel = command.fromBox === 'bag' ? '背包 → 大箱子' : '大箱子 → 背包';
        const movedMap = Object.keys(transferred).length > 0 ? transferred : {};
        mainEntry = makeFoldEntry({
          category: 'system',
          tone: 'system',
          time,
          mergeKey: `transfer:${command.fromBox}->${command.toBox}`,
          payload: {
            kind: 'transfer',
            prefixLabel: dirLabel,
            gained: movedMap,
            consumed: {},
            overflow: {},
            vitals: {},
            hours: 0,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'TRANSFER_MATERIALS_TO_BOX':
      case 'TRANSFER_ALL_TO_BOX': {
        const ev = batchTransferEv;
        let text = '背包中暂无可存入或可合并的物品';
        let tone: LogEntry['tone'] = 'info';
        if (ev) {
          if (ev.movedCount > 0 && ev.skippedFullCount > 0) {
            text = `批量收纳：已存入/合并 ${ev.movedCount} 项至大箱子，其余 ${ev.skippedFullCount} 项因箱满跳过`;
            tone = 'system';
          } else if (ev.movedCount > 0) {
            text = `批量收纳：已存入/合并 ${ev.movedCount} 项至大箱子`;
            tone = 'gain';
          } else if (ev.skippedFullCount > 0) {
            text = `批量收纳：大箱子已满且无可合并的同款物品（跳过 ${ev.skippedFullCount} 项）`;
            tone = 'warn';
          }
        }
        mainEntry = makePlainEntry({
          text,
          category: 'system',
          tone,
          time,
        });
        break;
      }
      case 'SORT_CONTAINER': {
        mainEntry = makePlainEntry({
          text: `整理${command.boxId === 'bag' ? '背包' : '大箱子'}物资`,
          category: 'system',
          tone: 'system',
          time,
        });
        break;
      }
      case 'START_COMBAT': {
        const mName = combatStartedEv?.monsterName ?? resolveName(command.monsterId, lookup);
        mainEntry = makePlainEntry({
          text: `⚔️ 发起战斗：迎战「${mName}」`,
          category: 'combat',
          tone: 'warn',
          time,
        });
        break;
      }
      case 'COMBAT_ACTION': {
        const playerDmg = combatHits.filter((h) => h.actor === 'player').reduce((s, h) => s + h.damage, 0);
        const enemyDmg = combatHits.filter((h) => h.actor === 'monster').reduce((s, h) => s + h.damage, 0);
        const poisonDmg = combatStatusTicks.reduce((s, x) => s + x.damage, 0);
        const playerMoves = combatMoves.filter((m) => m.actor === 'player');
        const enemyMoves = combatMoves.filter((m) => m.actor === 'monster');
        const enemyName = vm.battle?.monsterName ?? combatFleeFailedEv?.monsterName ?? '敌人';

        const parts: string[] = [];
        if (command.action === 'use_item') {
          const itemName = itemIdentifiedEv?.realName ?? resolveName(command.itemId, lookup);
          const vStr = formatVitalDelta(vitalsDelta);
          parts.push(`使用 ${itemName}${vStr ? `（${vStr}）` : ''}`);
        }
        if (playerMoves.length > 0) {
          const lastDist = playerMoves[playerMoves.length - 1]!.distance;
          parts.push(`拉近距离至 ${lastDist}`);
        }
        if (playerDmg > 0) {
          const ecoTag = combatEcologyEv
            ? combatEcologyEv.relation === 'weakness'
              ? ` [弱点克制·${combatEcologyEv.ecologyName} ×${combatEcologyEv.multiplier}]`
              : ` [生态抗性·${combatEcologyEv.ecologyName} ×${combatEcologyEv.multiplier}]`
            : '';
          parts.push(`对 ${enemyName} 造成 ${playerDmg} 伤害${ecoTag}`);
        }
        if (poisonDmg > 0) {
          parts.push(`毒素追加 ${poisonDmg} 伤害`);
        }
        if (combatFleeFailedEv) {
          parts.push(`逃跑失败遭 ${combatFleeFailedEv.monsterName} 追击受 ${combatFleeFailedEv.chaseDamage} 伤害`);
        }
        if (enemyMoves.length > 0 && enemyDmg === 0) {
          const lastDist = enemyMoves[enemyMoves.length - 1]!.distance;
          parts.push(`敌人逼近至距离 ${lastDist}`);
        }
        if (enemyDmg > 0) {
          parts.push(`受反击 ${enemyDmg} 伤害`);
        }

        if (parts.length > 0) {
          const ammoNote = command.action === 'attack' && consumedStr ? `（耗：${consumedStr}）` : '';
          const clashTone: LogEntry['tone'] =
            combatFleeFailedEv || (enemyDmg > 0 && playerDmg === 0)
              ? 'danger'
              : playerDmg > 0
                ? 'info'
                : 'info';
          mainEntry = makePlainEntry({
            text: `交锋：${parts.join('，')}${ammoNote}`,
            category: 'combat',
            tone: clashTone,
            time,
          });
        }

        if (combatEndedEv) {
          let endText: string;
          let endTone: LogEntry['tone'];
          if (combatEndedEv.outcome === 'victory') {
            endText = `🏆 战斗胜利！${gainAndOverflow ? `战利品：${gainAndOverflow}` : '成功击败敌人'}${timeOnlyTail}`;
            endTone = 'gain';
          } else if (combatEndedEv.outcome === 'fled') {
            endText = `🏃 成功脱离战斗${timeOnlyTail}`;
            endTone = 'info';
          } else {
            endText = `💥 战斗落败，重伤退却${timeOnlyTail}`;
            endTone = 'danger';
          }
          const endEntry = makePlainEntry({
            text: endText,
            category: 'combat',
            tone: endTone,
            time,
          });
          if (mainEntry) {
            secondaryChronological.push(endEntry);
          } else {
            mainEntry = endEntry;
          }
        }
        break;
      }
      case 'CHOOSE_FACTION': {
        const fName = factionChosenEv?.name ?? resolveName(command.factionId, lookup);
        mainEntry = makePlainEntry({
          text: `宣誓加入阵营：「${fName}」${gainAndOverflow ? `（获赐给养：${formatItemMap(gained, lookup)}）` : ''}`,
          category: 'alert',
          tone: 'gain',
          time,
        });
        break;
      }
      case 'SET_QUICK_WEAPONS': {
        const count = quickWeaponsEv?.weaponIds.length ?? command.weaponIds.length;
        mainEntry = makePlainEntry({
          text: `更新战斗快捷武器栏（已配置 ${count}/3 槽）`,
          category: 'system',
          tone: 'info',
          time,
        });
        break;
      }
      case 'ATTEMPT_THEFT': {
        if (theftResolvedEv?.success) {
          mainEntry = makePlainEntry({
            text: `顺手牵羊得手！${gainAndOverflow || '获取了战利品'}${timeOnlyTail}`,
            category: 'explore',
            tone: 'gain',
            time,
          });
        } else {
          const hpLoss = theftResolvedEv?.penaltyHp ?? 15;
          const guardNote = combatStartedEv ? `，遭「${combatStartedEv.monsterName}」追捕` : '';
          mainEntry = makePlainEntry({
            text: `潜行偷窃失手被察觉！损失 ${hpLoss} 点生命${guardNote}${timeOnlyTail}`,
            category: 'combat',
            tone: 'danger',
            time,
          });
        }
        break;
      }
      case 'TOGGLE_SECURITY_ITEM': {
        const prot = securityBoxEv?.protectedItems.length ?? vm.securityBox.protectedItems.length;
        const cap = securityBoxEv?.capacity ?? vm.securityBox.capacity;
        mainEntry = makePlainEntry({
          text: `更新保险箱防盗格（已保护 ${prot}/${cap} 种物资）`,
          category: 'system',
          tone: 'info',
          time,
        });
        break;
      }
      case 'TAKE_GROUND_LOOT': {
        const takenMap = Object.keys(lootTaken).length > 0 ? lootTaken : gained;
        mainEntry = makeFoldEntry({
          category: 'explore',
          tone: 'gain',
          time,
          mergeKey: 'take_ground_loot',
          payload: {
            kind: 'take_loot',
            prefixLabel: '拾取地面物资',
            gained: takenMap,
            consumed: {},
            overflow: {},
            vitals: {},
            hours: 0,
            nameLookup: lookup,
          },
        });
        break;
      }
      case 'DROP_BAG_ITEM': {
        const dropText = formatItemMap(dropped, lookup) || resolveName(command.itemId, lookup);
        mainEntry = makePlainEntry({
          text: `丢弃物资：${dropText}`,
          category: 'system',
          tone: 'warn',
          time,
        });
        break;
      }
      case 'DUNGEON_STEP': {
        const stepLabel =
          dungeonSteppedEv?.action === 'enter'
            ? `踏入古老地牢（第 ${dungeonSteppedEv.stair} 层）`
            : dungeonSteppedEv?.action === 'next_stair'
              ? `深入地牢第 ${dungeonSteppedEv.stair} 层`
              : dungeonSteppedEv?.action === 'leave'
                ? '撤离古老地牢，返回地面'
                : dungeonSteppedEv
                  ? `探索地牢第 ${dungeonSteppedEv.stair} 层第 ${dungeonSteppedEv.room} 室`
                  : '探索古老地牢';
        if (combatStartedEv) {
          mainEntry = makePlainEntry({
            text: `⚔️ ${stepLabel}：遭遇「${combatStartedEv.monsterName}」${timeOnlyTail}`,
            category: 'combat',
            tone: 'warn',
            time,
          });
        } else if (gainAndOverflow) {
          mainEntry = makePlainEntry({
            text: `${stepLabel}：发现 ${formatItemMap(gained, lookup) || formatItemMap(overflow, lookup)}${Object.keys(overflow).length > 0 && Object.keys(gained).length > 0 ? `（溢出 ${formatItemMap(overflow, lookup)}）` : ''}${timeOnlyTail}`,
            category: 'explore',
            tone: 'gain',
            time,
          });
        } else {
          mainEntry = makePlainEntry({
            text: `${stepLabel}${timeOnlyTail}`,
            category: 'explore',
            tone: 'info',
            time,
          });
        }
        break;
      }
      case 'RESOLVE_EVENT': {
        if (eventResolvedEv) {
          const unlockedStr = eventResolvedEv.unlockedPlaces?.length
            ? `，解锁地点：${eventResolvedEv.unlockedPlaces.map((p) => resolveName(p, lookup)).join('、')}`
            : '';
          const payNote = consumedStr ? `（交付：${consumedStr}）` : '';
          const giftNote = gainAndOverflow ? `（获赠：${formatItemMap(gained, lookup) || formatItemMap(overflow, lookup)}）` : '';
          const battleNote = combatStartedEv ? `，触发战斗「${combatStartedEv.monsterName}」` : '';
          mainEntry = makePlainEntry({
            text: `📜 完成奇遇「${eventResolvedEv.name}」${unlockedStr}${payNote}${giftNote}${battleNote}`,
            category: 'alert',
            tone: 'gain',
            time,
          });
        }
        break;
      }
      case 'APPLY_IMPROVISED_OUTCOME': {
        if (improvisedResolvedEv) {
          const ev = improvisedResolvedEv;
          const outcomeWord = ev.succeeded ? '成功' : '失败';
          const wagerText = formatItemMap(ev.wageredItems, lookup);
          const details: string[] = [];
          if (ev.succeeded) {
            if (ev.escaped) {
              details.push('免伤脱身');
            } else if (ev.damageDealt && ev.damageDealt > 0) {
              details.push(`重创 ${ev.targetName} ${ev.damageDealt} 伤害${ev.bossDamageCapped ? '（Boss上限35%）' : ''}`);
            }
            if (ev.poisonTurnsApplied && ev.poisonTurnsApplied > 0) {
              details.push(`附加中毒 ${ev.poisonTurnsApplied} 回合`);
            }
            if (ev.enemyDefeated) {
              details.push(gainAndOverflow ? `击败获 ${formatItemMap(gained, lookup) || formatItemMap(overflow, lookup)}` : '直接瓦解强敌');
            }
            if (ev.unlockedPlaces?.length) {
              details.push(`解锁地点：${ev.unlockedPlaces.map((p) => resolveName(p, lookup)).join('、')}`);
            } else if (ev.targetKind === 'event' && gainAndOverflow) {
              details.push(`获 ${formatItemMap(gained, lookup) || formatItemMap(overflow, lookup)}`);
            }
            const posVitals = formatVitalDelta(vitalsDelta);
            if (posVitals) details.push(posVitals);
          } else {
            if (ev.counterDamageTaken && ev.counterDamageTaken > 0) {
              details.push(`遭反击受 ${ev.counterDamageTaken} 伤害`);
            }
            const negVitals = formatVitalDelta(vitalsDelta);
            if (negVitals) details.push(negVitals);
          }
          const detailSuffix = details.length > 0 ? `，${details.join('，')}` : '';
          const costSuffix = wagerText ? `（耗：${wagerText}）` : '';
          mainEntry = makePlainEntry({
            text: `🎲 临机破局 [胜率 ${ev.successChancePct}% · 掷骰 ${ev.roll} → ${outcomeWord}]：${ev.narrative}${detailSuffix}${costSuffix}`,
            category: ev.targetKind === 'combat' ? 'combat' : 'alert',
            tone: ev.succeeded ? 'gain' : 'danger',
            time,
          });
        }
        break;
      }
      case 'REINCARNATE': {
        const gen = reincarnatedEv?.generation ?? vm.generation;
        mainEntry = makePlainEntry({
          text: `✨ 开启第 ${gen} 周目转生之旅`,
          category: 'alert',
          tone: 'system',
          time,
        });
        break;
      }
    }
  } else {
    const consumedStr = formatItemMap(consumed, lookup);
    const gainStr = formatGainAndOverflow(gained, overflow, lookup, '获得 ');
    const vitalStr = formatVitalDelta(vitalsDelta);
    const parts: string[] = [];
    if (gainStr) parts.push(gainStr);
    if (consumedStr) parts.push(`耗：${consumedStr}`);
    if (vitalStr) parts.push(vitalStr);
    if (parts.length > 0) {
      mainEntry = makePlainEntry({
        text: `${parts.join(' · ')}${totalHours > 0.001 ? `（· ${formatCompactHours(totalHours)}h）` : ''}`,
        category: 'production',
        tone: gainStr ? 'gain' : 'info',
        time,
      });
    }
  }

  const chronological: AggregatedLogEntry[] = [
    ...(mainEntry ? [mainEntry] : []),
    ...secondaryChronological,
    ...alertsChronological,
  ];

  return chronological.reverse();
}

function mergeTwoFoldEntries(
  older: AggregatedLogEntry,
  newer: AggregatedLogEntry
): AggregatedLogEntry {
  if (!older.foldPayload || !newer.foldPayload) {
    return {
      ...newer,
      id: older.id,
      repeatCount: older.repeatCount + newer.repeatCount,
    };
  }
  const mergedPayload: LogFoldPayload = {
    ...newer.foldPayload,
    gained: mergeCountMaps(older.foldPayload.gained, newer.foldPayload.gained),
    consumed: mergeCountMaps(older.foldPayload.consumed, newer.foldPayload.consumed),
    overflow: mergeCountMaps(older.foldPayload.overflow, newer.foldPayload.overflow),
    vitals: mergeVitalMaps(older.foldPayload.vitals, newer.foldPayload.vitals),
    hours: Math.round((older.foldPayload.hours + newer.foldPayload.hours) * 100) / 100,
    nameLookup: { ...older.foldPayload.nameLookup, ...newer.foldPayload.nameLookup },
  };
  return {
    id: older.id,
    text: renderFoldPayloadText(mergedPayload),
    tone: newer.tone,
    category: newer.category,
    time: newer.time,
    mergeKey: newer.mergeKey,
    repeatCount: older.repeatCount + newer.repeatCount,
    foldPayload: mergedPayload,
  };
}

export function prependAggregatedLogs(
  prevNewestFirst: readonly AggregatedLogEntry[],
  newBatchNewestFirst: readonly AggregatedLogEntry[],
  maxEntries = 200
): AggregatedLogEntry[] {
  if (newBatchNewestFirst.length === 0) {
    return prevNewestFirst.slice(0, maxEntries);
  }
  const stack: AggregatedLogEntry[] = [...prevNewestFirst];
  const chronologicalBatch = [...newBatchNewestFirst].reverse();

  for (const incoming of chronologicalBatch) {
    const top = stack[0];
    if (
      top &&
      incoming.mergeKey &&
      top.mergeKey === incoming.mergeKey &&
      top.time.day === incoming.time.day
    ) {
      stack[0] = mergeTwoFoldEntries(top, incoming);
    } else {
      stack.unshift(incoming);
    }
  }

  return stack.length > maxEntries ? stack.slice(0, maxEntries) : stack;
}

export function formatEventLog(
  ev: DomainEvent,
  nameLookup?: Readonly<Record<string, string>>
): LogEntry | null {
  switch (ev.type) {
    case 'TIME_ADVANCED':
      return {
        text: `时间流逝 ${ev.hours} 小时（第 ${ev.day} 日 ${String(Math.floor(ev.hour)).padStart(2, '0')}:00）`,
        tone: 'info',
      };
    case 'REMIX_MUTATORS_ACTIVATED':
      return {
        text: `⚠️ 异变灾变降临（第 ${ev.day} 日）：世界法则「${ev.mutatorNames.join(' · ')}」负面压力已全面激活！`,
        tone: 'danger',
      };
    case 'REMIX_FOOD_SPOILED':
      return {
        text: `🍄 潮湿霉变：跨天存放的熟食发生霉变损耗（损失 ${formatItemMap(ev.spoiled, nameLookup)}）`,
        tone: 'warn',
      };
    case 'ITEM_IDENTIFIED':
      return {
        text:
          ev.method === 'assay'
            ? `🧪 试剂化验：「${ev.disguiseName}」鉴定揭晓为【${ev.realName}】`
            : `🧪 试药揭晓：「${ev.disguiseName}」实为【${ev.realName}】！`,
        tone: 'gain',
      };
    case 'ITEM_FORGED_WITH_AFFIX':
      return {
        text: `🔮 触媒锻造：注入「${resolveName(ev.catalystItemId, nameLookup)}」打造出 ${resolveName(ev.outputItemId, nameLookup)} ×${ev.count}`,
        tone: 'gain',
      };
    case 'COMBAT_ECOLOGY_MODIFIED':
      return {
        text:
          ev.relation === 'weakness'
            ? `⚡ 弱点克制（${ev.ecologyName}）：伤害 ×${ev.multiplier}`
            : `🛡️ 生态抗性（${ev.ecologyName}）：伤害 ×${ev.multiplier}`,
        tone: ev.relation === 'weakness' ? 'gain' : 'warn',
      };
    case 'WEATHER_CHANGED':
      return {
        text: `天气转变为「${ev.label}」（环境温差 ${ev.tempDelta >= 0 ? '+' : ''}${ev.tempDelta}）。`,
        tone: ev.tempDelta <= -4 || ev.tempDelta >= 5 ? 'warn' : 'info',
      };
    case 'FACTION_CHOSEN':
      return {
        text: `已宣誓加入「${ev.name}」，习得专属能力并获得战争给养（敌对阵营路线已锁定）。`,
        tone: 'gain',
      };
    case 'THEFT_RESOLVED':
      return ev.success
        ? { text: `暗影得手！顺手牵羊获取了战利品。`, tone: 'gain' }
        : { text: `潜行偷窃失手被卫兵察觉！损失 ${ev.penaltyHp ?? 15} 点生命并遭遇反击！`, tone: 'danger' };
    case 'SECURITY_BOX_UPDATED':
      return {
        text: `保险箱防盗格已更新（已保护 ${ev.protectedItems.length}/${ev.capacity} 种物资）。`,
        tone: 'info',
      };
    case 'QUICK_WEAPONS_UPDATED':
      return {
        text: `战斗快捷武器栏已更新（${ev.weaponIds.length}/3 槽）。`,
        tone: 'info',
      };
    case 'SEASON_CHANGED':
      return { text: `季节更替：${getSeasonLabel(ev.from)} → ${getSeasonLabel(ev.to)}`, tone: 'system' };
    case 'ITEM_GAINED':
      return { text: t('log.itemGained', { name: resolveName(ev.itemId, nameLookup), count: ev.count }), tone: 'gain' };
    case 'ITEM_CONSUMED':
      return { text: t('log.itemConsumed', { name: resolveName(ev.itemId, nameLookup), count: ev.count }), tone: 'info' };
    case 'ITEMS_TRANSFERRED':
      return {
        text: `转移物资：${resolveName(ev.itemId, nameLookup)} ×${ev.count}（${ev.fromBox === 'bag' ? '背包 → 大箱子' : '大箱子 → 背包'}）`,
        tone: 'system',
      };
    case 'BATCH_TRANSFERRED_TO_BOX': {
      if (ev.movedCount > 0 && ev.skippedFullCount > 0) {
        return { text: `已存入/合并 ${ev.movedCount} 项至大箱子，其余 ${ev.skippedFullCount} 项因箱满跳过`, tone: 'system' };
      }
      if (ev.movedCount > 0) {
        return { text: `已存入/合并 ${ev.movedCount} 项至大箱子`, tone: 'gain' };
      }
      if (ev.skippedFullCount > 0) {
        return { text: `大箱子已满且无可合并的同款物品（跳过 ${ev.skippedFullCount} 项）`, tone: 'warn' };
      }
      return { text: `背包中暂无可存入或可合并的物品`, tone: 'info' };
    }
    case 'ITEM_BROKEN':
      return {
        text: `你的 ${ev.name} 损坏了！${ev.replacedWithSpare ? '（已自动切换备用件）' : '（已自动卸下）'}`,
        tone: 'danger',
      };
    case 'BUILDING_CHANGED':
      return { text: `营地建筑「${resolveName(ev.buildingId, nameLookup)}」已建成/升级至 Lv.${ev.newLevel}`, tone: 'gain' };
    case 'BUILDING_UPGRADED':
      return { text: `设施「${resolveName(ev.upgradeId, nameLookup)}」升级完成（Lv.${ev.level}）`, tone: 'gain' };
    case 'SCIENCE_UNLOCKED':
      return { text: `科研完成：解锁「${resolveName(ev.scienceId, nameLookup)}」`, tone: 'gain' };
    case 'FARM_PLANTED':
      return { text: `农田已播种「${resolveName(ev.cropId, nameLookup)}」，静待作物成熟`, tone: 'system' };
    case 'FARM_HARVESTED':
      return { text: `农田丰收：收获 ${resolveName(ev.itemId, nameLookup)} ×${ev.amount}`, tone: 'gain' };
    case 'TRAP_SET':
      return { text: `已在营地外围布设「${resolveName(ev.trapId, nameLookup)}」`, tone: 'system' };
    case 'TRAP_HARVESTED': {
      const lootText = Object.entries(ev.reward)
        .filter(([, c]) => c > 0)
        .map(([id, c]) => `${resolveName(id, nameLookup)} ×${c}`)
        .join('、');
      return {
        text: `收获「${resolveName(ev.trapId, nameLookup)}」：${lootText || '猎物'}`,
        tone: 'gain',
      };
    }
    case 'TRAP_REMOVED':
      return { text: `已拆除「${resolveName(ev.trapId, nameLookup)}」`, tone: 'info' };
    case 'ALCO_STARTED':
      return { text: `酿酒桶开始发酵「${resolveName(ev.recipeId, nameLookup)}」`, tone: 'system' };
    case 'ALCO_HARVESTED':
      return { text: `酿酒完成：取出 ${resolveName(ev.itemId, nameLookup)} ×${ev.amount}`, tone: 'gain' };
    case 'WELL_DRAWN':
      return { text: `从水井打水 ×${ev.amount}（井中余水 ${Math.floor(ev.remaining)}）`, tone: 'gain' };
    case 'TOILET_USED':
      return { text: ev.action === 'shower' ? '痛快地洗了个澡，精神恢复了许多' : '完成了生理需求，收集到肥料原料', tone: 'gain' };
    case 'TRADE_EXECUTED':
      return { text: `商队交易成交：换得 ${resolveName(ev.giveItemId, nameLookup)} ×${ev.giveCount}`, tone: 'gain' };
    case 'SCAVENGE_COMPLETED':
      return { text: `拾荒搜刮有所收获。`, tone: 'info' };
    case 'TRAMP_FED':
      return { text: ev.unlockedTown ? '感激地指明了前往新城镇的方向！' : `分享了食物（${ev.totalFed}/2）`, tone: 'system' };
    case 'TOWN_EVENT_TRIGGERED':
      return { text: `参与城镇事务，城镇声望提升至 Lv.${ev.level}`, tone: 'system' };
    case 'RESOURCES_REGENERATED':
      return { text: `经过 ${ev.daysPassed} 天，${ev.placesUpdated} 处野外地点的资源自然再生`, tone: 'system' };
    case 'ROBBER_RAIDED': {
      const stolenCount = Object.values(ev.stolen).reduce((s, n) => s + n, 0);
      return {
        text: `⚠️ 第 ${ev.day} 日强盗潜入营地！失窃 ${stolenCount} 件物资（防御 Lv.${ev.defenseLevel}）${ev.clueCount > 0 ? '，现场留下了蛛丝马迹！' : ''}`,
        tone: 'danger',
      };
    }
    case 'ELITE_ENCOUNTERED':
      return { text: `⚠️ 精英怪物「${ev.monsterName}」突然乱入！击败将获得丰厚战利品！`, tone: 'danger' };
    case 'COMBAT_STARTED':
      return { text: `⚔️ 遭遇敌人：${ev.monsterName}`, tone: 'warn' };
    case 'COMBAT_HIT':
      return {
        text: ev.actor === 'player' ? `你击中了敌人，造成 ${ev.damage} 点伤害` : `敌人反击，你受到 ${ev.damage} 点伤害`,
        tone: ev.actor === 'player' ? 'gain' : 'danger',
      };
    case 'COMBAT_ENDED':
      return {
        text: `战斗结束：${ev.outcome === 'victory' ? '获得胜利' : ev.outcome === 'fled' ? '成功脱身' : '重伤落败'}`,
        tone: ev.outcome === 'victory' ? 'gain' : 'warn',
      };
    case 'SKILL_LEARNED':
      return { text: `🎓 技能提升：${ev.name} Lv.${ev.level}`, tone: 'gain' };
    case 'COMBAT_MOVED':
      return { text: `${ev.actor === 'player' ? '你向前拉近了距离' : '敌人逼近了'}（当前距离 ${ev.distance}）`, tone: 'info' };
    case 'COMBAT_STATUS_TICK':
      return { text: `☠️ 毒素发作：造成 ${ev.damage} 点持续伤害（剩余 ${ev.turnsLeft} 回合）`, tone: 'gain' };
    case 'COMBAT_FLEE_FAILED':
      return { text: `⚠️ 逃跑失败！${ev.monsterName} 追击造成 ${ev.chaseDamage} 点伤害`, tone: 'danger' };
    case 'BOSS_DEFEATED':
      return { text: `👑 击败深渊魔王「${ev.monsterName}」！魔王难度提升至 Lv.${ev.maouLevel + 1}`, tone: 'gain' };
    case 'EVENT_BLOCKED_DIALOG':
      return { text: `💬 ${ev.name}：「${ev.dialog.join(' ')}」`, tone: 'warn' };
    case 'EVENT_RESOLVED':
      return {
        text: `📜 完成奇遇「${ev.name}」${ev.unlockedPlaces?.length ? `（解锁：${ev.unlockedPlaces.join('、')}）` : ''}${ev.dialog.length ? ` — ${ev.dialog.join(' ')}` : ''}`,
        tone: 'system',
      };
    case 'PLAYER_DIED':
      return { text: `💀 第 ${ev.day} 日冒险者倒下了（死因：${resolveDeathCause(ev.cause, nameLookup)}）`, tone: 'danger' };
    case 'REINCARNATED':
      return { text: `✨ 开启第 ${ev.generation} 周目转生之旅`, tone: 'system' };
    case 'ACTION_REJECTED':
      return { text: t('log.actionRejected', { reason: translateErrorCode(ev.reasonCode) }), tone: 'warn' };
    case 'GROUND_LOOT_ADDED': {
      const summary = Object.entries(ev.items)
        .filter(([, c]) => c > 0)
        .map(([id, c]) => `${resolveName(id, nameLookup)} ×${c}`)
        .join('、');
      return { text: `发现物资：${summary || '未知物资'}（背包已满，暂存至临时拾取区）。`, tone: 'warn' };
    }
    case 'GROUND_LOOT_TAKEN':
      return { text: `拾取物资：${resolveName(ev.itemId, nameLookup)} ×${ev.count}。`, tone: 'info' };
    case 'GROUND_LOOT_CLEARED':
      return { text: `离开地点，未拾取的临时物资已留在原地。`, tone: 'warn' };
    case 'ITEM_DROPPED':
      return { text: `已丢弃 ${resolveName(ev.itemId, nameLookup)} ×${ev.count}。`, tone: 'warn' };
    case 'VITALS_CHANGED': {
      if (ev.reason === 'time_decay') return null;
      const deltaText = formatVitalDelta(ev.delta);
      if (ev.reason === 'sleep') {
        const hours = ev.meta?.hours;
        const bed = ev.meta?.label
          ? (ev.meta.heated ? `火炕·${ev.meta.label}` : ev.meta.label)
          : '';
        const prefix = bed ? `在${bed}睡了` : '睡了';
        const hourStr = hours !== undefined ? ` ${hours} 小时` : '一觉';
        return {
          text: `🛏️ ${prefix}${hourStr}（${deltaText || '体征已满'}）`,
          tone: 'gain',
        };
      }
      if (ev.reason.startsWith('use:')) {
        const itemId = ev.reason.slice(4);
        const itemName = resolveName(itemId, nameLookup);
        return {
          text: `🍽️ 使用 ${itemName}${deltaText ? `（${deltaText}）` : ''}`,
          tone: 'gain',
        };
      }
      if (ev.reason === 'shower') {
        return {
          text: `🚿 淋浴舒缓${deltaText ? `（${deltaText}）` : ''}`,
          tone: 'gain',
        };
      }
      if (ev.reason === 'tramp_charity' && deltaText) {
        return {
          text: `💛 施舍食物心生慰藉（${deltaText}）`,
          tone: 'gain',
        };
      }
      if (ev.reason === 'affix_bloodthirst' && deltaText) {
        return {
          text: `🩸 嗜血狂战回复（${deltaText}）`,
          tone: 'gain',
        };
      }
      return null;
    }
    case 'IMPROVISED_TACTIC_RESOLVED': {
      const outcomeWord = ev.succeeded ? '成功' : '失败';
      const wagerText = formatItemMap(ev.wageredItems, nameLookup);
      return {
        text: `🎲 临机破局 [胜率 ${ev.successChancePct}% · 掷骰 ${ev.roll} → ${outcomeWord}]：${ev.narrative}${wagerText ? `（耗：${wagerText}）` : ''}`,
        tone: ev.succeeded ? 'gain' : 'danger',
      };
    }
    case 'DUNGEON_STEPPED':
      return {
        text:
          ev.action === 'enter'
            ? `踏入古老地牢（第 ${ev.stair} 层）`
            : ev.action === 'next_stair'
              ? `深入地牢第 ${ev.stair} 层`
              : ev.action === 'leave'
                ? '撤离古老地牢，返回地面'
                : `探索地牢第 ${ev.stair} 层第 ${ev.room} 室`,
        tone: 'info',
      };
    case 'DUNGEON_LOOT_FOUND': {
      const lootSummary = Object.entries(ev.loot)
        .filter(([, c]) => c > 0)
        .map(([id, c]) => `${resolveName(id, nameLookup)} ×${c}`)
        .join('、');
      return lootSummary ? { text: `地牢搜寻发现：${lootSummary}`, tone: 'gain' } : null;
    }
    case 'SCENE_CHANGED':
    case 'DURABILITY_CHANGED':
      return null;
    default:
      return null;
  }
}

export function formatEventsForAgentLogs(
  events: readonly DomainEvent[],
  nameLookup?: Readonly<Record<string, string>>,
  vm?: GameViewModel,
  command?: GameCommand
): string[] {
  if (vm) {
    const newestFirst = aggregateCommandLogs(command, events, vm);
    return [...newestFirst]
      .reverse()
      .map((entry) => `[${entry.time.day}日 ${entry.time.clockLabel}] ${entry.text}`);
  }
  const out: string[] = [];
  for (const ev of events) {
    if (ev.type === 'TIME_ADVANCED') continue;
    const entry = formatEventLog(ev, nameLookup);
    const text = entry?.text.trim();
    if (text) {
      out.push(text);
    }
  }
  return out;
}
