import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '@kubition/content-classic';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M29: Bed 1–4 Tier Visual Evolution & 100% Cooker Icons (49/49, 126 Total)', () => {
  it('1. sleepPlace resolves 5 distinct sprites for upgrade levels 0..4 (clamped at >=4) and all files exist on disk', () => {
    const manifest = createClassicArtManifest();
    const expected: Record<number, string> = {
      0: '/assets/sprites/building_sleepPlace.png',
      1: '/assets/building_bed_lv1.png',
      2: '/assets/building_bed_lv2.png',
      3: '/assets/building_bed_lv3.png',
      4: '/assets/building_bed_lv4.png',
    };

    const seen = new Set<string>();
    const preloaded = new Set(manifest.listReferencedSpriteUrls());

    for (const [lvlStr, url] of Object.entries(expected)) {
      const lvl = Number(lvlStr);
      const resolved = manifest.resolveBuildingSprite('sleepPlace', lvl);
      expect(resolved).toBe(url);
      seen.add(resolved!);
      expect(preloaded.has(url), `${url} must be included in listReferencedSpriteUrls() for zero-flash preloading`).toBe(true);

      const diskPath = path.join(process.cwd(), 'apps', 'web', 'public', url.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `${diskPath} must exist on disk`).toBe(true);
      expect(fs.statSync(diskPath).size).toBeGreaterThan(1024);
    }

    expect(seen.size).toBe(5);
    // Levels above 4 clamp cleanly to Lv.4
    expect(manifest.resolveBuildingSprite('sleepPlace', 5)).toBe('/assets/building_bed_lv4.png');
  });

  it('2. All 49 unique cook.json outputs resolve non-empty icons on disk and total game icons reach 126', () => {
    const catalog = createClassicCatalog();
    const manifest = createClassicArtManifest();

    const uniqueCookOutputs = [...new Set(catalog.getCookRecipes().map((r) => r.name))];
    expect(uniqueCookOutputs.length).toBe(49);

    for (const itemId of uniqueCookOutputs) {
      const url = manifest.resolveItemIcon(itemId);
      expect(url, `cook output '${itemId}' must have a registered icon`).toBeTruthy();
      const diskPath = path.join(process.cwd(), 'apps', 'web', 'public', url!.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `icon file missing on disk: ${diskPath}`).toBe(true);
      expect(fs.statSync(diskPath).size).toBeGreaterThan(256);
    }

    expect(manifest.listReferencedIconUrls().length).toBeGreaterThanOrEqual(126);
  });

  it('3. PixiJS camp stage and sleep subview wire resolveBuildingSprite dynamically by upgrade level', () => {
    const stageSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'canvas', 'pixi-stage.ts'),
      'utf8'
    );
    expect(stageSrc).toContain('manifest.resolveBuildingSprite(b.buildingId, upgLevel)');

    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    expect(uiSrc).toContain('artManifest.resolveBuildingSprite(activeFacilityId, vm.sleepSummary.tierLevel)');
  });
});
