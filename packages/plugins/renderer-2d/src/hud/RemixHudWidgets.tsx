import React from 'react';
import type {
  EcologyBadgeView,
  GameCommand,
  GameViewModel,
  RemixCatalystOptionView,
  StudioRecipeView,
} from '@kubition/application';
import type { AssetManifestPort } from '../assets/manifest.js';

export function RemixTopMutatorCapsules({
  vm,
  expanded,
  onToggle,
}: {
  readonly vm: GameViewModel;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}): React.ReactElement | null {
  if (vm.worldMode !== 'remix' || !vm.remix) return null;
  const rx = vm.remix;
  return (
    <>
      {rx.mutators.map((m) => (
        <button
          key={m.id}
          type="button"
          data-remix-mutator={m.id}
          onClick={onToggle}
          title={`${m.icon} ${m.name}\n增益：${m.positiveLabel}\n压力：${m.negativeLabel}\n（点击展开/收起异变详情）`}
          className="kr2d-pill"
          style={{
            cursor: 'pointer',
            background: m.penaltyActive ? 'rgba(153, 27, 27, 0.28)' : 'rgba(126, 34, 206, 0.20)',
            borderColor: m.penaltyActive ? '#F87171' : '#C084FC',
            color: m.penaltyActive ? '#FECACA' : '#E9D5FF',
            fontWeight: 700,
          }}
        >
          {m.icon} {m.name}
        </button>
      ))}
      <button
        type="button"
        data-remix-grace-pill={rx.gracePeriod ? 'grace' : 'active'}
        onClick={onToggle}
        title="点击查看本局世界灾变法则、秘药鉴定进度与已穿戴词缀"
        className="kr2d-pill"
        style={{
          cursor: 'pointer',
          background: rx.gracePeriod ? 'rgba(217, 119, 6, 0.18)' : 'rgba(185, 28, 28, 0.28)',
          borderColor: rx.gracePeriod ? '#F59E0B' : '#EF4444',
          color: rx.gracePeriod ? '#FDE68A' : '#FCA5A5',
          fontWeight: 700,
        }}
      >
        {rx.gracePeriod
          ? `⚠️ 异变预警（第 ${rx.activationDay} 日生效 · 剩 ${rx.daysUntilActivation} 天）`
          : '🔥 灾变已生效'}
        {' '}
        {expanded ? '▴' : '▾'}
      </button>
    </>
  );
}

