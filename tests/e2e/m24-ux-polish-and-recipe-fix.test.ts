import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '../../packages/content-classic/src/index.js';
import { createGameEngine } from '../../packages/application/src/index.js';
import { createInitialWorldState } from '../../packages/domain/src/index.js';

describe('M24: Zero-Flash Texture Cache, Clean Camp, Multi-Variant Cook Recipes, 3-Part Flex, Item Pills & No °C', () => {
  it('Scenario M24-1: Duplicate cook recipe variants have unique recipeKey/recipeIndex and execute the exact selected variant', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20271301, catalog);

    // Give only `veg` + `flower` (no `seed`), which matches a non-first `salad` variant
    const state = {
      ...base,
      buildings: { ...base.buildings, cooker: { owned: true, level: 1 } },
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { veg: 2, flower: 2 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: state });
    const saladVariants = engine.getViewModel().studio.cook.filter((r) => r.id === 'salad');
    expect(saladVariants.length).toBeGreaterThan(2);

    // Every variant has a distinct recipeKey
    const keys = new Set(saladVariants.map((r) => r.recipeKey));
    expect(keys.size).toBe(saladVariants.length);

    // First variant (flower + seed) cannot execute; veg + flower variant CAN execute
    const firstVariant = saladVariants[0]!;
    expect(firstVariant.canExecute).toBe(false);

    const vegFlowerVariant = saladVariants.find((r) => r.canExecute)!;
    expect(vegFlowerVariant).toBeDefined();
    expect(vegFlowerVariant.recipeIndex).not.toBe(firstVariant.recipeIndex);

    const cookRes = engine.dispatch({
      type: 'COOK_RECIPE',
      outputItemId: 'salad',
      count: 1,
      recipeIndex: vegFlowerVariant.recipeIndex,
    });
    expect(cookRes.ok).toBe(true);
    expect(engine.getState().containers.bag?.items.salad).toBe(1);
    expect(engine.getState().containers.bag?.items.veg).toBe(1);
    expect(engine.getState().containers.bag?.items.flower).toBe(1);
  });

  it('Scenario M24-2: BagItemView exposes category badges & numeric stat pills; zero misleading °C in renderer-2d', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20271302, catalog);
    const state = {
      ...base,
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { water: 2, bread: 2, axe: 1, forceBelt: 1 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: state });
    const items = engine.getViewModel().bag.items;

    const water = items.find((i) => i.itemId === 'water')!;
    expect(water.categoryLabel).toBe('食材');
    expect(water.statPills.some((p) => p.label === '水分:+10' && p.tone === 'pos')).toBe(true);

    const bread = items.find((i) => i.itemId === 'bread')!;
    expect(bread.statPills.some((p) => p.label === '满腹:+15' && p.tone === 'pos')).toBe(true);

    const axe = items.find((i) => i.itemId === 'axe')!;
    expect(axe.categoryLabel).toBe('武器');
    expect(axe.statPills.some((p) => p.label.startsWith('伤害:'))).toBe(true);
    expect(axe.statPills.some((p) => p.label.startsWith('耐久:'))).toBe(true);

    const belt = items.find((i) => i.itemId === 'forceBelt')!;
    expect(belt.categoryLabel).toBe('装备');
    expect(belt.statPills.some((p) => p.label === '体力:+4/h' && p.tone === 'pos')).toBe(true);
    expect(belt.statPills.some((p) => p.label === '满腹:-2/h' && p.tone === 'neg')).toBe(true);

    // Zero °C across renderer-2d HUD, stage, and log formatter
    for (const rel of [
      'packages/plugins/renderer-2d/src/hud/Renderer2DView.tsx',
      'packages/plugins/renderer-2d/src/canvas/pixi-stage.ts',
      'packages/plugins/renderer-2d/src/hud/log-formatter.ts',
    ]) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      expect(src, `${rel} should not contain misleading °C unit`).not.toContain('°C');
    }
  });

  it('Scenario M24-3: Persistent texture cache, clean camp without top-left strip, 3-part flex workshop & refined map animation', () => {
    const stageSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'canvas', 'pixi-stage.ts'),
      'utf8'
    );
    expect(stageSrc).toContain('persistentTextureCache');
    expect(stageSrc).toContain('Promise.allSettled');
    expect(stageSrc).toContain('map_compass_ring');
    expect(stageSrc).toContain('map_loc_pin');
    expect(stageSrc).not.toContain('map_pulse_outer');
    expect(stageSrc).not.toContain('map_pulse_inner');

    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    expect(uiSrc).not.toContain("vm.camp\n                  .filter((b) => b.owned && b.role !== 'build')");
    expect(uiSrc).toContain('需{q.need}/有{q.have}');
    expect(uiSrc).toContain('需{totalNeed}/有{q.have}');
    expect(uiSrc).toContain('selectedBagItem.categoryLabel');
    expect(uiSrc).toContain('selectedBagItem.statPills');
  });
});
