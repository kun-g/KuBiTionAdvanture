import type { DomainEvent, GamePluginPort, GameViewModel, PluginContext } from '@kubition/application';

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function createTextRendererPlugin(): GamePluginPort {
  let root: HTMLElement | null = null;
  let unsubscribe: (() => void) | null = null;
  const recentLogs: string[] = [];

  function render(ctx: PluginContext, vm: GameViewModel): void {
    if (!root) return;
    const v = vm.player.vitals;
    const actionsHtml = vm.availableActions
      .map(
        (a, idx) =>
          `<button data-act-idx="${idx}" ${a.enabled ? '' : 'disabled'} style="margin:4px;padding:6px 10px;background:#26231F;color:#F2EDE4;border:1px solid #443E36;border-radius:6px;cursor:pointer;">${escapeHtml(a.label)}${a.disabledReason ? ` (${escapeHtml(a.disabledReason)})` : ''}</button>`
      )
      .join('');

    const bagHtml = vm.bag.items
      .map(
        (item) =>
          `<span style="display:inline-block;margin:3px;padding:4px 8px;background:#1E1C19;border:1px solid #36312B;border-radius:4px;">${escapeHtml(item.name)} ×${item.count}${
            item.canUse ? ` <button data-use-item="${escapeHtml(item.itemId)}" style="margin-left:4px;padding:1px 6px;background:#D95D24;color:#fff;border:none;border-radius:4px;cursor:pointer;">用</button>` : ''
          }</span>`
      )
      .join('');

    const campHtml = vm.camp
      .filter((b) => b.buildingId !== 'build')
      .slice(0, 8)
      .map(
        (b) =>
          `<button data-build-id="${escapeHtml(b.buildingId)}" ${b.canBuild ? '' : 'disabled'} style="margin:3px;padding:5px 9px;background:#201E1B;color:#F2EDE4;border:1px solid #36312B;border-radius:5px;cursor:pointer;">${escapeHtml(b.name)} Lv.${b.level}</button>`
      )
      .join('');

    root.innerHTML = `
      <div style="font-family:ui-monospace,Menlo,monospace;background:#141311;color:#F2EDE4;padding:16px;border-radius:10px;border:1px solid #36312B;">
        <div style="display:flex;justify-content:space-between;border-bottom:1px dashed #36312B;padding-bottom:8px;margin-bottom:10px;">
          <strong>[renderer-text] 第 ${vm.clock.day} 天 ${String(vm.clock.hour).padStart(2, '0')}:00 · ${vm.clock.season} · ${vm.clock.envTemp}°C</strong>
          <span>周目 #${vm.generation} · 场景: ${escapeHtml(vm.scene.placeName)}</span>
        </div>
        <div style="margin-bottom:10px;color:#A69C8E;">
          HP:${v.hp} | 饱食:${v.full} | 水分:${v.moist} | 体力:${v.ps} | 理智:${v.san}
          ${vm.dead ? ` <strong style="color:#EF4444;">[已死亡: ${escapeHtml(vm.deathCause ?? '')}]</strong>` : ''}
        </div>
        ${vm.battle ? `<div style="padding:8px;margin-bottom:10px;background:#2A1918;border:1px solid #EF4444;border-radius:6px;">战斗中: ${escapeHtml(vm.battle.monsterName ?? '')} HP ${vm.battle.monsterHp}/${vm.battle.monsterMaxHp}</div>` : ''}
        <div style="margin-bottom:10px;"><div style="font-size:12px;color:#A69C8E;margin-bottom:4px;">可执行指令</div>${actionsHtml}</div>
        <div style="margin-bottom:10px;"><div style="font-size:12px;color:#A69C8E;margin-bottom:4px;">营地建造</div>${campHtml}</div>
        <div style="margin-bottom:10px;"><div style="font-size:12px;color:#A69C8E;margin-bottom:4px;">背包 (${vm.bag.used}/${vm.bag.capacity})</div>${bagHtml}</div>
        <div style="font-size:12px;color:#2DD4BF;border-top:1px dashed #36312B;padding-top:8px;">
          ${recentLogs.slice(0, 6).map((l) => `<div>&gt; ${escapeHtml(l)}</div>`).join('') || '<div>&gt; 等待指令...</div>'}
        </div>
      </div>
    `;

    root.querySelectorAll<HTMLButtonElement>('[data-act-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.actIdx);
        const action = vm.availableActions[idx];
        if (action) ctx.dispatch(action.command);
      });
    });
    root.querySelectorAll<HTMLButtonElement>('[data-use-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const itemId = btn.dataset.useItem;
        if (itemId) ctx.dispatch({ type: 'USE_ITEM', itemId });
      });
    });
    root.querySelectorAll<HTMLButtonElement>('[data-build-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const buildingId = btn.dataset.buildId;
        if (buildingId) ctx.dispatch({ type: 'BUILD_OR_UPGRADE', buildingId });
      });
    });
  }

  return {
    id: 'renderer-text',
    kind: 'renderer',
    mount(ctx: PluginContext, container?: HTMLElement): void {
      root = container ?? null;
      unsubscribe = ctx.subscribe((vm: GameViewModel, events: readonly DomainEvent[]) => {
        for (const ev of events) recentLogs.unshift(JSON.stringify(ev));
        if (recentLogs.length > 30) recentLogs.length = 30;
        render(ctx, vm);
      });
      render(ctx, ctx.getViewModel());
    },
    unmount(): void {
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
      if (root) {
        root.innerHTML = '';
        root = null;
      }
    },
  };
}
