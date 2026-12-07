import type { DomainEvent, GamePluginPort, GameViewModel, PluginContext } from '@kubition/application';

const SEASON_ZH: Record<GameViewModel['clock']['season'], string> = {
  spring: '春',
  summer: '夏',
  autumn: '秋',
  winter: '冬',
};

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatEvent(ev: DomainEvent): string {
  if (ev.type === 'ROBBER_RAIDED') {
    const stolenCount = Object.values(ev.stolen).reduce((s, n) => s + n, 0);
    return `⚠️ 第 ${ev.day} 日强盗偷家！失窃 ${stolenCount} 件物资${ev.clueCount > 0 ? '，获得蛛丝马迹' : ''}`;
  }
  if (ev.type === 'ITEMS_TRANSFERRED') {
    return `转移 ${ev.itemId} ×${ev.count} (${ev.fromBox} -> ${ev.toBox})`;
  }
  if (ev.type === 'RESOURCES_REGENERATED') {
    return `野外资源再生：${ev.placesUpdated} 处地点`;
  }
  return JSON.stringify(ev);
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
          }${
            vm.bigBox.owned ? ` <button data-store-item="${escapeHtml(item.itemId)}" style="margin-left:4px;padding:1px 6px;background:#36312B;color:#F2EDE4;border:none;border-radius:4px;cursor:pointer;">存</button>` : ''
          }</span>`
      )
      .join('');

    const bigBoxHtml = vm.bigBox.owned
      ? vm.bigBox.items
          .map(
            (item) =>
              `<span style="display:inline-block;margin:3px;padding:4px 8px;background:#1E1C19;border:1px solid #36312B;border-radius:4px;">${escapeHtml(item.name)} ×${item.count} <button data-take-item="${escapeHtml(item.itemId)}" style="margin-left:4px;padding:1px 6px;background:#36312B;color:#F2EDE4;border:none;border-radius:4px;cursor:pointer;">取</button></span>`
          )
          .join('') || '<span style="color:#A69C8E;">(空)</span>'
      : '<span style="color:#A69C8E;">尚未建造大箱子</span>';

    const campHtml = vm.camp
      .filter((b) => b.unlocked || b.owned)
      .slice(0, 8)
      .map(
        (b) =>
          `<button data-build-id="${escapeHtml(b.buildingId)}" ${b.canBuild ? '' : 'disabled'} style="margin:3px;padding:5px 9px;background:#201E1B;color:#F2EDE4;border:1px solid #36312B;border-radius:5px;cursor:pointer;">${escapeHtml(b.owned ? b.displayLabel : b.name)}</button>`
      )
      .join('');

    root.innerHTML = `
      <div style="font-family:ui-monospace,Menlo,monospace;background:#141311;color:#F2EDE4;padding:16px;border-radius:10px;border:1px solid #36312B;">
        <div style="display:flex;justify-content:space-between;border-bottom:1px dashed #36312B;padding-bottom:8px;margin-bottom:10px;">
          <strong>[renderer-text] 第 ${vm.clock.day} 天 ${String(vm.clock.hour).padStart(2, '0')}:00 · ${SEASON_ZH[vm.clock.season]} · 体温:${escapeHtml(vm.clock.tempStatus.label)}(${vm.clock.bodyTemp}°C)</strong>
          <span>周目 #${vm.generation} · 场景: ${escapeHtml(vm.scene.placeName)}</span>
        </div>
        <div style="margin-bottom:10px;color:#A69C8E;">
          HP:${v.hp} | 饱食:${v.full} | 水分:${v.moist} | 体力:${v.ps} | 理智:${v.san}
          ${vm.dead ? ` <strong style="color:#EF4444;">[已死亡: ${escapeHtml(vm.deathCause ?? '')}]</strong>` : ''}
        </div>
        ${vm.battle ? `<div style="padding:8px;margin-bottom:10px;background:#2A1918;border:1px solid #EF4444;border-radius:6px;">战斗中: ${escapeHtml(vm.battle.monsterName ?? '')} HP ${vm.battle.monsterHp}/${vm.battle.monsterMaxHp}</div>` : ''}
        <div style="margin-bottom:10px;"><div style="font-size:12px;color:#A69C8E;margin-bottom:4px;">可执行指令</div>${actionsHtml}</div>
        <div style="margin-bottom:10px;"><div style="font-size:12px;color:#A69C8E;margin-bottom:4px;">营地建造</div>${campHtml}</div>
        <div style="margin-bottom:10px;">
          <div style="font-size:12px;color:#A69C8E;margin-bottom:4px;">
            背包 (${vm.bag.items.length}/${vm.bag.capacity} 格)
            ${vm.bigBox.owned ? `<button data-store-mats="1" style="margin-left:6px;padding:1px 6px;background:#26231F;color:#F2EDE4;border:1px solid #443E36;border-radius:4px;cursor:pointer;">一键存材料</button>` : ''}
            <button data-sort-bag="1" style="margin-left:4px;padding:1px 6px;background:#26231F;color:#F2EDE4;border:1px solid #443E36;border-radius:4px;cursor:pointer;">排序</button>
          </div>
          ${bagHtml}
        </div>
        <div style="margin-bottom:10px;">
          <div style="font-size:12px;color:#A69C8E;margin-bottom:4px;">大箱子 (${vm.bigBox.items.length}/${vm.bigBox.capacity} 格)</div>
          ${bigBoxHtml}
        </div>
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
    root.querySelectorAll<HTMLButtonElement>('[data-store-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const itemId = btn.dataset.storeItem;
        if (itemId) ctx.dispatch({ type: 'TRANSFER_ITEM', fromBox: 'bag', toBox: 'bigBox', itemId, count: 'all' });
      });
    });
    root.querySelectorAll<HTMLButtonElement>('[data-take-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const itemId = btn.dataset.takeItem;
        if (itemId) ctx.dispatch({ type: 'TRANSFER_ITEM', fromBox: 'bigBox', toBox: 'bag', itemId, count: 'all' });
      });
    });
    root.querySelector<HTMLButtonElement>('[data-store-mats]')?.addEventListener('click', () => {
      ctx.dispatch({ type: 'TRANSFER_MATERIALS_TO_BOX' });
    });
    root.querySelector<HTMLButtonElement>('[data-sort-bag]')?.addEventListener('click', () => {
      ctx.dispatch({ type: 'SORT_CONTAINER', boxId: 'bag' });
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
        for (const ev of events) recentLogs.unshift(formatEvent(ev));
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
