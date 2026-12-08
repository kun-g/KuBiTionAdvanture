import React, { useEffect } from 'react';

export interface PendingDropItem {
  readonly itemId: string;
  readonly name: string;
  readonly dropCount: number;
  readonly countArg: number | 'all';
  readonly equipped: boolean;
  readonly isGear: boolean;
}

export interface DropConfirmCopy {
  readonly title: string;
  readonly summary: string;
  readonly permanentNotice: string;
  readonly gearWarning: string | null;
}

export function buildDropConfirmCopy(item: PendingDropItem): DropConfirmCopy {
  const gearWarning = item.equipped
    ? '该物品当前处于【已装备】状态，丢弃后将直接失去其属性与加成！'
    : item.isGear
      ? '该物品属于武器 / 装备类重要物资，请再次确认是否永久丢弃。'
      : null;

  return {
    title: '确认丢弃物品',
    summary: `确定要永久丢弃 ${item.name} ×${item.dropCount} 吗？`,
    permanentNotice: '丢弃后无法找回。',
    gearWarning,
  };
}

export interface DropConfirmModalProps {
  readonly item: PendingDropItem | null;
  readonly onCancel: () => void;
  readonly onConfirm: (item: PendingDropItem) => void;
}

export function DropConfirmModal({ item, onCancel, onConfirm }: DropConfirmModalProps): React.ReactElement | null {
  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onCancel]);

  if (!item) return null;
  const copy = buildDropConfirmCopy(item);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={copy.title}
      onClick={onCancel}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(10, 9, 8, 0.72)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 95,
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 380,
          background: '#1C1916',
          color: '#F2EDE4',
          border: '1px solid #574636',
          borderRadius: 12,
          padding: 18,
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.65)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #36312B', paddingBottom: 8 }}>
          <strong style={{ fontSize: 14.5, color: '#FCA5A5' }}>⚠️ {copy.title}</strong>
          <button
            type="button"
            aria-label="关闭弹窗"
            onClick={onCancel}
            style={{ background: 'transparent', border: 'none', color: '#A69C8E', fontSize: 15, cursor: 'pointer' }}
          >
            ✕
          </button>
        </div>

        <div style={{ fontSize: 13, lineHeight: 1.55, color: '#E7E0D4' }}>
          确定要永久丢弃{' '}
          <strong style={{ color: '#FDE68A' }}>
            {item.name} ×{item.dropCount}
          </strong>{' '}
          吗？
          <div style={{ fontSize: 12, color: '#A69C8E', marginTop: 4 }}>{copy.permanentNotice}</div>
        </div>

        {copy.gearWarning && (
          <div
            style={{
              fontSize: 12,
              lineHeight: 1.45,
              color: '#FECACA',
              background: 'rgba(127, 29, 29, 0.35)',
              border: '1px solid rgba(239, 68, 68, 0.5)',
              borderRadius: 8,
              padding: '8px 10px',
              fontWeight: 600,
            }}
          >
            ⚠️ {copy.gearWarning}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <button
            type="button"
            className="kr2d-btn"
            onClick={onCancel}
            style={{ padding: '6px 14px', fontSize: 12.5 }}
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => onConfirm(item)}
            style={{
              padding: '6px 14px',
              fontSize: 12.5,
              fontWeight: 700,
              background: '#DC2626',
              color: '#FFFFFF',
              border: '1px solid #EF4444',
              borderRadius: 6,
              cursor: 'pointer',
            }}
          >
            确认丢弃
          </button>
        </div>
      </div>
    </div>
  );
}
