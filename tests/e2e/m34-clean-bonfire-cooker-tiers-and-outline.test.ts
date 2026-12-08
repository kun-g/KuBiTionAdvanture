import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M34: Clean 21:9 Camp Backdrop, Bonfire/Cooker 4-Tier Evolution, Self-Healing Textures & Procedural Outline', () => {
  it('1. Clean 21:9 camp backdrop, standalone bonfire, and cooker Lv.0/Lv.1-2/Lv.3+ sprites exist on disk and resolve by tier', () => {
    const manifest = createClassicArtManifest();
    expect(manifest.scenes.campBackdrop).toBe('/assets/camp_backdrop_wide_clean.jpg');
    expect(manifest.scenes.campBonfire).toBe('/assets/camp_bonfire.png');

    expect(manifest.resolveBuildingSprite('cooker', 0)).toBe('/assets/building_cooker_lv0_solid.png');
    expect(manifest.resolveBuildingSprite('cooker', 1)).toBe('/assets/building_cooker_lv1.png');
    expect(manifest.resolveBuildingSprite('cooker', 2)).toBe('/assets/building_cooker_lv1.png');
    expect(manifest.resolveBuildingSprite('cooker', 3)).toBe('/assets/building_cooker_lv3.png');
    expect(manifest.resolveBuildingSprite('cooker', 5)).toBe('/assets/building_cooker_lv3.png');

    const preloaded = new Set(manifest.listReferencedSpriteUrls());
    const requiredFiles = [
      '/assets/camp_backdrop_wide_clean.jpg',
      '/assets/camp_bonfire.png',
      '/assets/building_cooker_lv0_solid.png',
      '/assets/building_cooker_lv1.png',
      '/assets/building_cooker_lv3.png',
    ];
    for (const url of requiredFiles) {
      expect(preloaded.has(url), `${url} must be in listReferencedSpriteUrls()`).toBe(true);
      const diskPath = path.join(process.cwd(), 'apps', 'web', 'public', url.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `${diskPath} missing on disk`).toBe(true);
      expect(fs.statSync(diskPath).size).toBeGreaterThan(1024);
    }
  });

  it('2. All 12 camp buildings (including makeTable) resolve valid on-disk sprites and PixiStage includes self-healing texture load + procedural outline', () => {
    const manifest = createClassicArtManifest();
    const buildingIds = [
      'farm',
      'well',
      'toilet',
      'sleepPlace',
      'trap',
      'cooker',
      'bigBox',
      'makeTable',
      'scienceTable',
      'alchemyTable',
      'magicTable',
      'alco',
    ];
    for (const id of buildingIds) {
      const url = manifest.resolveBuildingSprite(id, 0);
      expect(url, `${id} must resolve a non-empty sprite`).toBeTruthy();
      const diskPath = path.join(process.cwd(), 'apps', 'web', 'public', url!.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `missing building sprite for ${id}: ${diskPath}`).toBe(true);
    }

    const stageSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'canvas', 'pixi-stage.ts'),
      'utf8'
    );
    expect(stageSrc).toContain('getCachedTexture');
    expect(stageSrc).toContain('inflightTextureLoads');
    expect(stageSrc).toContain('getProceduralOutlineTexture');
    expect(stageSrc).toContain('0xf6c86e');
    expect(stageSrc).toContain('manifest.scenes.campBonfire');
  });
});
