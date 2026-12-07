import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';

describe('M36: BigBox Put-All vs Store-Materials, Build List Upgrade Labels & Dynamic Bed Tier Names', () => {
  it('1. TRANSFER_ALL_TO_BOX stores non-material unequipped items when bigBox has free slots (18/20) while keeping equipped gear, whereas TRANSFER_MATERIALS_TO_BOX stays material-only', () => {
    const catalog = createClassicCatalog();
    const engMat = createGameEngine({ catalog, seed: 36 });
    const base = engMat.getState();

    // Fill 18 distinct slots in a 20-slot bigBox (bigBox_1 gives +4 capacity -> 20)
    const allItemIds = catalog.listItemIds().filter(
      (id) => !['bread', 'water', 'knife', 'axe'].includes(id)
    );
    const boxSeed: Record<string, number> = {};
    for (const id of allItemIds) {
      if (Object.keys(boxSeed).length >= 18) break;
      boxSeed[id] = 1;
    }
    expect(Object.keys(boxSeed).length).toBe(18);

    const seedState = {
      ...base,
      buildings: {
        ...base.buildings,
        bigBox: { owned: true, level: 1 },
      },
      buildingUpgrades: {
        ...base.buildingUpgrades,
        bigBoxUpdate: ['bigBox_1'],
      },
      player: {
        ...base.player,
        equip: { ...base.player.equip, weapon: 'knife' },
      },
      containers: {
        ...base.containers,
        bag: {
          capacity: 20,
          items: {
            knife: 1, // equipped weapon — must stay in bag
            bread: 3, // cooked food (non-met)
            water: 4, // food/drink (non-met)
          },
        },
        bigBox: {
          capacity: 20,
          items: boxSeed,
        },
      },
    };

    // First verify TRANSFER_MATERIALS_TO_BOX does NOT store non-met bread/water
    engMat.loadState(seedState);
    const matRes = engMat.dispatch({ type: 'TRANSFER_MATERIALS_TO_BOX' });
    expect(matRes.ok).toBe(true);
    const matBatch = matRes.events.find((e) => e.type === 'BATCH_TRANSFERRED_TO_BOX');
    expect(matBatch && matBatch.type === 'BATCH_TRANSFERRED_TO_BOX' && matBatch.movedCount).toBe(0);
    expect(engMat.getState().containers.bag?.items.bread).toBe(3);
    expect(engMat.getState().containers.bag?.items.water).toBe(4);

    // Now verify TRANSFER_ALL_TO_BOX stores BOTH non-material unequipped items into the 2 free slots (18 -> 20)
    const engAll = createGameEngine({ catalog, seed: 36 });
    engAll.loadState(seedState);
    const allRes = engAll.dispatch({ type: 'TRANSFER_ALL_TO_BOX' });
    expect(allRes.ok).toBe(true);
    const allBatch = allRes.events.find((e) => e.type === 'BATCH_TRANSFERRED_TO_BOX');
    expect(allBatch && allBatch.type === 'BATCH_TRANSFERRED_TO_BOX' && allBatch.movedCount).toBe(2);
    expect(allBatch && allBatch.type === 'BATCH_TRANSFERRED_TO_BOX' && allBatch.skippedFullCount).toBe(0);

    const after = engAll.getState();
    expect(after.containers.bigBox?.items.bread).toBe(3);
    expect(after.containers.bigBox?.items.water).toBe(4);
    expect(after.containers.bag?.items.bread).toBeUndefined();
    expect(after.containers.bag?.items.water).toBeUndefined();
    // Equipped weapon must remain in bag and equipped
    expect(after.containers.bag?.items.knife).toBe(1);
    expect(after.player.equip.weapon).toBe('knife');
  });

  it('2. Build list and canvas share data-driven displayLabel reflecting live upgrade levels (zero static b.level in Renderer2DView)', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 36 });
    const base = engine.getState();

    engine.loadState({
      ...base,
      buildings: {
        ...base.buildings,
        sleepPlace: { owned: true, level: 1 },
        bigBox: { owned: true, level: 1 },
        cooker: { owned: true, level: 1 },
        makeTable: { owned: true, level: 1 },
      },
      buildingUpgrades: {
        ...base.buildingUpgrades,
        sleepPlaceUpdate: ['bed_1', 'bed_2'],
        bigBoxUpdate: ['bigBox_1'],
        cookerUpdate: ['cooker_1', 'cooker_2'],
      },
    });

    const vm = engine.getViewModel();
    const byId = Object.fromEntries(vm.camp.map((b) => [b.buildingId, b]));
    expect(byId.sleepPlace!.displayLabel).toBe(`${catalog.getItem('bed_2')!.name} Lv.2`);
    expect(byId.bigBox!.displayLabel).toBe(`${catalog.getBuilding('bigBox')!.name} Lv.1`);
    expect(byId.cooker!.displayLabel).toBe(`${catalog.getBuilding('cooker')!.name} Lv.2`);
    expect(byId.makeTable!.displayLabel).toBe(catalog.getBuilding('makeTable')!.name);
    expect(byId.makeTable!.displayLabel).not.toContain('Lv.');

    const hudSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/plugins/renderer-2d/src/hud/Renderer2DView.tsx'),
      'utf8'
    );
    expect(hudSrc).not.toMatch(/\bb\.level\b/);
    expect(hudSrc).toContain('b.owned ? b.displayLabel : b.name');
    expect(hudSrc).toContain("type: 'TRANSFER_ALL_TO_BOX'");
  });

  it('3. Bed tier 1–4 names dynamically match items.json (bed_1..bed_4) with zero hardcoded SLEEP_TIER_LABELS', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 36 });
    const base = engine.getState();

    const expectedNames = [
      { upgrades: [] as string[], name: '地板' },
      { upgrades: ['bed_1'], name: catalog.getItem('bed_1')!.name },
      { upgrades: ['bed_1', 'bed_2'], name: catalog.getItem('bed_2')!.name },
      { upgrades: ['bed_1', 'bed_2', 'bed_3'], name: catalog.getItem('bed_3')!.name },
      { upgrades: ['bed_1', 'bed_2', 'bed_3', 'bed_4'], name: catalog.getItem('bed_4')!.name },
    ];

    expect(catalog.getItem('bed_3')!.name).toBe('棉被');
    expect(catalog.getItem('bed_4')!.name).toBe('枕头');

    for (let lvl = 0; lvl < expectedNames.length; lvl++) {
      engine.loadState({
        ...base,
        buildings: { ...base.buildings, sleepPlace: { owned: true, level: 1 } },
        buildingUpgrades: { ...base.buildingUpgrades, sleepPlaceUpdate: expectedNames[lvl]!.upgrades },
      });
      const vm = engine.getViewModel();
      expect(vm.sleepSummary.tierLabel).toBe(expectedNames[lvl]!.name);
      const sleepBld = vm.camp.find((b) => b.buildingId === 'sleepPlace')!;
      expect(sleepBld.displayLabel).toBe(`${expectedNames[lvl]!.name} Lv.${lvl}`);
    }

    const campSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/domain/src/rules/camp.ts'),
      'utf8'
    );
    expect(campSrc).not.toContain('SLEEP_TIER_LABELS');
    expect(campSrc).not.toContain('毛皮床');
    expect(campSrc).not.toContain('羽绒床');
  });

  it('4. pixi-stage getCachedTexture reads textureCache.get(url) without self-recursion', () => {
    const stageSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/plugins/renderer-2d/src/canvas/pixi-stage.ts'),
      'utf8'
    );
    const fnMatch = stageSrc.match(/function getCachedTexture\([^)]*\)[\s\S]*?\n  \}/);
    expect(fnMatch).not.toBeNull();
    const fnBody = fnMatch![0].replace(/^function getCachedTexture/, '');
    expect(fnBody).toContain('textureCache.get(url)');
    expect(fnBody).not.toContain('getCachedTexture(');
  });
});
