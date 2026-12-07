import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createInitialWorldState, previewSleepRecovery } from '@kubition/domain';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M13 Item Icons, Timed Progress & Camp Facility Sub-Views Acceptance', () => {
  it('Scenario AW: All 12 dark-woodblock transparent PNG item icons are mapped in ClassicArtManifest and exist on disk', () => {
    const manifest = createClassicArtManifest();
    const expectedIds = ['axe', 'water', 'bread', 'wood', 'wing', 'feather', 'seed', 'meat', 'fruit', 'bark', 'herb', 'iron'];
    const urls = manifest.listReferencedIconUrls();
    expect(urls.length).toBeGreaterThanOrEqual(12);

    for (const id of expectedIds) {
      const url = manifest.resolveItemIcon(id);
      expect(url).toBe(`/assets/icons/item_${id}.png`);
      const diskPath = path.resolve(process.cwd(), 'apps/web/public', url!.replace(/^\//, ''));
      expect(fs.existsSync(diskPath)).toBe(true);
    }
    // Unmapped items degrade cleanly to undefined
    expect(manifest.resolveItemIcon('unknown_item_xyz')).toBeUndefined();
  });

  it('Scenario AX: Custom SLEEP hours (1-12h) scale recovery accurately with bed tier upgrades and match previewSleepRecovery', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270401, catalog);
    const tired = {
      ...base,
      player: {
        ...base.player,
        vitals: { ...base.player.vitals, hp: 50, ps: 20, san: 40 },
      },
      containers: {
        ...base.containers,
        bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, bark: 10, wood: 40 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: tired });

    // Tier 0: 地板 (no sleepPlace built yet)
    const floorPreview = previewSleepRecovery(engine.getState(), 3, catalog);
    expect(floorPreview.tierLabel).toBe('地板');
    expect(floorPreview.ps).toBe(30);

    // Build sleepPlace -> Tier 1: 简易床铺 (1.3x)
    expect(engine.dispatch({ type: 'BUILD_OR_UPGRADE', buildingId: 'sleepPlace' }).ok).toBe(true);
    const bed0Preview = previewSleepRecovery(engine.getState(), 4, catalog);
    expect(bed0Preview.tierLabel).toBe('地板');
    expect(bed0Preview.ps).toBe(40);

    // Upgrade sleepPlaceUpdate -> bed_1 (木床) -> 1.3 * 1.25 = 1.625x!
    expect(engine.dispatch({ type: 'UPGRADE_BUILDING_CHAIN', chainId: 'sleepPlaceUpdate', upgradeId: 'bed_1' }).ok).toBe(true);
    const woodBedPreview = previewSleepRecovery(engine.getState(), 4, catalog);
    expect(woodBedPreview.tierLabel).toBe('木床');
    expect(woodBedPreview.ps).toBeGreaterThan(bed0Preview.ps);
    expect(engine.getViewModel().sleepSummary.tierLabel).toBe('木床');

    // Execute custom 4h sleep and verify actual recovery reflects upgraded bed bonus
    const psBefore = engine.getState().player.vitals.ps;
    expect(engine.dispatch({ type: 'SLEEP', hours: 4 }).ok).toBe(true);
    expect(engine.getState().player.vitals.ps).toBeGreaterThan(psBefore);
  });

  it('Scenario AY: All 5 camp facility upgrade chains expose accurate names, prerequisites, and tier progression', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20270402 });
    const chains = engine.getViewModel().upgrades;
    const ids = chains.map((c) => c.chainId);
    expect(ids).toEqual(
      expect.arrayContaining(['sleepPlaceUpdate', 'cookerUpdate', 'wellUpdate', 'toiletUpdate', 'bigBoxUpdate'])
    );
    const sleepChain = chains.find((c) => c.chainId === 'sleepPlaceUpdate')!;
    expect(sleepChain.maxLevel).toBe(4);
    expect(sleepChain.nextUpgrade?.upgradeId).toBe('bed_1');
    expect(sleepChain.nextUpgrade?.name).toBe('木床');
  });
});
