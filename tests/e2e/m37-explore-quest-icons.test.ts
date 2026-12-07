import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '@kubition/content-classic';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

const M37_NEW_ICON_IDS = [
  'ninjaShoe',
  'flower',
  'humanMeat',
  'veg',
  'carrot',
  'fish',
  'ice',
  'fire',
  'alco',
  'bigBread',
  'crystal',
  'silk',
  'snakeSkin',
  'dragonBone',
  'dragonScale',
  'dungeonKey',
  'spiderEgg',
  'jellyfish',
  'mithril',
  'bone',
  'blood',
  'spiderHead',
  'dragonHead',
  'evilBook',
] as const;

describe('M37: 24 Explore Food, Core Material & Quest Item Transparent PNG Icons (198 Total)', () => {
  it('1. All 24 newly added IDs resolve to non-empty PNG paths and exist on disk', () => {
    const manifest = createClassicArtManifest();
    const publicDir = path.join(process.cwd(), 'apps', 'web', 'public');

    expect(M37_NEW_ICON_IDS.length).toBe(24);
    for (const id of M37_NEW_ICON_IDS) {
      const iconUrl = manifest.resolveItemIcon(id);
      expect(iconUrl, `Missing icon for ${id}`).toBe(`/assets/icons/${id}.png`);
      const diskPath = path.join(publicDir, iconUrl!.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `File missing on disk: ${diskPath}`).toBe(true);
      expect(fs.statSync(diskPath).size).toBeGreaterThan(200);
    }
  });

  it('2. 100% of basic food items (type === "food") have dedicated icons and total registered item icons reach 198', () => {
    const catalog = createClassicCatalog();
    const manifest = createClassicArtManifest();
    const publicDir = path.join(process.cwd(), 'apps', 'web', 'public');

    const foodIds = catalog
      .listItemIds()
      .filter((id) => catalog.getItem(id)?.type === 'food');
    expect(foodIds.length).toBeGreaterThan(0);

    for (const id of foodIds) {
      const iconUrl = manifest.resolveItemIcon(id);
      expect(iconUrl, `Food item '${id}' missing icon`).toBeTruthy();
      const diskPath = path.join(publicDir, iconUrl!.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `Food icon missing on disk: ${diskPath}`).toBe(true);
    }

    const manifestSrc = fs.readFileSync(
      path.join(process.cwd(), 'apps', 'web', 'src', 'assets', 'classic-manifest.ts'),
      'utf8'
    );
    const iconUrls = [...new Set([...manifestSrc.matchAll(/['"](\/assets\/icons\/[^'"]+)['"]/g)].map((m) => m[1]))];
    expect(iconUrls.length).toBeGreaterThanOrEqual(198);
  });
});
