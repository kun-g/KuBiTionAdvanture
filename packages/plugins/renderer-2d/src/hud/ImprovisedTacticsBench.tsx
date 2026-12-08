import React, { useEffect, useRef, useState } from 'react';
import {
  t,
  MAX_IMPROVISED_TACTIC_CHARS,
  MAX_IMPROVISED_WAGER_TYPES,
  translateErrorCode,
  type DomainEvent,
  type GameViewModel,
  type ImprovisedPlausibility,
  type ImprovisedTacticsPort,
  type PluginContext,
} from '@kubition/application';
import type { AssetManifestPort } from '../assets/manifest.js';

export type ImprovisedResolvedEvent = Extract<DomainEvent, { readonly type: 'IMPROVISED_TACTIC_RESOLVED' }>;

const PLAUSIBILITY_META: Record<
  ImprovisedPlausibility,
  { readonly label: string; readonly color: string; readonly bg: string; readonly border: string }
> = {
  brilliant: {
    label: '🌟 妙手奇策',
    color: '#FDE68A',
    bg: 'rgba(217, 119, 6, 0.22)',
    border: '#F59E0B',
  },
  reasonable: {
    label: '⚖️ 合乎情理',
    color: '#86EFAC',
    bg: 'rgba(22, 101, 52, 0.28)',
    border: '#22C55E',
  },
  stretch: {
    label: '⚡ 剑走偏锋',
    color: '#93C5FD',
    bg: 'rgba(30, 58, 138, 0.28)',
    border: '#3B82F6',
  },
  absurd: {
    label: '💀 荒诞不经 (0%)',
    color: '#FCA5A5',
    bg: 'rgba(127, 29, 29, 0.35)',
    border: '#EF4444',
  },
};

function formatItemLedger(
  map: Readonly<Record<string, number>> | undefined,
  lookup: Readonly<Record<string, string>>
): string {
  if (!map) return '';
  return Object.entries(map)
    .filter(([, c]) => c > 0)
    .map(([id, c]) => `${lookup[id] ?? id} ×${c}`)
    .join('、');
}

function formatVitalsLedger(
  delta: ImprovisedResolvedEvent['vitalsDelta']
): string {
  if (!delta) return '';
  const labels: Array<[keyof NonNullable<typeof delta>, string]> = [
    ['hp', t('vital.hp')],
    ['san', t('vital.san')],
    ['ps', t('vital.ps')],
    ['full', t('vital.full')],
    ['moist', t('vital.moist')],
  ];
  const parts: string[] = [];
  for (const [k, label] of labels) {
    const v = delta[k];
    if (typeof v === 'number' && v !== 0) {
      parts.push(`${label} ${v > 0 ? `+${v}` : `${v}`}`);
    }
  }
  return parts.join(' · ');
}

