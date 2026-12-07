import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';
import { formatEventLog } from '../../packages/plugins/renderer-2d/src/hud/log-formatter.js';

describe('M31: Full-Box Batch Merge Fix & 48 Magic/Alchemy Icons (174 Total, 4/4 Workshops 100%)', () => {
  it('1. Full 16/16 bigBox still merges existing wheat/seed/meat/feather stacks on TRANSFER_MATERIALS_TO_BOX without breaking on new full-box items', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261231 });
    const base = engine.getState();

    // Fill bigBox to 16/16 slots (including wheat, seed, meat, feather)
    const fullBigBoxItems: Record<string, number> = {
      wheat: 10,
      seed: 12,
      meat: 5,
      feather: 4,
      wood: 20,
      iron: 15,
      hay: 10,
      bark: 8,
      bone: 6,
      silk: 4,
      gold: 3,
      gem: 2,
      crystal: 2,
      dust: 5,
      darkDust: 3,
      cirrus: 7,
    };
    expect(Object.keys(fullBigBoxItems).length).toBe(16);

    // Put a brand-new material FIRST (saltpeter — not in bigBox) followed by stackables (wheat, seed, meat, feather) + equipped axe
    engine.loadState({
      ...base,
      buildings: { ...base.buildings, bigBox: { owned: true, level: 1 } },
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: {
            axe: 1,
            saltpeter: 9, // new material, cannot fit into 16/16 box -> must be skipped without breaking!
            wheat: 7,
            seed: 8,
            meat: 3,
            feather: 6,
          },
        },
        bigBox: {
          ...base.containers.bigBox!,
          capacity: 16,
          items: fullBigBoxItems,
        },
      },
    });

    const res = engine.dispatch({ type: 'TRANSFER_MATERIALS_TO_BOX' });
    expect(res.ok).toBe(true);

    const after = engine.getState();
    const box = after.containers.bigBox!.items;
    const bag = after.containers.bag!.items;

    // All 4 stackables merged cleanly into the full 16/16 bigBox!
    expect(box.wheat).toBe(17);
    expect(box.seed).toBe(20);
    expect(box.meat).toBe(8);
    expect(box.feather).toBe(10);
    expect(bag.wheat).toBeUndefined();
    expect(bag.seed).toBeUndefined();
    expect(bag.meat).toBeUndefined();
    expect(bag.feather).toBeUndefined();

    // New unstackable material stays safely in bag; equipped axe stays in bag
    expect(bag.saltpeter).toBe(9);
    expect(bag.axe).toBe(1);
    expect(Object.keys(box).length).toBe(16);

    // Summary log clearly reports merged count & skipped count in Chinese
    const batchEv = res.events.find((e) => e.type === 'BATCH_TRANSFERRED_TO_BOX');
    expect(batchEv).toBeDefined();
    expect(batchEv!.type === 'BATCH_TRANSFERRED_TO_BOX' && batchEv!.movedCount).toBe(4);
    expect(batchEv!.type === 'BATCH_TRANSFERRED_TO_BOX' && batchEv!.skippedFullCount).toBe(1);
    const logText = formatEventLog(batchEv!, engine.getViewModel().nameLookup)!.text;
    expect(logText).toContain('已存入/合并 4 项至大箱子');
    expect(logText).toContain('因箱满跳过');
  });

  it('2. All magic.json (33/33), alchemy.json (12/12), and 5 high-frequency gap icons resolve on disk; total icons = 174', () => {
    const catalog = createClassicCatalog();
    const manifest = createClassicArtManifest();

    const magicIds = catalog.listRecipeIds('magic');
    const alchemyIds = catalog.listRecipeIds('alchemy');
    const makeIds = catalog.listRecipeIds('make');
    const cookIds = [...new Set(catalog.getCookRecipes().map((r) => r.name))];
    const extraIds = ['teeth', 'traces', 'shit', 'fur', 'poizonRoot'];

    expect(magicIds.length).toBe(33);
    expect(alchemyIds.length).toBe(12);

    for (const id of [...magicIds, ...alchemyIds, ...makeIds, ...cookIds, ...extraIds]) {
      const url = manifest.resolveItemIcon(id);
      expect(url, `item '${id}' must have a registered icon`).toBeTruthy();
      const diskPath = path.join(process.cwd(), 'apps', 'web', 'public', url!.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `missing icon file: ${diskPath}`).toBe(true);
      expect(fs.statSync(diskPath).size).toBeGreaterThan(256);
    }

    expect(manifest.listReferencedIconUrls().length).toBeGreaterThanOrEqual(174);
  });
});
