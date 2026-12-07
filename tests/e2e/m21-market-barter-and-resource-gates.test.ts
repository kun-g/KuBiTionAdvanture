import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '../../packages/content-classic/src/index.js';
import { createGameEngine } from '../../packages/application/src/index.js';
import {
  createInitialWorldState,
  evaluateBarterOffer,
} from '../../packages/domain/src/index.js';

describe('M21: Resource Event Gates, Full-Stop Regen, Clean Right Sidebar, Market Barter & Chinese Modal Gifts', () => {
  it('Scenario M21-1: resource.event hides & blocks locked resources (town gold/gem need denBox) and full resources display 停止', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20271001, catalog);

    // 1. In town without denBox -> gold & gem hidden and blocked
    const inTownLocked = {
      ...base,
      scene: { current: 'place' as const, placeId: 'town', activeEventId: null },
      containers: { ...base.containers, bag: { capacity: 12, items: { pickaxe: 1 } } },
    };
    const engLocked = createGameEngine({ catalog, initialState: inTownLocked });
    const lockedIds = engLocked.getViewModel().placeResources.map((r) => r.resourceId);
    expect(lockedIds).not.toContain('gold');
    expect(lockedIds).not.toContain('gem');

    const gatherBlocked = engLocked.dispatch({
      type: 'COLLECT_RESOURCE',
      placeId: 'town',
      resourceId: 'gold',
      times: 1,
    });
    expect(gatherBlocked.ok).toBe(false);
    expect(gatherBlocked.errorCode).toBe('RESOURCE_EVENT_LOCKED');

    // 2. With denBox experienced -> gold & gem appear in town
    const inTownUnlocked = {
      ...inTownLocked,
      events: { ...inTownLocked.events, denBox: { experienced: true } },
    };
    const engUnlocked = createGameEngine({ catalog, initialState: inTownUnlocked });
    const unlockedIds = engUnlocked.getViewModel().placeResources.map((r) => r.resourceId);
    expect(unlockedIds).toContain('gold');
    expect(unlockedIds).toContain('gem');

    // 3. Full resource shows '停止', non-full growing resource shows non-'停止'
    const inForest = {
      ...base,
      scene: { current: 'place' as const, placeId: 'forest', activeEventId: null },
      containers: { ...base.containers, bag: { capacity: 12, items: { axe: 1 } } },
    };
    const engForest = createGameEngine({ catalog, initialState: inForest });
    const treeFull = engForest.getViewModel().placeResources.find((r) => r.resourceId === 'tree')!;
    expect(treeFull.remaining).toBe(treeFull.cap);
    expect(treeFull.regen.label).toBe('停止');

    expect(engForest.dispatch({ type: 'COLLECT_RESOURCE', placeId: 'forest', resourceId: 'tree', times: 1 }).ok).toBe(true);
    const treeAfter = engForest.getViewModel().placeResources.find((r) => r.resourceId === 'tree')!;
    expect(treeAfter.remaining).toBeLessThan(treeAfter.cap);
    expect(treeAfter.regen.label).not.toBe('停止');
  });

  it('Scenario M21-2: Redundant right-sidebar 城镇/设施 tab and fabricated town plaza action are completely removed', () => {
    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    const vmSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'application', 'src', 'view-model.ts'),
      'utf8'
    );
    expect(uiSrc).not.toContain('城镇/设施');
    expect(vmSrc).not.toContain('造访城镇广场');
    expect(vmSrc).not.toContain('当前城镇声望');
  });

  it('Scenario M21-3: Market unlocks after trade event, values security=30 & normal items at 0.75x, and executes atomic barter', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20271002, catalog);

    // 1. Locked before trade event
    const engBefore = createGameEngine({ catalog, initialState: base });
    expect(engBefore.getViewModel().market.unlocked).toBe(false);

    // 2. Unlocked after trade event
    const unlockedState = {
      ...base,
      time: { day: 30, hour: 10 },
      events: { ...base.events, trade: { experienced: true } },
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { security: 2, wood: 10 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: unlockedState });
    const vm = engine.getViewModel();
    expect(vm.market.unlocked).toBe(true);
    expect(vm.market.trades.length).toBeGreaterThan(0);

    // Check BagItemView tradeValue: security = 30 (full), wood (value 3) = 2.25 (0.75x)
    const secBag = vm.bag.items.find((i) => i.itemId === 'security')!;
    const woodBag = vm.bag.items.find((i) => i.itemId === 'wood')!;
    expect(secBag.tradeValue).toBe(30);
    expect(woodBag.tradeValue).toBe(2.25);

    // Pick a ware with unit value <= 30 and stock >= 1
    const affordable = vm.market.trades.find((t) => t.giveItemValue <= 30 && t.stock >= 1)!;
    expect(affordable).toBeDefined();

    // Insufficient offer rejected
    const badEval = evaluateBarterOffer(engine.getState(), affordable.tradeId, 1, {}, catalog);
    expect(badEval.canExecute).toBe(false);
    const badRes = engine.dispatch({ type: 'EXECUTE_BARTER', tradeId: affordable.tradeId, count: 1, offerItems: {} });
    expect(badRes.ok).toBe(false);

    // Sufficient offer with 1 security coupon (value 30) succeeds atomically
    const goodEval = evaluateBarterOffer(engine.getState(), affordable.tradeId, 1, { security: 1 }, catalog);
    expect(goodEval.offerValue).toBe(30);
    expect(goodEval.canExecute).toBe(true);

    const stockBefore = affordable.stock;
    const goodRes = engine.dispatch({
      type: 'EXECUTE_BARTER',
      tradeId: affordable.tradeId,
      count: 1,
      offerItems: { security: 1 },
    });
    expect(goodRes.ok).toBe(true);
    expect(engine.getState().containers.bag?.items.security).toBe(1);
    expect(engine.getState().containers.bag?.items[affordable.giveItemId]).toBeGreaterThanOrEqual(1);
    expect(engine.getViewModel().market.trades.find((t) => t.tradeId === affordable.tradeId)?.stock).toBe(stockBefore - 1);
  });

  it('Scenario M21-4: NPC event modal gifts resolve Chinese names and World Map + UI wire golden 集市 barter sub-view', () => {
    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    expect(uiSrc).toContain('vm.nameLookup[k] ?? k');
    expect(uiSrc).toContain('银溪集市 · 以物易物');
    expect(uiSrc).toContain('我方出价总值');
    expect(uiSrc).toContain('换取货品总值');
    expect(uiSrc).toContain('清空出价');

    const stageSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'canvas', 'pixi-stage.ts'),
      'utf8'
    );
    expect(stageSrc).toContain("drawNode('__market__', '集市'");
  });
});