export function ImprovisedVerdictCard({
  verdict,
  nameLookup,
  onDismiss,
}: {
  readonly verdict: ImprovisedResolvedEvent;
  readonly nameLookup: Readonly<Record<string, string>>;
  readonly onDismiss?: () => void;
}): React.ReactElement {
  const meta = PLAUSIBILITY_META[verdict.plausibility] ?? PLAUSIBILITY_META.stretch;
  const wagerLedger = formatItemLedger(verdict.wageredItems, nameLookup);
  const rewardLedger = formatItemLedger(verdict.rewardedItems, nameLookup);
  const vitalsLedger = formatVitalsLedger(verdict.vitalsDelta);

  const outcomeParts: string[] = [];
  if (verdict.succeeded) {
    if (verdict.escaped) outcomeParts.push('免伤安全脱身');
    if (verdict.damageDealt && verdict.damageDealt > 0) {
      outcomeParts.push(
        `造成 ${verdict.damageDealt} 点重创伤害${verdict.bossDamageCapped ? '（已触发 Boss 35% 硬上限封顶）' : ''}`
      );
    }
    if (verdict.poisonTurnsApplied && verdict.poisonTurnsApplied > 0) {
      outcomeParts.push(`施加中毒 ${verdict.poisonTurnsApplied} 回合`);
    }
    if (verdict.enemyDefeated) outcomeParts.push('直接瓦解击败敌人');
    if (verdict.eventResolved) outcomeParts.push(`完成奇遇「${verdict.targetName}」`);
    if (verdict.unlockedPlaces && verdict.unlockedPlaces.length > 0) {
      outcomeParts.push(`解锁地点：${verdict.unlockedPlaces.map((p) => nameLookup[p] ?? p).join('、')}`);
    }
    if (rewardLedger) outcomeParts.push(`获得：${rewardLedger}`);
    if (vitalsLedger) outcomeParts.push(vitalsLedger);
  } else {
    if (verdict.counterDamageTaken && verdict.counterDamageTaken > 0) {
      outcomeParts.push(`遭反击承受 ${verdict.counterDamageTaken} 点伤害`);
    }
    if (vitalsLedger) outcomeParts.push(vitalsLedger);
    if (outcomeParts.length === 0) outcomeParts.push('战术落空，筹码折损');
  }

  return (
    <div
      data-improvised-verdict-card="true"
      style={{
        background: 'linear-gradient(180deg, #1E1915 0%, #14110E 100%)',
        border: `1.5px solid ${verdict.succeeded ? '#16A34A' : '#DC2626'}`,
        borderRadius: 10,
        padding: '10px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        boxShadow: '0 10px 26px rgba(0, 0, 0, 0.5)',
      }}
    >
      {/* Top Stamp & Plausibility Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 12.5, color: '#FDE68A' }}>🎲 检定裁决卡 · {verdict.targetName}</strong>
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 700,
              padding: '1px 7px',
              borderRadius: 999,
              color: meta.color,
              background: meta.bg,
              border: `1px solid ${meta.border}`,
            }}
          >
            {meta.label}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span
            style={{
              fontSize: 11.5,
              fontWeight: 800,
              letterSpacing: '0.04em',
              padding: '2px 8px',
              borderRadius: 5,
              border: `1.5px solid ${verdict.succeeded ? '#4ADE80' : '#F87171'}`,
              background: verdict.succeeded ? 'rgba(20, 83, 45, 0.45)' : 'rgba(127, 29, 29, 0.45)',
              color: verdict.succeeded ? '#86EFAC' : '#FECACA',
            }}
          >
            {verdict.succeeded ? '【检定成功】' : '【检定失败】'}
          </span>
          {onDismiss && (
            <button
              type="button"
              aria-label="收起检定裁决卡"
              onClick={onDismiss}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#A69C8E',
                fontSize: 13,
                cursor: 'pointer',
                padding: '0 3px',
              }}
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Player Tactic */}
      <div style={{ fontSize: 11.5, color: '#C4BCB0' }}>
        战术：<span style={{ color: '#F2EDE4', fontStyle: 'italic' }}>“{verdict.tactic}”</span>
      </div>

      {/* Modifier Breakdown Bars */}
      {verdict.modifiers.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          {verdict.modifiers.map((mod, i) => {
            const pos = mod.bonusPct >= 0;
            return (
              <span
                key={`${mod.label}-${i}`}
                style={{
                  fontSize: 10.5,
                  padding: '2px 7px',
                  borderRadius: 5,
                  background: pos ? 'rgba(16, 185, 129, 0.13)' : 'rgba(239, 68, 68, 0.13)',
                  border: `1px solid ${pos ? 'rgba(52, 211, 153, 0.35)' : 'rgba(248, 113, 113, 0.35)'}`,
                  color: pos ? '#6EE7B7' : '#FCA5A5',
                  fontWeight: 600,
                }}
              >
                {mod.label} {pos ? `+${mod.bonusPct}%` : `${mod.bonusPct}%`}
              </span>
            );
          })}
        </div>
      )}

      {/* Win Rate Progress Bar + Engine Roll */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          background: '#110F0D',
          border: '1px solid #2F2A24',
          borderRadius: 6,
          padding: '5px 9px',
          fontSize: 11.5,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 160 }}>
          <span style={{ color: '#A69C8E', whiteSpace: 'nowrap' }}>
            判定胜率 <strong style={{ color: '#FDE68A' }}>{verdict.successChancePct}%</strong>
          </span>
          <div style={{ flex: 1, height: 6, borderRadius: 999, background: '#27221D', overflow: 'hidden' }}>
            <div
              style={{
                width: `${Math.max(0, Math.min(100, verdict.successChancePct))}%`,
                height: '100%',
                background: verdict.succeeded
                  ? 'linear-gradient(90deg, #16A34A, #4ADE80)'
                  : 'linear-gradient(90deg, #D97706, #F59E0B)',
              }}
            />
          </div>
        </div>
        <span style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, color: '#E7E0D4' }}>
          引擎掷骰{' '}
          <strong style={{ color: verdict.succeeded ? '#4ADE80' : '#F87171' }}>{verdict.roll}</strong>
          <span style={{ color: '#78716C' }}> / 100</span>
          <span style={{ color: '#78716C', fontSize: 10.5 }}>
            {' '}
            ({verdict.succeeded ? `< ${verdict.successChancePct}` : `≥ ${verdict.successChancePct}`})
          </span>
        </span>
      </div>

      {/* Narrative Description */}
      <div
        style={{
          fontSize: 12,
          lineHeight: 1.55,
          color: '#F2EDE4',
          padding: '6px 9px',
          borderLeft: `3px solid ${verdict.succeeded ? '#22C55E' : '#EF4444'}`,
          background: 'rgba(255, 255, 255, 0.025)',
          borderRadius: '0 5px 5px 0',
        }}
      >
        {verdict.narrative}
      </div>

      {/* Material & Effect Settlement Ledger */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 3,
          fontSize: 11,
          color: '#C4BCB0',
          borderTop: '1px dashed #2E2924',
          paddingTop: 6,
        }}
      >
        {wagerLedger && (
          <div>
            消耗筹码：<strong style={{ color: '#FCA5A5' }}>{wagerLedger}</strong>
          </div>
        )}
        <div>
          实际结算：
          <strong style={{ color: verdict.succeeded ? '#86EFAC' : '#FBBF24' }}>
            {outcomeParts.join(' · ')}
          </strong>
        </div>
      </div>
    </div>
  );
}

