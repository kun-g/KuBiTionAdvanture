const STYLE_ID = 'kubition-renderer-2d-styles';

export function ensureRenderer2DStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .kr2d-shell {
      display: grid;
      grid-template-columns: minmax(0, 1.65fr) minmax(320px, 0.95fr);
      align-items: stretch;
      height: min(720px, calc(100vh - 110px));
      min-height: 580px;
      background: #151412;
      color: #F2EDE4;
      border: 1px solid #36312B;
      border-radius: 12px;
      overflow: hidden;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
    }
    .kr2d-main {
      display: flex;
      flex-direction: column;
      border-right: 1px solid #36312B;
      background: #171513;
      min-height: 0;
      position: sticky;
      top: 0;
    }
    .kr2d-vitals { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 16px; background: #1E1C19; border-bottom: 1px solid #36312B; flex-wrap: wrap; flex-shrink: 0; }
    .kr2d-clock { font-family: ui-monospace, Menlo, monospace; font-size: 13px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
    .kr2d-pill { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #272420; border: 1px solid #36312B; color: #D6CFC2; font-family: inherit; }
    .kr2d-bars { display: flex; gap: 10px; flex-wrap: wrap; }
    .kr2d-vital { min-width: 64px; font-size: 11px; color: #A69C8E; }
    .kr2d-vital-row { display: flex; justify-content: space-between; }
    .kr2d-vital-row strong { color: #F2EDE4; font-family: ui-monospace, Menlo, monospace; }
    .kr2d-track { height: 5px; background: #2C2824; border-radius: 99px; overflow: hidden; margin-top: 3px; }
    .kr2d-fill { height: 100%; border-radius: 99px; transition: width 0.2s ease; }
    .kr2d-tabs { display: flex; gap: 4px; padding: 0 14px; background: #1E1C19; border-bottom: 1px solid #36312B; flex-shrink: 0; }
    .kr2d-tab { background: transparent; border: none; border-bottom: 2px solid transparent; color: #A69C8E; font-size: 13px; font-weight: 600; padding: 10px 12px; cursor: pointer; white-space: nowrap; }
    .kr2d-tab.active { color: #D95D24; border-bottom-color: #D95D24; }
    .kr2d-tab:disabled { opacity: 0.38; cursor: not-allowed; }
    .kr2d-stage-wrap { position: relative; flex: 1; min-height: 0; display: flex; align-items: flex-start; justify-content: center; padding: 14px 16px; overflow: hidden; }
    .kr2d-canvas-frame { width: 100%; max-width: 760px; max-height: 100%; aspect-ratio: 16 / 10; border-radius: 10px; border: 1px solid #36312B; overflow: hidden; background: #11100E; position: relative; }
    .kr2d-canvas-frame.subview-open { height: 100%; aspect-ratio: auto; max-width: none; }
    .kr2d-anim { position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); background: rgba(16,15,13,0.92); border: 1px solid #D95D24; border-radius: 999px; padding: 6px 14px; display: flex; align-items: center; gap: 10px; font-size: 12px; }
    .kr2d-side { display: flex; flex-direction: column; background: #1E1C19; min-height: 0; max-height: 100%; overflow: hidden; }
    .kr2d-side-body { flex: 1; min-height: 0; overflow-y: auto; padding: 12px 16px; }
    .kr2d-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 0; border-bottom: 1px solid #36312B; }
    .kr2d-row:last-child { border-bottom: none; }
    .kr2d-btn { background: #272420; border: 1px solid #36312B; color: #F2EDE4; font-size: 12px; font-weight: 600; padding: 6px 12px; border-radius: 7px; cursor: pointer; flex-shrink: 0; }
    .kr2d-btn.primary { background: #D95D24; border-color: #D95D24; color: #fff; }
    .kr2d-btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .kr2d-badge-new { display: inline-block; margin-left: 6px; padding: 1px 6px; border-radius: 999px; background: #15803D; color: #DCFCE7; font-size: 10px; font-weight: 700; vertical-align: middle; }
    .kr2d-toggle-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; font-size: 11.5px; color: #A69C8E; }
    .kr2d-toggle-label { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; user-select: none; color: #D6CFC2; }
    .kr2d-bag-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-bottom: 10px; }
    .kr2d-bag-cell {
      position: relative;
      aspect-ratio: 1 / 1;
      border-radius: 8px;
      background: #171513;
      border: 1px solid #36312B;
      padding: 4px;
      cursor: pointer;
      text-align: center;
      color: #F2EDE4;
      overflow: hidden;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .kr2d-bag-cell.empty { cursor: default; opacity: 0.42; }
    .kr2d-bag-cell.selected { border-color: #D95D24; background: #26201B; box-shadow: inset 0 0 0 1px rgba(217, 93, 36, 0.4); }
    .kr2d-bag-icon-wrap { position: absolute; inset: 4px 4px 12px 4px; display: flex; align-items: center; justify-content: center; }
    .kr2d-bag-icon { width: 80%; height: 80%; max-width: none; object-fit: contain; display: block; }
    .kr2d-bag-name {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 3px;
      padding: 6px 3px 1px;
      background: linear-gradient(to top, rgba(12, 10, 8, 0.92), rgba(12, 10, 8, 0));
      font-size: 10px;
      font-weight: 600;
      line-height: 1.15;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      pointer-events: none;
      z-index: 2;
    }
    .kr2d-bag-dur-track { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: rgba(44, 40, 36, 0.9); overflow: hidden; z-index: 3; }
    .kr2d-bag-dur-fill { height: 100%; background: #38BDF8; }
    .kr2d-bag-count {
      position: absolute;
      top: 3px;
      right: 3px;
      min-width: 16px;
      height: 14px;
      padding: 0 3.5px;
      border-radius: 4px;
      background: rgba(14, 12, 10, 0.9);
      border: 1px solid #4A433B;
      color: #FDE68A;
      font-size: 9.5px;
      font-weight: 700;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-family: ui-monospace, Menlo, monospace;
      pointer-events: none;
      z-index: 3;
    }
    .kr2d-bag-equipped { position: absolute; top: 4px; left: 4px; width: 7px; height: 7px; border-radius: 999px; background: #2DD4BF; box-shadow: 0 0 4px rgba(45, 212, 191, 0.75); z-index: 3; }
    .kr2d-detail-card { background: #171513; border: 1px solid #36312B; border-radius: 8px; padding: 10px 12px; }
    .kr2d-empty { padding: 20px 12px; text-align: center; font-size: 12.5px; color: #A69C8E; border: 1px dashed #36312B; border-radius: 8px; line-height: 1.6; }
    .kr2d-mobile-nav { display: none; }
    @media (max-width: 680px) {
      .kr2d-shell { grid-template-columns: 1fr; height: auto; min-height: 100vh; border-radius: 0; border: none; padding-bottom: 62px; }
      .kr2d-main { position: static; border-right: none; }
      .kr2d-side { max-height: none; }
      .kr2d-tabs.desktop-only, .kr2d-side .kr2d-tabs { display: none; }
      .kr2d-mobile-nav {
        display: grid; grid-template-columns: repeat(4, 1fr);
        position: fixed; left: 0; right: 0; bottom: 0; height: 58px;
        background: #141311; border-top: 1px solid #36312B; z-index: 40;
      }
      .kr2d-mbtn { background: transparent; border: none; color: #A69C8E; font-size: 11.5px; font-weight: 600; cursor: pointer; }
      .kr2d-mbtn.active { color: #D95D24; }
    }
  `;
  document.head.appendChild(style);
}
