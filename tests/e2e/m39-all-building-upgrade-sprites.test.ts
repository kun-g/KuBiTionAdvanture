import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M39: All 5 Upgradable Camp Buildings 100% Visual Evolution Sprites', () => {
  it('1. bigBox resolves 4 distinct tiers (0-2 -> tier1, 3-7 -> tier2, 8-14 -> tier3, 15+ -> tier4) and all exist on disk', () => {
    const manifest = createClassicArtManifest();
    const publicDir = path.join(process.cwd(), 'apps', 'web', 'public');

    expect(manifest.resolveBuildingSprite('bigBox', 0)).toBe('/assets/building_box_tier1.png');
    expect(manifest.resolveBuildingSprite('bigBox', 2)).toBe('/assets/building_box_tier1.png');
    expect(manifest.resolveBuildingSprite('bigBox', 3)).toBe('/assets/building_box_tier2.png');
    expect(manifest.resolveBuildingSprite('bigBox', 7)).toBe('/assets/building_box_tier2.png');
    expect(manifest.resolveBuildingSprite('bigBox', 8)).toBe('/assets/building_box_tier3.png');
    expect(manifest.resolveBuildingSprite('bigBox', 14)).toBe('/assets/building_box_tier3.png');
    expect(manifest.resolveBuildingSprite('bigBox', 15)).toBe('/assets/building_box_tier4.png');
    expect(manifest.resolveBuildingSprite('bigBox', 20)).toBe('/assets/building_box_tier4.png');

    for (const tier of [1, 2, 3, 4]) {
      const url = `/assets/building_box_tier${tier}.png`;
      expect(manifest.listReferencedSpriteUrls()).toContain(url);
      const diskPath = path.join(publicDir, url.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `Missing on disk: ${diskPath}`).toBe(true);
    }
  });

  it('2. well (3 tiers) and toilet (2 tiers) resolve distinct evolution sprites and all exist on disk', () => {
    const manifest = createClassicArtManifest();
    const publicDir = path.join(process.cwd(), 'apps', 'web', 'public');

    expect(manifest.resolveBuildingSprite('well', 0)).toBe('/assets/building_well_lv0.png');
    expect(manifest.resolveBuildingSprite('well', 1)).toBe('/assets/building_well_lv1.png');
    expect(manifest.resolveBuildingSprite('well', 2)).toBe('/assets/building_well_lv2.png');
    expect(manifest.resolveBuildingSprite('well', 5)).toBe('/assets/building_well_lv2.png');

    expect(manifest.resolveBuildingSprite('toilet', 0)).toBe('/assets/building_toilet_lv0.png');
    expect(manifest.resolveBuildingSprite('toilet', 1)).toBe('/assets/building_toilet_lv1.png');
    expect(manifest.resolveBuildingSprite('toilet', 3)).toBe('/assets/building_toilet_lv1.png');

    const newUrls = [
      '/assets/building_well_lv0.png',
      '/assets/building_well_lv1.png',
      '/assets/building_well_lv2.png',
      '/assets/building_toilet_lv0.png',
      '/assets/building_toilet_lv1.png',
    ];
    for (const url of newUrls) {
      expect(manifest.listReferencedSpriteUrls()).toContain(url);
      const diskPath = path.join(publicDir, url.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `Missing on disk: ${diskPath}`).toBe(true);
    }
  });

  it('3. All 5 upgradable buildings (sleepPlace, cooker, bigBox, well, toilet) have multi-tier sprites and HUD renders thumbnails', () => {
    const manifest = createClassicArtManifest();
    const publicDir = path.join(process.cwd(), 'apps', 'web', 'public');

    const checks: Array<{ id: string; levels: number[]; minDistinct: number }> = [
      { id: 'sleepPlace', levels: [0, 1, 2, 3, 4], minDistinct: 5 },
      { id: 'cooker', levels: [0, 1, 3], minDistinct: 3 },
      { id: 'bigBox', levels: [0, 3, 8, 15], minDistinct: 4 },
      { id: 'well', levels: [0, 1, 2], minDistinct: 3 },
      { id: 'toilet', levels: [0, 1], minDistinct: 2 },
    ];

    for (const c of checks) {
      const resolved = c.levels.map((lvl) => manifest.resolveBuildingSprite(c.id, lvl));
      const unique = new Set(resolved.filter(Boolean));
      expect(unique.size, `${c.id} expected >= ${c.minDistinct} distinct sprites`).toBeGreaterThanOrEqual(c.minDistinct);
      for (const url of unique) {
        const diskPath = path.join(publicDir, url!.replace(/^\//, ''));
        expect(fs.existsSync(diskPath), `Missing on disk: ${diskPath}`).toBe(true);
      }
    }

    const hudSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/plugins/renderer-2d/src/hud/Renderer2DView.tsx'),
      'utf8'
    );
    expect(hudSrc).toContain('wellSprite');
    expect(hudSrc).toContain('toiletSprite');
    expect(hudSrc).toContain('boxSprite');
  });
});