export interface ImprovisedTacticsBenchProps {
  readonly ctx: PluginContext;
  readonly vm: GameViewModel;
  readonly targetKind: 'combat' | 'event';
  readonly eventId?: string;
  readonly improvisedTactics?: ImprovisedTacticsPort;
  readonly manifest: AssetManifestPort;
  readonly defaultExpanded?: boolean;
  readonly onResolvedVerdict?: (verdict: ImprovisedResolvedEvent) => void;
}

export function ImprovisedTacticsBench({
  ctx,
  vm,
  targetKind,
  eventId,
  improvisedTactics,
  manifest,
  defaultExpanded = false,
  onResolvedVerdict,
}: ImprovisedTacticsBenchProps): React.ReactElement | null {
  const [portTick, setPortTick] = useState(0);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [wagers, setWagers] = useState<Record<string, number>>({});
  const [tactic, setTactic] = useState('');
  const [evaluating, setEvaluating] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [localVerdict, setLocalVerdict] = useState<ImprovisedResolvedEvent | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!improvisedTactics?.subscribe) return;
    return improvisedTactics.subscribe(() => setPortTick((n) => n + 1));
  }, [improvisedTactics]);

  // Clamp selected wagers whenever bag quantities change
  useEffect(() => {
    setWagers((prev) => {
      let changed = false;
      const next: Record<string, number> = {};
      for (const [itemId, count] of Object.entries(prev)) {
        const bagItem = vm.bag.items.find((b) => b.itemId === itemId);
        if (!bagItem || bagItem.count <= 0) {
          changed = true;
          continue;
        }
        const clamped = Math.max(1, Math.min(bagItem.count, count));
        if (clamped !== count) changed = true;
        next[itemId] = clamped;
      }
      return changed ? next : prev;
    });
  }, [vm.bag.items]);

  // Live stopwatch while waiting for AI DM judgment
  useEffect(() => {
    if (!evaluating) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 150);
    return () => clearInterval(id);
  }, [evaluating]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  void portTick;
  if (!improvisedTactics || !improvisedTactics.isEnabled()) {
    return null;
  }

  const selectedEntries = Object.entries(wagers).filter(([, c]) => c > 0);
  const cleanTactic = tactic.trim();
  const canSubmit = selectedEntries.length >= 1 && selectedEntries.length <= MAX_IMPROVISED_WAGER_TYPES && cleanTactic.length > 0 && !evaluating;

  function toggleBagItem(itemId: string, maxHave: number): void {
    if (evaluating) return;
    setErrorMsg(null);
    setWagers((prev) => {
      if (prev[itemId]) {
        const next = { ...prev };
        delete next[itemId];
        return next;
      }
      if (Object.keys(prev).length >= MAX_IMPROVISED_WAGER_TYPES) {
        return prev;
      }
      return { ...prev, [itemId]: Math.min(1, maxHave) };
    });
  }

  function adjustWagerCount(itemId: string, delta: number, maxHave: number): void {
    if (evaluating) return;
    setWagers((prev) => {
      const cur = prev[itemId];
      if (!cur) return prev;
      const nextCount = Math.max(1, Math.min(maxHave, cur + delta));
      return { ...prev, [itemId]: nextCount };
    });
  }

  async function handleAttemptImprovised(): Promise<void> {
    if (!canSubmit || !improvisedTactics) return;
    setErrorMsg(null);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const t0 = Date.now();
    setStartedAt(t0);
    setNowMs(t0);
    setEvaluating(true);

    try {
      const outcomePayload = await improvisedTactics.evaluateTactic(vm, {
        targetKind,
        ...(eventId ? { eventId } : {}),
        tactic: cleanTactic.slice(0, MAX_IMPROVISED_TACTIC_CHARS),
        wageredItems: Object.fromEntries(selectedEntries),
        signal: ctrl.signal,
      });

      const res = ctx.dispatch({
        type: 'APPLY_IMPROVISED_OUTCOME',
        payload: outcomePayload,
      });

      if (!res.ok) {
        setErrorMsg(`结算被拒绝：${translateErrorCode(res.errorCode ?? '')} (${res.errorCode ?? 'ERROR'})`);
        return;
      }

      const resolvedEv = res.events.find(
        (e): e is ImprovisedResolvedEvent => e.type === 'IMPROVISED_TACTIC_RESOLVED'
      );
      if (resolvedEv) {
        setLocalVerdict(resolvedEv);
        onResolvedVerdict?.(resolvedEv);
      }
      setWagers({});
      setTactic('');
    } catch (err) {
      if (ctrl.signal.aborted) {
        setErrorMsg('已取消本次临机破局请求（未消耗筹码）');
      } else {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (abortRef.current === ctrl) {
        abortRef.current = null;
      }
      setEvaluating(false);
      setStartedAt(null);
    }
  }

  const elapsedSec = startedAt ? ((Math.max(0, nowMs - startedAt)) / 1000).toFixed(1) : '0.0';

  return (
    <div
      data-improvised-bench={targetKind}
      style={{
        marginTop: 6,
        background: '#161310',
        border: '1px solid #574636',
        borderRadius: 9,
        padding: '8px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          background: 'transparent',
          border: 'none',
          padding: 0,
          color: '#FDE68A',
          fontSize: 12,
          fontWeight: 700,
          cursor: 'pointer',
          textAlign: 'left',
        }}
      >
        <span>
          🎲 临机破局台{' '}
          <span style={{ fontWeight: 400, fontSize: 11, color: '#A69C8E' }}>
            （押注 1–3 件背包真实道具 + 一句话战术）
          </span>
        </span>
        <span style={{ fontSize: 11, color: '#C4B5FD', flexShrink: 0 }}>
          {expanded ? '收起 ▴' : '展开破局 ▾'}
        </span>
      </button>

      {expanded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid #2C2722', paddingTop: 8 }}>
          {/* Step 1: Bag Item Wager Selector (1-3 items) */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: '#C4BCB0', marginBottom: 5 }}>
              <span>① 选择押注筹码（已选 {selectedEntries.length} / {MAX_IMPROVISED_WAGER_TYPES} 种，检定即消耗）</span>
              {selectedEntries.length > 0 && !evaluating && (
                <button
                  type="button"
                  onClick={() => setWagers({})}
                  style={{ background: 'transparent', border: 'none', color: '#A69C8E', fontSize: 10.5, cursor: 'pointer' }}
                >
                  清空筹码
                </button>
              )}
            </div>

            {vm.bag.items.length === 0 ? (
              <div style={{ fontSize: 11, color: '#F87171', padding: '4px 0' }}>
                当前背包没有任何可用道具，无法发起临机破局。
              </div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, maxHeight: 88, overflowY: 'auto' }}>
                {vm.bag.items.map((item) => {
                  const chosenCount = wagers[item.itemId] ?? 0;
                  const isChosen = chosenCount > 0;
                  const atCap = !isChosen && selectedEntries.length >= MAX_IMPROVISED_WAGER_TYPES;
                  const iconUrl = manifest.resolveItemIcon(item.itemId);
                  return (
                    <button
                      key={item.itemId}
                      type="button"
                      data-wager-capsule={item.itemId}
                      disabled={atCap || evaluating}
                      onClick={() => toggleBagItem(item.itemId, item.count)}
                      title={`${item.name}（背包存量 ${item.count}）${item.desc ? `：${item.desc}` : ''}`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '3px 8px',
                        borderRadius: 999,
                        fontSize: 11,
                        cursor: atCap || evaluating ? 'not-allowed' : 'pointer',
                        opacity: atCap ? 0.45 : 1,
                        background: isChosen ? 'rgba(217, 93, 36, 0.26)' : '#1E1A16',
                        border: isChosen ? '1px solid #F97316' : '1px solid #3B342C',
                        color: isChosen ? '#FDE68A' : '#E7E0D4',
                        fontWeight: isChosen ? 700 : 500,
                      }}
                    >
                      {iconUrl && (
                        <img src={iconUrl} alt={item.name} style={{ width: 15, height: 15, objectFit: 'contain' }} />
                      )}
                      <span>{item.name}</span>
                      <span style={{ color: isChosen ? '#86EFAC' : '#A69C8E', fontSize: 10.5 }}>
                        ×{item.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Selected Wager Slots with Quantity Adjusters */}
            {selectedEntries.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {selectedEntries.map(([itemId, count]) => {
                  const bagItem = vm.bag.items.find((b) => b.itemId === itemId);
                  const maxHave = bagItem?.count ?? count;
                  const name = bagItem?.name ?? vm.nameLookup[itemId] ?? itemId;
                  return (
                    <div
                      key={`slot-${itemId}`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '3px 7px',
                        borderRadius: 6,
                        background: '#241D17',
                        border: '1px solid #7C4A27',
                        fontSize: 11,
                      }}
                    >
                      <strong style={{ color: '#FDE68A' }}>{name}</strong>
                      <button
                        type="button"
                        aria-label={`减少${name}押注数量`}
                        disabled={count <= 1 || evaluating}
                        onClick={() => adjustWagerCount(itemId, -1, maxHave)}
                        style={{ padding: '0 5px', background: '#171411', color: '#F2EDE4', border: '1px solid #443C33', borderRadius: 4, cursor: count <= 1 ? 'not-allowed' : 'pointer' }}
                      >
                        -
                      </button>
                      <span style={{ minWidth: 28, textAlign: 'center', fontFamily: 'monospace', color: '#86EFAC', fontWeight: 700 }}>
                        {count}/{maxHave}
                      </span>
                      <button
                        type="button"
                        aria-label={`增加${name}押注数量`}
                        disabled={count >= maxHave || evaluating}
                        onClick={() => adjustWagerCount(itemId, 1, maxHave)}
                        style={{ padding: '0 5px', background: '#171411', color: '#F2EDE4', border: '1px solid #443C33', borderRadius: 4, cursor: count >= maxHave ? 'not-allowed' : 'pointer' }}
                      >
                        +
                      </button>
                      <button
                        type="button"
                        aria-label={`移除筹码${name}`}
                        disabled={evaluating}
                        onClick={() => toggleBagItem(itemId, maxHave)}
                        style={{ background: 'transparent', border: 'none', color: '#FCA5A5', cursor: 'pointer', fontSize: 11, padding: '0 2px' }}
                      >
                        ✕
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Step 2: One-Sentence Tactic Input (<= 60 chars) + Submit */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: '#C4BCB0' }}>
              <span>② 一句话战术方案（限 {MAX_IMPROVISED_TACTIC_CHARS} 字）</span>
              <span style={{ fontFamily: 'monospace', fontSize: 10.5, color: cleanTactic.length >= MAX_IMPROVISED_TACTIC_CHARS ? '#FBBF24' : '#8A8073' }}>
                {tactic.length}/{MAX_IMPROVISED_TACTIC_CHARS}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                type="text"
                aria-label="一句话战术输入"
                maxLength={MAX_IMPROVISED_TACTIC_CHARS}
                disabled={evaluating}
                value={tactic}
                onChange={(e) => setTactic(e.target.value.slice(0, MAX_IMPROVISED_TACTIC_CHARS))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && canSubmit) {
                    e.preventDefault();
                    void handleAttemptImprovised();
                  }
                }}
                placeholder="例：把毒物混进酒水摆在火堆旁诱敌饮下..."
                style={{
                  flex: '1 1 210px',
                  background: '#100E0C',
                  color: '#F2EDE4',
                  border: '1px solid #443C33',
                  borderRadius: 6,
                  padding: '6px 9px',
                  fontSize: 12,
                }}
              />
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => void handleAttemptImprovised()}
                style={{
                  padding: '6px 13px',
                  borderRadius: 6,
                  border: canSubmit ? '1px solid #F59E0B' : '1px solid #3A332C',
                  background: canSubmit ? '#D95D24' : '#24201C',
                  color: canSubmit ? '#FFFBEB' : '#6E665C',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: canSubmit ? 'pointer' : 'not-allowed',
                  whiteSpace: 'nowrap',
                }}
              >
                {evaluating ? `🎲 裁决中 (${elapsedSec}s)...` : '🎲 尝试破局'}
              </button>
              {evaluating && (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  style={{
                    padding: '6px 9px',
                    borderRadius: 6,
                    border: '1px solid #7F1D1D',
                    background: '#2A1918',
                    color: '#FCA5A5',
                    fontSize: 11.5,
                    cursor: 'pointer',
                  }}
                >
                  取消
                </button>
              )}
            </div>
          </div>

          {evaluating && (
            <div
              style={{
                fontSize: 11.5,
                color: '#FDE68A',
                background: 'rgba(217, 119, 6, 0.12)',
                border: '1px solid rgba(245, 158, 11, 0.35)',
                borderRadius: 6,
                padding: '5px 8px',
              }}
            >
              ⏳ AI DM 正在结合天时环境、道具属性与角色技能推演检定（已等待 {elapsedSec}s）...
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              style={{
                fontSize: 11.5,
                color: '#FECACA',
                background: 'rgba(127, 29, 29, 0.32)',
                border: '1px solid rgba(239, 68, 68, 0.45)',
                borderRadius: 6,
                padding: '5px 8px',
              }}
            >
              ⚠️ {errorMsg}
            </div>
          )}

          {localVerdict && (
            <ImprovisedVerdictCard
              verdict={localVerdict}
              nameLookup={vm.nameLookup}
              onDismiss={() => setLocalVerdict(null)}
            />
          )}
        </div>
      )}
    </div>
  );
}
