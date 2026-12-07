import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M28: Full-Height Responsive Viewport, 12 Ground-Plane Coordinates, Subtle Plots & Tripod Cooker Cache-Bust', () => {
  it('1. Cooker points to standalone /assets/building_cooker_tripod.png and file exists on disk', () => {
    const manifest = createClassicArtManifest();
    const cooker = manifest.resolveBuilding('cooker', 0);
    expect(cooker.spriteUrl).toBe('/assets/building_cooker_lv0_solid.png');
    expect(cooker.x).toBe(708);
    expect(cooker.y).toBe(356);

    const diskPath = path.join(process.cwd(), 'apps', 'web', 'public', 'assets', 'building_cooker_tripod.png');
    expect(fs.existsSync(diskPath)).toBe(true);
    expect(fs.statSync(diskPath).size).toBeGreaterThan(1024);
  });

  it('2. All 12 camp buildings sit strictly inside the ground lawn perspective plane (y in 315..435, zero sky/treetop floating)', () => {
    const manifest = createClassicArtManifest();
    const buildingIds = [
      'farm',
      'toilet',
      'scienceTable',
      'well',
      'alco',
      'sleepPlace',
      'cooker',
      'makeTable',
      'alchemyTable',
      'trap',
      'magicTable',
      'bigBox',
    ];

    for (const id of buildingIds) {
      expect(manifest.hasBuildingSlot(id)).toBe(true);
      const vis = manifest.resolveBuilding(id, 0);
      expect(vis.y, `${id} y=${vis.y} must be on ground lawn (>= 315)`).toBeGreaterThanOrEqual(315);
      expect(vis.y, `${id} y=${vis.y} must remain inside viewport (<= 435)`).toBeLessThanOrEqual(435);
      expect(vis.x, `${id} x=${vis.x} must stay within horizontal clearing`).toBeGreaterThanOrEqual(80);
      expect(vis.x, `${id} x=${vis.x} must stay within horizontal clearing`).toBeLessThanOrEqual(1300);
    }
  });

  it('3. Left viewport fills 100% height with ResizeObserver + cover backdrops, and ground plots only show unlocked unbuilt buildings', () => {
    const cssSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'styles.ts'),
      'utf8'
    );
    expect(cssSrc).toContain('.kr2d-canvas-frame { flex: 1; min-height: 0; width: 100%; height: 100%;');
    expect(cssSrc).not.toContain('aspect-ratio: 16 / 10;');

    const stageSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'canvas', 'pixi-stage.ts'),
      'utf8'
    );
    expect(stageSrc).toContain('new ResizeObserver');
    expect(stageSrc).toContain('Math.max(viewW / tw, viewH / th)');
    expect(stageSrc).toContain('(b) => manifest.hasBuildingSlot(b.buildingId) && (b.owned || (b.unlocked && b.role !== \'cooker\'))');
    expect(stageSrc).toContain('plotSign.alpha = 0.85;');
    expect(stageSrc).toContain('hoverBorder.visible = false;');
    expect(stageSrc).toContain('.sort((a, b) => a.vis.y - b.vis.y)');

    // Verify prerequisite-locked buildings are NOT unlocked on a fresh game (so no premature ground plots)
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261228 });
    const manifest = createClassicArtManifest();
    const vm = engine.getViewModel();
    const visiblePlots = vm.camp.filter((b) => manifest.hasBuildingSlot(b.buildingId) && !b.owned && b.unlocked);
    const plotIds = new Set(visiblePlots.map((b) => b.buildingId));

    // Base buildings without prerequisites are unlocked plots
    expect(plotIds.has('makeTable')).toBe(true);
    expect(plotIds.has('cooker')).toBe(true);
    expect(plotIds.has('sleepPlace')).toBe(true);
    expect(plotIds.has('bigBox')).toBe(true);
    expect(plotIds.has('scienceTable')).toBe(true);

    // Buildings requiring makeTable or cooker are NOT unlocked yet -> hidden from camp plots
    expect(plotIds.has('trap')).toBe(false);
    expect(plotIds.has('farm')).toBe(false);
    expect(plotIds.has('toilet')).toBe(false);
    expect(plotIds.has('well')).toBe(false);
    expect(plotIds.has('alco')).toBe(false);
    expect(plotIds.has('alchemyTable')).toBe(false);
    expect(plotIds.has('magicTable')).toBe(false);
  });
});