export function RemixTacticalDrawer({
  vm,
  expanded,
  onClose,
}: {
  readonly vm: GameViewModel;
  readonly expanded: boolean;
  readonly onClose: () => void;
}): React.ReactElement | null {
  if (!expanded || vm.worldMode !== 'remix' || !vm.remix) return null;
  const rx = vm.remix;
  return (
    <div
      data-remix-drawer="open"
      style={{
        padding: '9px 14px',
        background: 'linear-gradient(180deg, #1E1726 0%, #171412 100%)',
        borderBottom: '1px solid #4C1D95',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 12.5, color: '#E9D5FF' }}>
            ⚡ 本局世界灾变法则
          </strong>
          <span style={{ fontSize: 11, color: rx.gracePeriod ? '#FDE68A' : '#FCA5A5', fontWeight: 600 }}>
            {rx.gracePeriod
              ? `第 1–${rx.protectionDays} 日为预警保护期（当前仅享受正面增益，负面灾变将于第 ${rx.activationDay} 日激活）`
              : `第 ${rx.activationDay} 日已至，正负双重灾变法则全面生效`}
          </span>
          <span
            style={{
              fontSize: 11,
              color: '#99F6E4',
              background: 'rgba(13, 148, 136, 0.2)',
              border: '1px solid rgba(45, 212, 191, 0.35)',
              borderRadius: 999,
              padding: '1px 8px',
              fontWeight: 600,
            }}
          >
            🧪 秘药图鉴：已揭晓 {rx.identifiedCount}/{rx.totalPotions}
          </span>
        </div>
        <button
          type="button"
          className="kr2d-btn"
          style={{ padding: '2px 8px', fontSize: 11 }}
          onClick={onClose}
        >
          收起
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 8 }}>
        {rx.mutators.map((m) => (
          <div
            key={`drawer-${m.id}`}
            style={{
              padding: '7px 10px',
              borderRadius: 8,
              background: '#141210',
              border: `1px solid ${m.penaltyActive ? '#7F1D1D' : '#4C1D95'}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 3,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <strong style={{ fontSize: 12.5, color: '#F2EDE4' }}>
                {m.icon} {m.name}
              </strong>
              <span
                style={{
                  fontSize: 10,
                  padding: '0.5px 6px',
                  borderRadius: 999,
                  background: m.penaltyActive ? 'rgba(185, 28, 28, 0.25)' : 'rgba(217, 119, 6, 0.18)',
                  border: `1px solid ${m.penaltyActive ? '#EF4444' : '#D97706'}`,
                  color: m.penaltyActive ? '#FCA5A5' : '#FDE68A',
                  fontWeight: 700,
                }}
              >
                {m.penaltyActive ? '压力已激活' : `第 ${rx.activationDay} 日激活压力`}
              </span>
            </div>
            <div style={{ fontSize: 11.5, color: '#4ADE80' }}>✦ 增益：{m.positiveLabel}</div>
            <div style={{ fontSize: 11.5, color: m.penaltyActive ? '#F87171' : '#FBBF24' }}>
              ✦ 压力：{m.negativeLabel}
            </div>
            <div style={{ fontSize: 10.5, color: '#A69C8E', lineHeight: 1.4 }}>{m.summary}</div>
          </div>
        ))}
      </div>

      {rx.equippedAffixes.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontSize: 11 }}>
          <span style={{ color: '#C4B5FD', fontWeight: 700 }}>已激活锻造词缀：</span>
          {rx.equippedAffixes.map((eq) => (
            <span
              key={`${eq.slot}-${eq.affixId}`}
              title={`增益：${eq.positiveDesc}\n代价：${eq.negativeDesc}`}
              style={{
                padding: '1px 7px',
                borderRadius: 999,
                background: '#1E1A16',
                border: '1px solid #6D28D9',
                color: '#E9D5FF',
                fontWeight: 600,
              }}
            >
              {eq.badge} · {eq.itemName}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function RemixScienceAssayPanel({
  vm,
  manifest,
  onDispatch,
}: {
  readonly vm: GameViewModel;
  readonly manifest: AssetManifestPort;
  readonly onDispatch: (cmd: GameCommand, feedback?: string) => void;
}): React.ReactElement | null {
  if (vm.worldMode !== 'remix' || !vm.remix) return null;
  const rx = vm.remix;
  const assay = rx.assay;

  return (
    <div
      data-remix-assay-panel="science"
      style={{
        padding: '8px 10px',
        borderRadius: 8,
        background: 'linear-gradient(180deg, rgba(49, 46, 129, 0.24) 0%, #141210 100%)',
        border: '1px solid #4F46E5',
        marginBottom: 8,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 12.5, color: '#C7D2FE' }}>
          🧪 秘药试剂化验（已揭晓 {rx.identifiedCount}/{rx.totalPotions}）
        </strong>
        <div style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ color: '#A5B4FC' }}>无损鉴定 · 耗时 {assay.timeHours}h</span>
          {assay.requirements.map((q) => (
            <span
              key={`assay-req-${q.itemId}`}
              style={{ color: q.have >= q.need ? '#4ADE80' : '#F87171', fontWeight: 600 }}
            >
              {q.name} 需{q.need}/有{q.have}
            </span>
          ))}
        </div>
      </div>

      {!assay.buildingOwned && (
        <div style={{ fontSize: 11, color: '#FBBF24' }}>
          需先在营地建造 [{assay.requiredBuildingName}] 后方可进行安全试剂化验（也可直接在背包中亲身试饮未知药剂揭晓）。
        </div>
      )}

      {assay.candidates.length === 0 ? (
        <div style={{ fontSize: 11.5, color: '#A69C8E' }}>
          当前背包与箱子中暂无待化验的未知药剂。可在炼金台/魔法台调配未知秘药或野外搜集后前来无损化验。
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          {assay.candidates.map((c) => {
            const icon = manifest.resolveItemIcon(c.iconKey);
            return (
              <div
                key={c.publicId}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  padding: '5px 8px',
                  borderRadius: 6,
                  background: '#1A1714',
                  border: '1px solid #3730A3',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                  {icon && (
                    <img
                      src={icon}
                      alt={c.disguiseName}
                      style={{ width: 24, height: 24, objectFit: 'contain', flexShrink: 0 }}
                    />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#E0E7FF' }}>
                      {c.disguiseName} <span style={{ color: '#93C5FD', fontSize: 11 }}>×{c.count}</span>
                    </div>
                    <div style={{ fontSize: 10.5, color: '#A69C8E', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {c.desc}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  data-assay-btn={c.publicId}
                  className={`kr2d-btn ${c.canAssay ? 'primary' : ''}`}
                  style={{ padding: '3px 10px', fontSize: 11, flexShrink: 0 }}
                  disabled={!c.canAssay}
                  title={c.disabledReason}
                  onClick={() =>
                    onDispatch({ type: 'IDENTIFY_ITEM', itemId: c.publicId }, `化验 ${c.disguiseName}`)
                  }
                >
                  {c.canAssay ? '化验揭晓' : (c.disabledReason ?? '条件不足')}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function resolveSelectedCatalyst(
  vm: GameViewModel,
  recipe: StudioRecipeView | null,
  selectedCatalystId: string
): RemixCatalystOptionView | null {
  if (vm.worldMode !== 'remix' || !vm.remix || !recipe?.canForgeAffix || !selectedCatalystId) {
    return null;
  }
  return vm.remix.forging.catalysts.find((c) => c.catalystItemId === selectedCatalystId) ?? null;
}

export function checkCatalystStockSufficient(
  recipe: StudioRecipeView,
  catalyst: RemixCatalystOptionView | null,
  batchCount: number
): { readonly ok: boolean; readonly totalNeed: number } {
  if (!catalyst) return { ok: true, totalNeed: 0 };
  const baseNeed = recipe.requirements.find((q) => q.itemId === catalyst.catalystItemId)?.need ?? 0;
  const totalNeed = (baseNeed + 1) * Math.max(1, batchCount);
  return {
    ok: catalyst.haveCount >= totalNeed,
    totalNeed,
  };
}

export function RemixCatalystForgingBar({
  vm,
  recipe,
  batchCount,
  selectedCatalystId,
  onSelectCatalyst,
}: {
  readonly vm: GameViewModel;
  readonly recipe: StudioRecipeView;
  readonly batchCount: number;
  readonly selectedCatalystId: string;
  readonly onSelectCatalyst: (id: string) => void;
}): React.ReactElement | null {
  if (vm.worldMode !== 'remix' || !vm.remix || !recipe.canForgeAffix) return null;
  const rx = vm.remix;
  const ownedCatalysts = rx.forging.catalysts.filter((c) => c.haveCount > 0);
  const selectedCat = resolveSelectedCatalyst(vm, recipe, selectedCatalystId);
  const stockCheck = checkCatalystStockSufficient(recipe, selectedCat, batchCount);

  return (
    <div
      data-remix-catalyst-bar={recipe.id}
      style={{
        padding: '7px 9px',
        borderRadius: 7,
        background: 'rgba(88, 28, 135, 0.16)',
        border: '1px solid #6B21A8',
        display: 'flex',
        flexDirection: 'column',
        gap: 5,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11.5, fontWeight: 700, color: '#E9D5FF' }}>
          🔮 掺入锻造触媒（可选 · 赋予装备正负配平词缀）
        </span>
        <select
          aria-label="选择锻造触媒"
          value={selectedCat ? selectedCat.catalystItemId : ''}
          onChange={(e) => onSelectCatalyst(e.target.value)}
          style={{
            background: '#141210',
            color: '#F2EDE4',
            border: '1px solid #7E22CE',
            borderRadius: 6,
            padding: '3px 7px',
            fontSize: 11.5,
          }}
        >
          <option value="">不掺入触媒（标准无词缀打造）</option>
          {rx.forging.catalysts.map((c) => (
            <option key={c.catalystItemId} value={c.catalystItemId}>
              {c.badge} {c.affixName} — 触媒：{c.catalystName}（持有 {c.haveCount}）
            </option>
          ))}
        </select>
      </div>

      {ownedCatalysts.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
          <span style={{ fontSize: 10.5, color: '#C4B5FD' }}>可用库存触媒：</span>
          {ownedCatalysts.map((c) => {
            const active = selectedCat?.catalystItemId === c.catalystItemId;
            return (
              <button
                key={`chip-${c.catalystItemId}`}
                type="button"
                onClick={() => onSelectCatalyst(active ? '' : c.catalystItemId)}
                style={{
                  fontSize: 10.5,
                  padding: '1px 7px',
                  borderRadius: 999,
                  cursor: 'pointer',
                  fontWeight: 600,
                  background: active ? '#7E22CE' : '#1E1A16',
                  border: active ? '1px solid #D8B4FE' : '1px solid #4C1D95',
                  color: active ? '#FAF5FF' : '#E9D5FF',
                }}
              >
                {c.badge} · {c.catalystName} ×{c.haveCount}
              </button>
            );
          })}
        </div>
      )}

      {selectedCat && (
        <div style={{ fontSize: 11, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <span style={{ color: '#4ADE80' }}>✦ 词缀增益：{selectedCat.positiveDesc}</span>
            <span style={{ color: '#FCA5A5' }}>✦ 词缀代价：{selectedCat.negativeDesc}</span>
          </div>
          <div style={{ color: stockCheck.ok ? '#C4B5FD' : '#F87171', fontWeight: 600 }}>
            额外消耗触媒：{selectedCat.catalystName} 需{stockCheck.totalNeed}/有{selectedCat.haveCount}
          </div>
        </div>
      )}

      {rx.forging.ownedUnidentifiedPotionCount > 0 && (
        <div style={{ fontSize: 10.5, color: '#A69C8E' }}>
          提示：当前持有 {rx.forging.ownedUnidentifiedPotionCount} 种未鉴定秘药，试饮或前往科研台无损化验揭晓后亦可作为高阶锻造触媒。
        </div>
      )}
    </div>
  );
}

export function RemixEcologyBanner({
  ecology,
  compact = false,
}: {
  readonly ecology: EcologyBadgeView | null | undefined;
  readonly compact?: boolean;
}): React.ReactElement | null {
  if (!ecology) return null;
  return (
    <div
      data-remix-ecology={ecology.id}
      title={`区域魔物生态：${ecology.name}\n抗性：${ecology.resistDesc}\n弱点：${ecology.weaknessDesc}`}
      style={{
        padding: compact ? '4px 8px' : '6px 10px',
        borderRadius: 7,
        background: 'rgba(124, 45, 18, 0.22)',
        border: '1px solid rgba(251, 146, 60, 0.45)',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 8,
        fontSize: compact ? 11 : 11.5,
      }}
    >
      <strong style={{ color: '#FDBA74' }}>
        {ecology.icon} 区域生态：【{ecology.name}】
      </strong>
      <span style={{ color: '#FCA5A5' }}>抗性：{ecology.resistDesc}</span>
      <span style={{ color: '#86EFAC' }}>弱点：{ecology.weaknessDesc}</span>
    </div>
  );
}
