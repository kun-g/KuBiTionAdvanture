import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '../../packages/content-classic/src/index.js';
import { createGameEngine } from '../../packages/application/src/index.js';
import { createInitialWorldState } from '../../packages/domain/src/index.js';

describe('M17: Right-Click Quick Item Actions & Full-Workshop Batch Crafting with Descriptions', () => {
  it('Scenario M17-1: Batch crafting 10 arrows consumes 10 wood (including bigBox) and advances exactly 1.0h, and batch cooking scales linearly', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270601, catalog);
    const prepared = {
      ...base,
      buildings: {
        ...base.buildings,
        makeTable: { owned: true, level: 1 },
        bigBox: { owned: true, level: 1 },
        cooker: { owned: true, level: 1 },
      },
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { wood: 6, meat: 2 } },
        bigBox: { capacity: 20, items: { wood: 4 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: prepared });
    const vm = engine.getViewModel();

    const arrowRec = vm.studio.make.find((r) => r.id === 'arrow');
    expect(arrowRec).toBeDefined();
    expect(arrowRec!.maxCraftable).toBe(10);
    expect(arrowRec!.desc).toContain('弓');

    const hourBefore = engine.getState().time.hour;
    const res = engine.dispatch({ type: 'CRAFT_ITEM', station: 'make', recipeId: 'arrow', count: 10 });
    expect(res.ok).toBe(true);
    const timeEv = res.events.find((e) => e.type === 'TIME_ADVANCED');
    expect(timeEv && timeEv.type === 'TIME_ADVANCED' ? timeEv.hours : -1).toBe(1);
    expect(Math.round(((engine.getState().time.hour - hourBefore + 24) % 24) * 100) / 100).toBe(1);

    const bagItems = engine.getState().containers.bag?.items ?? {};
    const boxItems = engine.getState().containers.bigBox?.items ?? {};
    expect((bagItems.wood ?? 0) + (boxItems.wood ?? 0)).toBe(0);
    expect(bagItems.arrow).toBe(10);

    // Batch cook 2× roastMeat (if meat-only recipe exists in cook recipes)
    const meatCook = engine.getViewModel().studio.cook.find((c) => c.maxCraftable >= 2);
    if (meatCook) {
      const hCookBefore = engine.getState().time.hour;
      const cookRes = engine.dispatch({ type: 'COOK_RECIPE', outputItemId: meatCook.id, count: 2 });
      expect(cookRes.ok).toBe(true);
      const expectedCookH = Math.round(meatCook.timeCostHours * 2 * 100) / 100;
      const cookTimeEv = cookRes.events.find((e) => e.type === 'TIME_ADVANCED');
      expect(cookTimeEv && cookTimeEv.type === 'TIME_ADVANCED' ? cookTimeEv.hours : -1).toBe(expectedCookH);
      expect(Math.round(((engine.getState().time.hour - hCookBefore + 24) % 24) * 100) / 100).toBe(expectedCookH);
    }
  });

  it('Scenario M17-2: Over-limit or invalid batch craft is rejected atomically without consuming items or advancing time', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270602, catalog);
    const prepared = {
      ...base,
      buildings: {
        ...base.buildings,
        makeTable: { owned: true, level: 1 },
      },
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { wood: 3 } },
        bigBox: { capacity: 20, items: {} },
      },
    };
    const engine = createGameEngine({ catalog, initialState: prepared });
    expect(engine.getViewModel().studio.make.find((r) => r.id === 'arrow')?.maxCraftable).toBe(3);

    const hourBefore = engine.getState().time.hour;
    const overRes = engine.dispatch({ type: 'CRAFT_ITEM', station: 'make', recipeId: 'arrow', count: 5 });
    expect(overRes.ok).toBe(false);
    expect(overRes.errorCode).toBe('INSUFFICIENT_MATERIALS');
    expect(engine.getState().containers.bag?.items.wood).toBe(3);
    expect(engine.getState().containers.bag?.items.arrow ?? 0).toBe(0);
    expect(engine.getState().time.hour).toBe(hourBefore);

    const zeroRes = engine.dispatch({ type: 'CRAFT_ITEM', station: 'make', recipeId: 'arrow', count: 0 });
    expect(zeroRes.ok).toBe(false);
    expect(zeroRes.errorCode).toBe('INVALID_COUNT');
    expect(engine.getState().time.hour).toBe(hourBefore);
  });

  it('Scenario M17-3: Workshop ViewModels expose item desc & maxCraftable; Bag items support right-click quick use, equip, and unequip', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270603, catalog);
    const prepared = {
      ...base,
      player: {
        ...base.player,
        vitals: { ...base.player.vitals, full: 60 },
      },
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { bread: 2, axe: 1, bow: 1 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: prepared });
    const vm = engine.getViewModel();

    // Workshop desc parity
    const bowRec = vm.studio.make.find((r) => r.id === 'bow');
    const axeRec = vm.studio.make.find((r) => r.id === 'axe');
    expect(bowRec?.desc).toContain('弓箭');
    expect(axeRec?.desc).toContain('伐木');
    expect(vm.studio.alchemy.every((r) => typeof r.desc === 'string' && typeof r.maxCraftable === 'number')).toBe(true);
    expect(vm.studio.magic.every((r) => typeof r.desc === 'string' && typeof r.maxCraftable === 'number')).toBe(true);
    expect(vm.studio.cook.every((r) => typeof r.desc === 'string' && typeof r.maxCraftable === 'number')).toBe(true);

    // Right-click target metadata on BagItemView
    const breadItem = vm.bag.items.find((i) => i.itemId === 'bread')!;
    const axeItem = vm.bag.items.find((i) => i.itemId === 'axe')!;
    expect(breadItem.canUse).toBe(true);
    expect(axeItem.canEquip).toBe(true);
    expect(axeItem.equipSlot).toBe('weapon');

    // Quick use consumable
    const useRes = engine.dispatch({ type: 'USE_ITEM', itemId: 'bread' });
    expect(useRes.ok).toBe(true);
    expect(engine.getState().containers.bag?.items.bread).toBe(1);

    // Quick equip & unequip weapon/tool
    const eqRes = engine.dispatch({ type: 'EQUIP_ITEM', itemId: 'axe' });
    expect(eqRes.ok).toBe(true);
    expect(engine.getViewModel().bag.items.find((i) => i.itemId === 'axe')?.equipped).toBe(true);

    const uneqRes = engine.dispatch({ type: 'UNEQUIP_SLOT', slot: 'weapon' });
    expect(uneqRes.ok).toBe(true);
    expect(engine.getViewModel().bag.items.find((i) => i.itemId === 'axe')?.equipped).toBe(false);

    // Renderer2DView binds onContextMenu with preventDefault and renders bottom batch bar for all 4 workshops
    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    expect(uiSrc).toContain('handleItemRightClick');
    expect(uiSrc).toContain('onContextMenu={(e) => handleItemRightClick(e, item, activeBoxId)}');
    expect(uiSrc).toContain("stationKey === 'make' || stationKey === 'cook' || stationKey === 'alchemy' || stationKey === 'magic'");
    expect(uiSrc).toContain('总消耗：');
    expect(uiSrc).toContain('总耗时：');
  });
});
