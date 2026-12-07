import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '../../packages/content-classic/src/index.js';
import { createGameEngine, t, translateErrorCode } from '../../packages/application/src/index.js';
import { createInitialWorldState } from '../../packages/domain/src/index.js';
import { formatEventLog } from '../../packages/plugins/renderer-2d/src/index.js';

describe('M22: Strongly-Typed i18n Dictionary, Wilderness Resource Guards & Scavenge/Hunt Action Cards', () => {
  it('Scenario M22-1: i18n aligns all 6 core vitals with v0.32 and translates every engine error code without raw uppercase leakage', () => {
    expect(t('vital.hp')).toBe('生命');
    expect(t('vital.full')).toBe('满腹');
    expect(t('vital.moist')).toBe('水分');
    expect(t('vital.ps')).toBe('体力');
    expect(t('vital.san')).toBe('精神');
    expect(t('vital.temp')).toBe('体温');

    // en-US extensibility verified
    expect(t('vital.full', undefined, 'en-US')).toBe('Fullness');
    expect(t('vital.san', undefined, 'en-US')).toBe('Spirit');

    const errorCodes = [
      'MISSING_TOOL',
      'OUT_OF_AMMO',
      'INSUFFICIENT_ITEMS',
      'INSUFFICIENT_PS',
      'INSUFFICIENT_STAMINA',
      'INSUFFICIENT_SANITY',
      'BAG_FULL',
      'MUST_BE_AT_HOME',
      'RESOURCE_EVENT_LOCKED',
      'WINTER_REQUIRES_HEATED_BED',
      'UNKNOWN_FUTURE_ERROR_CODE',
    ];
    for (const code of errorCodes) {
      const msg = translateErrorCode(code);
      expect(msg.length).toBeGreaterThan(0);
      expect(msg).not.toMatch(/[A-Z_]{3,}/);
    }

    const log = formatEventLog({ type: 'ACTION_REJECTED', commandType: 'COLLECT_RESOURCE', reasonCode: 'MISSING_TOOL' });
    expect(log).not.toBeNull();
    expect(log!.text).toContain('工具');
    expect(log!.text).not.toContain('MISSING_TOOL');
  });

  it('Scenario M22-2: Wilderness resource nodes disable canExecute and flag missing tools or stamina in red', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20271101, catalog);

    // 1. In forest without axe -> tree canExecute=false, axe requirement satisfied=false
    const forestNoAxe = {
      ...base,
      scene: { current: 'place' as const, placeId: 'forest', activeEventId: null },
      containers: { ...base.containers, bag: { capacity: 12, items: {} } },
    };
    const engForest = createGameEngine({ catalog, initialState: forestNoAxe });
    const treeLocked = engForest.getViewModel().placeResources.find((r) => r.resourceId === 'tree')!;
    expect(treeLocked.canExecute).toBe(false);
    expect(treeLocked.canCollect).toBe(false);
    expect(treeLocked.toolRequirements.some((req) => req.label.includes('斧头') && !req.satisfied)).toBe(true);
    expect(treeLocked.disabledReason).toContain('斧头');

    // 2. In mine without pickaxe -> ironMine canExecute=false, pickaxe requirement satisfied=false
    const mineNoPick = {
      ...base,
      scene: { current: 'place' as const, placeId: 'mine', activeEventId: null },
      containers: { ...base.containers, bag: { capacity: 12, items: {} } },
    };
    const engMine = createGameEngine({ catalog, initialState: mineNoPick });
    const ironMine = engMine.getViewModel().placeResources.find((r) => r.resourceId === 'ironMine')!;
    expect(ironMine.canExecute).toBe(false);
    expect(ironMine.toolRequirements.some((req) => req.label.includes('铁镐') && !req.satisfied)).toBe(true);

    // 3. With axe in bag -> tree canExecute=true; with low stamina -> canExecute=false
    const forestWithAxe = {
      ...forestNoAxe,
      containers: { ...forestNoAxe.containers, bag: { capacity: 12, items: { axe: 1 } } },
    };
    const engReady = createGameEngine({ catalog, initialState: forestWithAxe });
    expect(engReady.getViewModel().placeResources.find((r) => r.resourceId === 'tree')?.canExecute).toBe(true);

    const forestLowPs = {
      ...forestWithAxe,
      player: { ...forestWithAxe.player, vitals: { ...forestWithAxe.player.vitals, ps: 1 } },
    };
    const engLowPs = createGameEngine({ catalog, initialState: forestLowPs });
    const treeLowPs = engLowPs.getViewModel().placeResources.find((r) => r.resourceId === 'tree')!;
    expect(treeLowPs.canExecute).toBe(false);
    expect(treeLowPs.toolRequirements.some((req) => req.label.includes('体力') && !req.satisfied)).toBe(true);
  });

  it('Scenario M22-3: Scavenge and Hunt live inside the below action card grid with explicit yield, time, and stamina guards', () => {
    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    // Removed old header capsule buttons
    expect(uiSrc).not.toContain('拾荒 ({vm.placeExploration.scavengeSummary})');
    expect(uiSrc).not.toContain('狩猎 ({vm.placeExploration.huntSummary})');
    // Present inside the action card grid with explicit time & stamina display
    expect(uiSrc).toContain('产出：{vm.placeExploration.scavengeSummary}');
    expect(uiSrc).toContain('出没：{vm.placeExploration.huntSummary}');
    expect(uiSrc).toContain('disabled={!r.canExecute}');
    expect(uiSrc).toContain('disabled={!vm.placeExploration.canScavenge}');
    expect(uiSrc).toContain('disabled={!vm.placeExploration.canHunt}');
  });
});
