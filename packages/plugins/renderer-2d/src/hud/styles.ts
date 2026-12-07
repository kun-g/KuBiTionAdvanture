const STYLE_ID = 'kubition-renderer-2d-styles';

export function ensureRenderer2DStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .kr2d-shell {
      display: grid;
      grid-template-columns: minmax(0, 1.65fr) minmax(300px, 0.95fr);
      min-height: 620px;
      background: #151412;
      color: #F2EDE4;
      border: 1px solid #36312B;
      border-radius: 12px;
      overflow: hidden;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
    }
    .kr2d-main { display: flex; flex-direction: column; border-right: 1px solid #36312B; background: #171513; }
    .kr2d-vitals { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 16px; background: #1E1C19; border-bottom: 1px solid #36312B; flex-wrap: wrap; }
    .kr2d-clock { font-family: ui-monospace, Menlo, monospace; font-size: 13px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
    .kr2d-pill { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #272420; border: 1px solid #36312B; color: #A69C8E; font-family: inherit; }
    .kr2d-bars { display: flex; gap: 10px; flex-wrap: wrap; }
    .kr2d-vital { min-width: 64px; font-size: 11px; color: #A69C8E; }
    .kr2d-vital-row { display: flex; justify-content: space-between; }
    .kr2d-vital-row strong { color: #F2EDE4; font-family: ui-monospace, Menlo, monospace; }
    .kr2d-track { height: 5px; background: #2C2824; border-radius: 99px; overflow: hidden; margin-top: 3px; }
    .kr2d-fill { height: 100%; border-radius: 99px; transition: width 0.2s ease; }
    .kr2d-tabs { display: flex; gap: 4px; padding: 0 14px; background: #1E1C19; border-bottom: 1px solid #36312B; }
    .kr2d-tab { background: transparent; border: none; border-bottom: 2px solid transparent; color: #A69C8E; font-size: 13px; font-weight: 600; padding: 10px 12px; cursor: pointer; }
    .kr2d-tab.active { color: #D95D24; border-bottom-color: #D95D24; }
    .kr2d-stage-wrap { position: relative; flex: 1; display: flex; align-items: center; justify-content: center; padding: 16px; }
    .kr2d-canvas-frame { width: 100%; max-width: 760px; aspect-ratio: 16 / 10; border-radius: 10px; border: 1px solid #36312B; overflow: hidden; background: #11100E; position: relative; }
    .kr2d-anim { position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); background: rgba(16,15,13,0.92); border: 1px solid #D95D24; border-radius: 999px; padding: 6px 14px; display: flex; align-items: center; gap: 10px; font-size: 12px; }
    .kr2d-side { display: flex; flex-direction: column; background: #1E1C19; }
    .kr2d-side-body { flex: 1; overflow-y: auto; padding: 14px 16px; }
    .kr2d-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 0; border-bottom: 1px solid #36312B; }
    .kr2d-row:last-child { border-bottom: none; }
    .kr2d-btn { background: #272420; border: 1px solid #36312B; color: #F2EDE4; font-size: 12px; font-weight: 600; padding: 6px 12px; border-radius: 7px; cursor: pointer; }
    .kr2d-btn.primary { background: #D95D24; border-color: #D95D24; color: #fff; }
    .kr2d-btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .kr2d-mobile-nav { display: none; }
    @media (max-width: 500px) {
      .kr2d-shell { grid-template-columns: 1fr; border-radius: 0; border: none; padding-bottom: 62px; }
      .kr2d-main { border-right: none; }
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
