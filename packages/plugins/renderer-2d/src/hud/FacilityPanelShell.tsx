import React from 'react';

export interface FacilityPanelShellProps {
  readonly title: React.ReactNode;
  readonly backLabel?: string;
  readonly onBack: () => void;
  readonly footer?: React.ReactNode;
  readonly borderColor?: string;
  readonly zIndex?: number;
  readonly inset?: number;
  readonly children: React.ReactNode;
}

export const FacilityPanelShell: React.FC<FacilityPanelShellProps> = ({
  title,
  backLabel = '← 返回营地',
  onBack,
  footer,
  borderColor = '#574636',
  zIndex = 8,
  inset = 8,
  children,
}) => {
  return (
    <div
      data-facility-panel-shell="true"
      style={{
        position: 'absolute',
        inset,
        zIndex,
        background: 'rgba(20, 18, 15, 0.96)',
        border: `1px solid ${borderColor}`,
        borderRadius: 10,
        padding: 14,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        color: '#F2EDE4',
        backdropFilter: 'blur(4px)',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          marginBottom: 10,
          paddingBottom: 8,
          borderBottom: '1px solid #36312B',
          flexShrink: 0,
        }}
      >
        <div style={{ minWidth: 0 }}>{title}</div>
        <button
          type="button"
          className="kr2d-btn"
          style={{ padding: '4px 10px', fontSize: 11.5, flexShrink: 0 }}
          onClick={onBack}
        >
          {backLabel}
        </button>
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          paddingRight: 2,
        }}
      >
        {children}
      </div>

      {footer && (
        <div style={{ flexShrink: 0, marginTop: 10 }}>
          {footer}
        </div>
      )}
    </div>
  );
};
