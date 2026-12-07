import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M33: Native 21:9 Wide Camp Backdrop, Solid Cooker v3 & Glow Layering, Always-Show Lv.0 & Water Full-Gain Fix', () => {
  it('1. Manifest resolves native 21:9 camp_backdrop_wide.jpg and solid building_cooker_tripod_v3.png on disk, with glow/embers layered beneath buildings', () => {
    const manifest = createClassicArtManifest();
    expect(manifest.scenes.campBackdrop).toBe('/assets/camp_backdrop_wide_clean.jpg');

    const cooker = manifest.resolveBuilding('cooker', 0);
    expect(cooker.spriteUrl).toBe('/assets/building_cooker_lv0_solid.png');
    expect(cooker.x).toBe(708);
    expect(cooker.y).toBe(356);

    const bgPath = path.join(process.cwd(), 'apps', 'web', 'public', 'assets', 'camp_backdrop_wide.jpg');
    const cookerPath = path.join(process.cwd(), 'apps', 'web', 'public', 'assets', 'building_cooker_tripod_v3.png');
    expect(fs.existsSync(bgPath)).toBe(true);
    expect(fs.existsSync(cookerPath)).toBe(true);

    const stageSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'canvas', 'pixi-stage.ts'),
      'utf8'
    );
    const glowIdx = stageSrc.indexOf("glow.label = 'campfire_glow'");
    const emberIdx = stageSrc.indexOf('rootLayer.addChild(emberLayer)');
    const bldLoopIdx = stageSrc.indexOf('visibleBuildings.forEach');
    expect(glowIdx).toBeGreaterThan(0);
    expect(emberIdx).toBeGreaterThan(glowIdx);
    expect(bldLoopIdx).toBeGreaterThan(emberIdx);
  });

  it('2. All 5 upgradable buildings ALWAYS display Lv.0..N (including bed tier + Lv.0), while 7 non-upgradable buildings omit Lv.', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261233 });
    const base = engine.getState();

    const allOwned: Record<string, { owned: boolean; level: number }> = { ...base.buildings };
    for (const id of catalog.listBuildingIds()) {
      allOwned[id] = { owned: true, level: 1 };
    }
    engine.loadState({ ...base, buildings: allOwned });

    const vm0 = engine.getViewModel();
    const byId0 = Object.fromEntries(vm0.camp.map((b) => [b.buildingId, b]));

    // 5 upgradable buildings at upgradeLevel 0 MUST display Lv.0
    expect(byId0.sleepPlace!.displayLabel).toBe('地板 Lv.0');
    expect(byId0.bigBox!.displayLabel).toBe('大箱子 Lv.0');
    expect(byId0.cooker!.displayLabel).toBe('炊具 Lv.0');
    expect(byId0.well!.displayLabel).toBe('井 Lv.0');
    expect(byId0.toilet!.displayLabel).toBe('卫生间 Lv.0');

    // 7 non-upgradable buildings MUST remain pure Chinese names without Lv.
    for (const id of ['makeTable', 'scienceTable', 'alchemyTable', 'magicTable', 'trap', 'farm', 'alco']) {
      expect(byId0[id]!.displayLabel).toBe(byId0[id]!.name);
      expect(byId0[id]!.displayLabel).not.toContain('Lv.');
    }

    // Upgrading increments labels live
    const cur = engine.getState();
    engine.loadState({
      ...cur,
      buildingUpgrades: {
        ...(cur.buildingUpgrades ?? {}),
        sleepPlaceUpdate: ['bed_1', 'bed_2'],
        bigBoxUpdate: ['bigBoxSize_1'],
      },
    });
    const byId1 = Object.fromEntries(engine.getViewModel().camp.map((b) => [b.buildingId, b]));
    expect(byId1.sleepPlace!.displayLabel).toBe('凉席 Lv.2');
    expect(byId1.bigBox!.displayLabel).toBe('大箱子 Lv.1');
  });

  it('3. Drinking water restores moist by +10 ONLY and leaves full strictly unchanged (delta full === 0)', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261234 });
    const base = engine.getState();

    engine.loadState({
      ...base,
      player: {
        ...base.player,
        vitals: { ...base.player.vitals, full: 40, moist: 50, hp: 80, ps: 80, san: 80 },
      },
      containers: {
        ...base.containers,
        bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, water: 3 } },
      },
    });

    const before = engine.getState().player.vitals;
    const res = engine.dispatch({ type: 'USE_ITEM', itemId: 'water' });
    expect(res.ok).toBe(true);

    const after = engine.getState().player.vitals;
    expect(after.moist - before.moist).toBe(10);
    expect(after.full - before.full).toBe(0);
    expect(after.hp - before.hp).toBe(0);
    expect(after.ps - before.ps).toBe(0);
    expect(after.san - before.san).toBe(0);
  });
});
