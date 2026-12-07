import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '../../packages/content-classic/src/index.js';
import { createGameEngine } from '../../packages/application/src/index.js';
import { createInitialWorldState } from '../../packages/domain/src/index.js';

describe('M16: Wilderness BigBox Isolation, RPG Bag Grid, Craft Timing & Facility Pre-flight Guard', () => {
  it('Scenario M16-1: BigBox is accessible only at home and strictly hidden/blocked in wilderness', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270501, catalog);
    const withBigBox = {
      ...base,
      buildings: {
        ...base.buildings,
        bigBox: { owned: true, level: 1 },
      },
      containers: {
        ...base.containers,
        bag: {
          capacity: base.containers.bag?.capacity ?? 12,
          items: { ...(base.containers.bag?.items ?? {}), wood: 5 },
        },
      },
    };
    const engine = createGameEngine({ catalog, initialState: withBigBox });

    // At home: bigBox is accessible and transfers succeed
    expect(engine.getViewModel().bigBox.accessible).toBe(true);
    const transferHome = engine.dispatch({
      type: 'TRANSFER_ITEM',
      fromBox: 'bag',
      toBox: 'bigBox',
      itemId: 'wood',
      count: 2,
    });
    expect(transferHome.ok).toBe(true);

    // Travel to wilderness (forest): bigBox becomes inaccessible and all bigBox ops are rejected
    expect(engine.dispatch({ type: 'TRAVEL_TO', placeId: 'forest' }).ok).toBe(true);
    const wildVm = engine.getViewModel();
    expect(wildVm.scene.current).toBe('place');
    expect(wildVm.bigBox.owned).toBe(true);
    expect(wildVm.bigBox.accessible).toBe(false);

    const wildTransfer = engine.dispatch({
      type: 'TRANSFER_ITEM',
      fromBox: 'bag',
      toBox: 'bigBox',
      itemId: 'wood',
      count: 1,
    });
    expect(wildTransfer.ok).toBe(false);
    expect(wildTransfer.errorCode).toBe('MUST_BE_AT_HOME');

    const wildBatch = engine.dispatch({ type: 'TRANSFER_MATERIALS_TO_BOX' });
    expect(wildBatch.ok).toBe(false);
    expect(wildBatch.errorCode).toBe('MUST_BE_AT_HOME');

    const wildSec = engine.dispatch({ type: 'TOGGLE_SECURITY_ITEM', itemId: 'wood' });
    expect(wildSec.ok).toBe(false);
    expect(wildSec.errorCode).toBe('MUST_BE_AT_HOME');

    // UI source strictly gates bigBox controls behind vm.bigBox.accessible and renders RPG corner count badge
    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    expect(uiSrc).toContain('vm.bigBox.accessible ?');
    expect(uiSrc).toContain('className="kr2d-bag-count">×{item.count}');
    expect(uiSrc).not.toContain('大箱子 (未建)');
  });

  it('Scenario M16-2: Crafting arrow advances exactly 0.1h and all recipes match timeNeed with zero 1.5h override', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270502, catalog);
    const withMaterials = {
      ...base,
      buildings: {
        ...base.buildings,
        makeTable: { owned: true, level: 1 },
      },
      containers: {
        ...base.containers,
        bag: {
          capacity: base.containers.bag?.capacity ?? 12,
          items: { wood: 20, bark: 20, iron: 10, hay: 20, feather: 10, part: 10 },
        },
      },
    };
    const engine = createGameEngine({ catalog, initialState: withMaterials });
    const vmBefore = engine.getViewModel();

    // 1. arrow (timeNeed: 0.1)
    const arrowRecipe = vmBefore.studio.make.find((r) => r.id === 'arrow');
    expect(arrowRecipe).toBeDefined();
    expect(arrowRecipe!.timeCostHours).toBe(0.1);
    expect(arrowRecipe!.canExecute).toBe(true);

    const hourBeforeArrow = engine.getState().time.hour;
    const arrowRes = engine.dispatch({ type: 'CRAFT_ITEM', station: 'make', recipeId: 'arrow', count: 1 });
    expect(arrowRes.ok).toBe(true);
    const arrowTimeEv = arrowRes.events.find((e) => e.type === 'TIME_ADVANCED');
    expect(arrowTimeEv && arrowTimeEv.type === 'TIME_ADVANCED' ? arrowTimeEv.hours : -1).toBe(0.1);
    expect(Math.round((engine.getState().time.hour - hourBeforeArrow) * 100) / 100).toBe(0.1);

    // 2. Verify another unlocked recipe with different timeNeed matches its catalog timeNeed exactly
    const secondRecipe = engine
      .getViewModel()
      .studio.make.find((r) => r.id !== 'arrow' && r.canExecute && r.timeCostHours !== 0.1);
    expect(secondRecipe).toBeDefined();
    const expectedHours = secondRecipe!.timeCostHours;
    const hourBeforeSecond = engine.getState().time.hour;
    const secondRes = engine.dispatch({
      type: 'CRAFT_ITEM',
      station: 'make',
      recipeId: secondRecipe!.id,
      count: 1,
    });
    expect(secondRes.ok).toBe(true);
    const secondTimeEv = secondRes.events.find((e) => e.type === 'TIME_ADVANCED');
    expect(secondTimeEv && secondTimeEv.type === 'TIME_ADVANCED' ? secondTimeEv.hours : -1).toBe(expectedHours);
    expect(Math.round(((engine.getState().time.hour - hourBeforeSecond + 24) % 24) * 100) / 100).toBe(expectedHours);

    // 3. Verify Renderer2DView uses recipe timeCostHours (no hardcoded 1.5) and >= 380ms min animation duration
    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    expect(uiSrc).toContain('Math.max(380,');
    expect(uiSrc).not.toMatch(/case 'CRAFT_ITEM':\s*case 'RESEARCH_SCIENCE':\s*case 'COOK_RECIPE':\s*return 1\.5;/);
  });

  it('Scenario M16-3: Science table & camp facilities expose canExecute=false when lacking materials and reject without advancing time', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270503, catalog);
    const emptyBagAtHome = {
      ...base,
      buildings: {
        ...base.buildings,
        makeTable: { owned: true, level: 1 },
        scienceTable: { owned: false, level: 0 },
      },
      containers: {
        ...base.containers,
        bag: { capacity: base.containers.bag?.capacity ?? 12, items: {} },
        bigBox: { capacity: base.containers.bigBox?.capacity ?? 20, items: {} },
      },
    };
    const engine = createGameEngine({ catalog, initialState: emptyBagAtHome });
    const vm = engine.getViewModel();

    // 1. Unbuilt scienceTable with empty bag -> canBuild & canExecute false, disabledReason='材料不足'
    const sciBld = vm.camp.find((b) => b.buildingId === 'scienceTable');
    expect(sciBld).toBeDefined();
    expect(sciBld!.canBuild).toBe(false);
    expect(sciBld!.canExecute).toBe(false);
    expect(sciBld!.disabledReason).toBe('材料不足');

    const hourBeforeBuild = engine.getState().time.hour;
    const buildRes = engine.dispatch({ type: 'BUILD_OR_UPGRADE', buildingId: 'scienceTable' });
    expect(buildRes.ok).toBe(false);
    expect(buildRes.errorCode).toBe('INSUFFICIENT_MATERIALS');
    expect(engine.getState().time.hour).toBe(hourBeforeBuild);

    // 2. Science recipe with insufficient materials -> canExecute false, rejected without advancing time
    const toolSci = vm.studio.science.find((s) => s.id === 'tool');
    expect(toolSci).toBeDefined();
    expect(toolSci!.canExecute).toBe(false);
    expect(toolSci!.disabledReason).toBe('材料不足');

    const hourBeforeSci = engine.getState().time.hour;
    const sciRes = engine.dispatch({ type: 'RESEARCH_SCIENCE', scienceId: 'tool' });
    expect(sciRes.ok).toBe(false);
    expect(sciRes.errorCode).toBe('INSUFFICIENT_MATERIALS');
    expect(engine.getState().time.hour).toBe(hourBeforeSci);

    // 3. Renderer2DView performs unified checkCommandExecutable pre-flight before starting progress bar
    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    expect(uiSrc).toContain('const preflight = checkCommandExecutable(cmd, curVm);');
    expect(uiSrc).toContain('if (!preflight.ok)');
  });
});
