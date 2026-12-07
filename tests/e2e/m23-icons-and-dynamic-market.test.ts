import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '../../packages/content-classic/src/index.js';
import { createGameEngine } from '../../packages/application/src/index.js';
import {
  advanceTime,
  computeTradeMaxStock,
  createInitialWorldState,
} from '../../packages/domain/src/index.js';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

const ALL_28_ICON_IDS = [
  'axe', 'water', 'bread', 'wood', 'wing', 'feather', 'seed', 'meat', 'fruit', 'bark', 'herb', 'iron',
  'bow', 'arrow', 'saltpeter', 'pickaxe', 'part', 'cirrus', 'wheat', 'gold',
  'gem', 'security', 'knife', 'shortSword', 'shovel', 'hay', 'paper', 'powder',
] as const;

describe('M23: Bag Corner Badge Polish, 28 Item Icons & Dynamic Visiting Market Queue', () => {
  it('Scenario M23-1: All 28 item icons resolve non-empty URLs & exist on disk; bag cells hide ×1 and dock badge at cell corner', () => {
    const manifest = createClassicArtManifest();
    const publicDir = path.join(process.cwd(), 'apps', 'web', 'public');
    for (const id of ALL_28_ICON_IDS) {
      const url = manifest.resolveItemIcon(id);
      expect(url, `missing icon mapping for ${id}`).toBeTruthy();
      const diskPath = path.join(publicDir, url!.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `missing icon file on disk: ${diskPath}`).toBe(true);
    }

    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    const cssSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'styles.ts'),
      'utf8'
    );
    expect(uiSrc).toContain('{item.count > 1 && <span className="kr2d-bag-count">×{item.count}</span>}');
    expect(cssSrc).toContain('right: 3px;');
    expect(cssSrc).toContain('bottom: 5px;');
  });

  it('Scenario M23-2: Market displays dynamic visiting subset (2-4 merchants), departs immediately after deal, and rotates next day', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20271201, catalog);
    const unlocked = {
      ...base,
      time: { day: 30, hour: 10 },
      events: { ...base.events, trade: { experienced: true } },
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { security: 10, wood: 20 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: unlocked });
    const initialMerchants = engine.getViewModel().market.trades;

    // Dynamic subset of 2-4 visiting merchants (not all 13+ merchants at once)
    expect(initialMerchants.length).toBeGreaterThanOrEqual(2);
    expect(initialMerchants.length).toBeLessThanOrEqual(4);

    // Execute a barter trade with the first visiting merchant -> merchant departs immediately
    const target = initialMerchants[0]!;
    const dealRes = engine.dispatch({
      type: 'EXECUTE_BARTER',
      tradeId: target.tradeId,
      count: 1,
      offerItems: { security: 5 },
    });
    expect(dealRes.ok).toBe(true);
    const afterDeal = engine.getViewModel().market.trades;
    expect(afterDeal.length).toBe(initialMerchants.length - 1);
    expect(afterDeal.some((m) => m.tradeId === target.tradeId)).toBe(false);

    // Empty queue rolls new arriving merchants on next day
    const emptyQueueState = { ...engine.getState(), activeMarketMerchants: [] as const };
    const nextDay = advanceTime(emptyQueueState, 24, catalog);
    expect((nextDay.nextState.activeMarketMerchants ?? []).length).toBeGreaterThan(0);
  });

  it('Scenario M23-3: Trade max stock scales by beaconMax & seller formula and batch offer covers all priced bag items', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20271202, catalog);

    expect(computeTradeMaxStock(100, base, catalog)).toBe(100);

    const withBeacon = { ...base, player: { ...base.player, skills: { beaconMax_1: 1 } } };
    expect(computeTradeMaxStock(100, withBeacon, catalog)).toBe(150);

    const withBeaconAndSeller = { ...base, player: { ...base.player, skills: { beaconMax_1: 1, seller: 1 } } };
    expect(computeTradeMaxStock(100, withBeaconAndSeller, catalog)).toBe(300);

    // All priced bag items (materials, food, ammo, coupons) expose tradeValue > 0
    const richBag = {
      ...base,
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { wood: 10, flowerBunch: 2, breakSword: 1, security: 2 } },
      },
    };
    const eng = createGameEngine({ catalog, initialState: richBag });
    const pricedIds = eng.getViewModel().bag.items.filter((i) => i.tradeValue > 0).map((i) => i.itemId);
    expect(pricedIds).toEqual(expect.arrayContaining(['wood', 'flowerBunch', 'breakSword', 'security']));

    // UI contains batch offer buttons (+1 / +10 / 全放 / -1) and empty-queue prompt
    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    expect(uiSrc).toContain('今日暂无商队来访，次日再来查看');
    expect(uiSrc).toContain('+10');
    expect(uiSrc).toContain('全放');
  });
});
