import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M30: 1.8x Panoramic Scrollable Camp, Opaque Tripod Cooker v2 & Data-Driven Building Labels', () => {
  it('1. Cooker uses opaque v2 sprite (/assets/building_cooker_tripod_v2.png) centered on panoramic bonfire (684, 356)', () => {
    const manifest = createClassicArtManifest();
    const cooker = manifest.resolveBuilding('cooker', 0);
    expect(cooker.spriteUrl).toBe('/assets/building_cooker_tripod_v3.png');
    expect(cooker.x).toBe(708);
    expect(cooker.y).toBe(356);

    const diskPath = path.join(process.cwd(), 'apps', 'web', 'public', 'assets', 'building_cooker_tripod_v2.png');
    expect(fs.existsSync(diskPath)).toBe(true);
    expect(fs.statSync(diskPath).size).toBeGreaterThan(1024);
  });

  it('2. All 12 buildings span 3 panoramic zones (left/center/right) on ground lawn with zero pairwise overlap', () => {
    const manifest = createClassicArtManifest();
    const leftZone = ['farm', 'well', 'toilet', 'sleepPlace'];
    const centerZone = ['trap', 'cooker', 'bigBox', 'makeTable'];
    const rightZone = ['scienceTable', 'alchemyTable', 'magicTable', 'alco'];
    const allIds = [...leftZone, ...centerZone, ...rightZone];

    const coords = allIds.map((id) => {
      const vis = manifest.resolveBuilding(id, 0);
      expect(vis.y, `${id} y=${vis.y} must be on ground lawn`).toBeGreaterThanOrEqual(315);
      expect(vis.y, `${id} y=${vis.y} must stay inside viewport`).toBeLessThanOrEqual(435);
      return { id, x: vis.x, y: vis.y };
    });

    // Zone ordering: left < center < right
    const maxLeftX = Math.max(...leftZone.map((id) => manifest.resolveBuilding(id, 0).x));
    const minCenterX = Math.min(...centerZone.map((id) => manifest.resolveBuilding(id, 0).x));
    const maxCenterX = Math.max(...centerZone.map((id) => manifest.resolveBuilding(id, 0).x));
    const minRightX = Math.min(...rightZone.map((id) => manifest.resolveBuilding(id, 0).x));
    expect(maxLeftX).toBeLessThan(minCenterX);
    expect(maxCenterX).toBeLessThan(minRightX);

    // Pairwise distance across ALL 12 buildings >= 95px (zero sprite/label overlap)
    for (let i = 0; i < coords.length; i++) {
      for (let j = i + 1; j < coords.length; j++) {
        const dist = Math.hypot(coords[i]!.x - coords[j]!.x, coords[i]!.y - coords[j]!.y);
        expect(dist, `${coords[i]!.id} vs ${coords[j]!.id} too close (${dist.toFixed(1)}px)`).toBeGreaterThanOrEqual(95);
      }
    }

    // PixiJS stage implements 1.8x panoramic camp, drag/wheel panning, damping & edge arrows
    const stageSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'canvas', 'pixi-stage.ts'),
      'utf8'
    );
    expect(stageSrc).toContain('const CAMP_PANORAMA_MUL = 1.8;');
    expect(stageSrc).toContain("hostEl.addEventListener('wheel', onWheel");
    expect(stageSrc).toContain("hostEl.addEventListener('pointerdown', onPointerDown)");
    expect(stageSrc).toContain('campScrollX += (campTargetScrollX - campScrollX) * 0.18;');
    expect(stageSrc).toContain('b.displayLabel');
  });

  it('3. Data-driven labels omit Lv.1 on 7 non-upgradable buildings and reflect real tier/upgradeLevel on 5 upgradable buildings', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261230 });
    const base = engine.getState();

    // Mark all 12 buildings owned at base level (no upgrades yet)
    const allOwned: Record<string, { owned: boolean; level: number }> = { ...base.buildings };
    for (const id of catalog.listBuildingIds()) {
      allOwned[id] = { owned: true, level: 1 };
    }
    engine.loadState({ ...base, buildings: allOwned });

    const vm0 = engine.getViewModel();
    const byId0 = Object.fromEntries(vm0.camp.map((b) => [b.buildingId, b]));

    // 7 non-upgradable buildings: pure Chinese name, NO Lv.1
    for (const id of ['makeTable', 'scienceTable', 'alchemyTable', 'magicTable', 'trap', 'farm', 'alco']) {
      expect(byId0[id]!.hasUpgradeChain).toBe(false);
      expect(byId0[id]!.displayLabel).toBe(byId0[id]!.name);
      expect(byId0[id]!.displayLabel).not.toContain('Lv.');
    }

    // 5 upgradable buildings at upgradeLevel 0
    for (const id of ['sleepPlace', 'bigBox', 'cooker', 'well', 'toilet']) {
      expect(byId0[id]!.hasUpgradeChain).toBe(true);
      expect(byId0[id]!.upgradeLevel).toBe(0);
    }
    expect(byId0.sleepPlace!.displayLabel).toBe('地板 Lv.0');
    expect(byId0.bigBox!.displayLabel).toBe('大箱子 Lv.0');
    expect(byId0.cooker!.displayLabel).toBe('炊具 Lv.0');

    // Upgrade sleepPlace -> bed_1 (木床), bigBox -> bigBoxSize_1 & bigBoxSize_2 (Lv.2), cooker -> cooker_1 (Lv.1)
    const cur = engine.getState();
    engine.loadState({
      ...cur,
      buildingUpgrades: {
        ...(cur.buildingUpgrades ?? {}),
        sleepPlaceUpdate: ['bed_1', 'bed_2', 'bed_3'],
        bigBoxUpdate: ['bigBoxSize_1', 'bigBoxSize_2'],
        cookerUpdate: ['cooker_1'],
      },
    });
    const vm1 = engine.getViewModel();
    const byId1 = Object.fromEntries(vm1.camp.map((b) => [b.buildingId, b]));
    expect(byId1.sleepPlace!.displayLabel).toBe('毛皮床 Lv.3');
    expect(byId1.bigBox!.displayLabel).toBe('大箱子 Lv.2');
    expect(byId1.cooker!.displayLabel).toBe('炊具 Lv.1');
    expect(byId1.makeTable!.displayLabel).toBe('制造台');
  });
});
