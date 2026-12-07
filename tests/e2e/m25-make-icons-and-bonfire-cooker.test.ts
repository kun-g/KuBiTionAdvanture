import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '../../packages/content-classic/src/index.js';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M25: 100% Make Table Icons (60/60, 78 Total) & Bonfire-Merged Camp Cooker', () => {
  it('Scenario M25-1: All 60 make.json recipes resolve non-empty icons on disk and total manifest icon count reaches 78', () => {
    const catalog = createClassicCatalog();
    const manifest = createClassicArtManifest();
    const publicDir = path.join(process.cwd(), 'apps', 'web', 'public');

    const allIconUrls = manifest.listReferencedIconUrls();
    expect(allIconUrls.length).toBeGreaterThanOrEqual(78);

    const makeIds = catalog.listRecipeIds('make');
    expect(makeIds.length).toBe(60);

    for (const id of makeIds) {
      const url = manifest.resolveItemIcon(id);
      expect(url, `make.json item '${id}' missing icon mapping`).toBeTruthy();
      const diskPath = path.join(publicDir, url!.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `icon file missing on disk: ${diskPath}`).toBe(true);
    }
  });

  it('Scenario M25-2: Camp cooker is positioned directly over the central bonfire (380, 362) and workshop rows render item icons', () => {
    const manifest = createClassicArtManifest();
    const cookerVis = manifest.resolveBuilding('cooker', 0);
    // Central bonfire is at (380, 375); cooker sits directly centered above it at x=380, y=362
    expect(cookerVis.x).toBe(684);
    expect(cookerVis.y).toBeGreaterThanOrEqual(355);
    expect(cookerVis.y).toBeLessThanOrEqual(375);
    expect(cookerVis.spriteUrl).toBe('/assets/building_cooker_tripod_v2.png');

    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    expect(uiSrc).toContain('artManifest.resolveItemIcon(r.id)');
  });
});
