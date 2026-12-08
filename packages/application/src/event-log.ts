import type { DomainEvent } from '@kubition/domain';
import { getSeasonLabel, t, translateErrorCode } from './i18n.js';

export interface LogEntry {
  readonly text: string;
  readonly tone: 'info' | 'gain' | 'warn' | 'danger' | 'system';
}

const DEATH_CAUSE_LABELS: Record<string, string> = {
  starvation: '饥荒',
  dehydration: '脱水',
  frozen: '严寒',
  hypothermia: '严寒',
  insanity: '精神崩溃',
  exhaustion: '力竭',
};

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

function formatVitalDelta(delta: Readonly<Partial<Record<'hp' | 'full' | 'moist' | 'ps' | 'san' | 'temp', number>>>): string {
  const fields: ReadonlyArray<readonly ['hp' | 'full' | 'moist' | 'ps' | 'san' | 'temp', string]> = [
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
        ? { text: `银溪镇暗影得手！顺手牵羊获取了战利品。`, tone: 'gain' }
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
      return { text: ev.unlockedTown ? '流浪汉感激地指明了银溪镇的方向！' : `向流浪汉分享了食物（${ev.totalFed}/2）`, tone: 'system' };
    case 'TOWN_EVENT_TRIGGERED':
      return { text: `参与银溪镇事务，城镇声望提升至 Lv.${ev.level}`, tone: 'system' };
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
          text: `💛 施舍流浪汉心生慰藉（${deltaText}）`,
          tone: 'gain',
        };
      }
      return null;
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

/**
 * Formats a batch of DomainEvents into concise, informative Chinese log lines for Agent `hotObservation.recentLogs`.
 * Skips routine `TIME_ADVANCED` ticks and empty/null entries so models never see bare uppercase event enum names.
 */
export function formatEventsForAgentLogs(
  events: readonly DomainEvent[],
  nameLookup?: Readonly<Record<string, string>>
): string[] {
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
