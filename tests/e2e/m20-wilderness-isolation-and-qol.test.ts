import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '../../packages/content-classic/src/index.js';
import { createGameEngine } from '../../packages/application/src/index.js';
import {
  createInitialWorldState,
  getCombatActionPreview,
  hasRequiredItems,
} from '../../packages/domain/src/index.js';
import { formatEventLog } from '../../packages/plugins/renderer-2d/src/index.js';

describe('M20: World Map FX, 100% Chinese Logs, Wilderness BigBox Isolation, Batch Storage & Bag-First Gifts', () => {
  it('Scenario M20-1: Wilderness strictly isolates bag from bigBox (combat ammo, tools, quests) & combat preview shows bag-only ammo', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270901, catalog);
    const wildState = {
      ...base,
      scene: { current: 'place' as const, placeId: 'forest', activeEventId: null },
      buildings: { ...base.buildings, bigBox: { owned: true, level: 1 } },
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { bow: 1 } },
        bigBox: { capacity: 20, items: { arrow: 20, axe: 1, paper: 5, sword: 1 } },
      },
      player: {
        ...base.player,
        equip: { ...base.player.equip, hand: 'bow' },
      },
    };
    const engine = createGameEngine({ catalog, initialState: wildState });

    // 1. Wilderness cannot see bigBox items for ammo, tools, or quest deliveries
    expect(hasRequiredItems(engine.getState(), { arrow: 1 })).toBe(false);
    expect(hasRequiredItems(engine.getState(), { axe: 1 })).toBe(false);
    expect(hasRequiredItems(engine.getState(), { paper: 2 })).toBe(false);

    // 2. Chopping tree fails with MISSING_TOOL even though axe is in camp bigBox
    const chopRes = engine.dispatch({ type: 'COLLECT_RESOURCE', placeId: 'forest', resourceId: 'tree', times: 1 });
    expect(chopRes.ok).toBe(false);
    expect(chopRes.errorCode).toBe('MISSING_TOOL');

    // 3. quickWeapons dropdown only contains bag weapons (bow), NOT bigBox weapons (sword)
    const qwIds = engine.getViewModel().quickWeapons.map((w) => w.itemId);
    expect(qwIds).toContain('bow');
    expect(qwIds).not.toContain('sword');

    // 4. Combat in forest with bow: ammoHave is 0 (bigBox 20 arrows ignored!), canAttack=false
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: 'rabbit' }).ok).toBe(true);
    const previewNoAmmo = getCombatActionPreview(engine.getState(), catalog, ['bow']);
    expect(previewNoAmmo.weapons[0]!.ammoLabel).toBe('箭');
    expect(previewNoAmmo.weapons[0]!.ammoNeed).toBe(1);
    expect(previewNoAmmo.weapons[0]!.ammoHave).toBe(0);
    expect(previewNoAmmo.weapons[0]!.canAttack).toBe(false);

    // Attacking with bow fails and bigBox arrows remain untouched at 20
    const atkFail = engine.dispatch({ type: 'COMBAT_ACTION', action: 'attack', weaponId: 'bow' });
    expect(atkFail.ok).toBe(false);
    expect(engine.getState().containers.bigBox?.items.arrow).toBe(20);

    // 5. Adding 12 arrows to bag enables attack & displays ammoHave = 12
    const stWithArrows = engine.getState();
    engine.loadState({
      ...stWithArrows,
      containers: {
        ...stWithArrows.containers,
        bag: { capacity: 12, items: { bow: 1, arrow: 12 } },
      },
    });
    const previewWithAmmo = getCombatActionPreview(engine.getState(), catalog, ['bow']);
    expect(previewWithAmmo.weapons[0]!.ammoHave).toBe(12);
    expect(previewWithAmmo.weapons[0]!.canAttack).toBe(true);
  });

  it('Scenario M20-2: formatEventLog translates all items, buildings, sciences & reasons to Chinese with zero raw English ID leakage', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20270902 });
    const lookup = engine.getViewModel().nameLookup;

    const samples = [
      { ev: { type: 'ITEM_CONSUMED' as const, boxId: 'bag', itemId: 'fruit', count: 1 }, expectIn: '浆果', forbid: 'fruit' },
      { ev: { type: 'ITEM_GAINED' as const, boxId: 'bag', itemId: 'wood', count: 5 }, expectIn: '木头', forbid: 'wood' },
      { ev: { type: 'ITEMS_TRANSFERRED' as const, fromBox: 'bag' as const, toBox: 'bigBox' as const, itemId: 'iron', count: 3 }, expectIn: '铁', forbid: 'iron' },
      { ev: { type: 'BUILDING_CHANGED' as const, buildingId: 'scienceTable', newLevel: 1 }, expectIn: '科研', forbid: 'scienceTable' },
      { ev: { type: 'SCIENCE_UNLOCKED' as const, scienceId: 'heatedBed' }, expectIn: '火炕', forbid: 'heatedBed' },
      { ev: { type: 'GROUND_LOOT_ADDED' as const, items: { bark: 2 } }, expectIn: '树皮', forbid: 'bark' },
      { ev: { type: 'TRADE_EXECUTED' as const, tradeId: 't1', giveItemId: 'bread', giveCount: 2, payItemId: 'gold', payCount: 4 }, expectIn: '面包', forbid: 'bread' },
      { ev: { type: 'ACTION_REJECTED' as const, commandType: 'CRAFT_ITEM', reasonCode: 'INSUFFICIENT_MATERIALS' }, expectIn: '材料不足', forbid: 'INSUFFICIENT_MATERIALS' },
    ];

    for (const s of samples) {
      const log = formatEventLog(s.ev, lookup);
      expect(log).not.toBeNull();
      expect(log!.text).toContain(s.expectIn);
      expect(log!.text).not.toContain(s.forbid);
    }
  });

  it('Scenario M20-3: NPC gifts & quest rewards go directly to bag when space exists and spill to groundLoot only when bag is full', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270903, catalog);

    // 1. Bag has free slots -> miner pickaxe & trade security coupons enter bag directly
    const inTownOpenBag = {
      ...base,
      scene: { current: 'place' as const, placeId: 'town', activeEventId: null },
      containers: { ...base.containers, bag: { capacity: 12, items: { wood: 1 } } },
    };
    const eng1 = createGameEngine({ catalog, initialState: inTownOpenBag });
    expect(eng1.dispatch({ type: 'RESOLVE_EVENT', eventId: 'miner' }).ok).toBe(true);
    expect(eng1.getState().containers.bag?.items.pickaxe).toBe(1);
    expect(eng1.getState().groundLoot?.pickaxe ?? 0).toBe(0);

    expect(eng1.dispatch({ type: 'RESOLVE_EVENT', eventId: 'trade' }).ok).toBe(true);
    expect(eng1.getState().containers.bag?.items.security).toBe(2);
    expect(eng1.getState().groundLoot?.security ?? 0).toBe(0);

    // 2. Bag is completely full (12 distinct items, no pickaxe) -> miner pickaxe overflows to groundLoot
    const fullBagItems: Record<string, number> = {
      wood: 1, bark: 1, hay: 1, seed: 1, fruit: 1, herb: 1,
      meat: 1, water: 1, bread: 1, iron: 1, feather: 1, wing: 1,
    };
    const inTownFullBag = {
      ...base,
      scene: { current: 'place' as const, placeId: 'town', activeEventId: null },
      containers: { ...base.containers, bag: { capacity: 12, items: fullBagItems } },
    };
    const eng2 = createGameEngine({ catalog, initialState: inTownFullBag });
    expect(eng2.dispatch({ type: 'RESOLVE_EVENT', eventId: 'miner' }).ok).toBe(true);
    expect(eng2.getState().containers.bag?.items.pickaxe ?? 0).toBe(0);
    expect(eng2.getState().groundLoot?.pickaxe).toBe(1);
  });

  it('Scenario M20-4: BigBox supports bidirectional batch transfer & PixiJS world map animates active location + hover routes', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270904, catalog);
    const atHome = {
      ...base,
      buildings: { ...base.buildings, bigBox: { owned: true, level: 1 } },
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { wood: 15 } },
        bigBox: { capacity: 20, items: { iron: 18 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: atHome });

    // Batch retrieve all iron from bigBox -> bag
    expect(
      engine.dispatch({ type: 'TRANSFER_ITEM', fromBox: 'bigBox', toBox: 'bag', itemId: 'iron', count: 'all' }).ok
    ).toBe(true);
    expect(engine.getState().containers.bag?.items.iron).toBe(18);
    expect(engine.getState().containers.bigBox?.items.iron ?? 0).toBe(0);

    // Batch store all wood from bag -> bigBox
    expect(
      engine.dispatch({ type: 'TRANSFER_ITEM', fromBox: 'bag', toBox: 'bigBox', itemId: 'wood', count: 'all' }).ok
    ).toBe(true);
    expect(engine.getState().containers.bigBox?.items.wood).toBe(15);
    expect(engine.getState().containers.bag?.items.wood ?? 0).toBe(0);

    // Verify PixiJS map animation hooks & Renderer2DView UI wiring
    const stageSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'canvas', 'pixi-stage.ts'),
      'utf8'
    );
    expect(stageSrc).toContain('map_pulse_outer');
    expect(stageSrc).toContain('map_pulse_inner');
    expect(stageSrc).toContain('map_compass_ring');
    expect(stageSrc).toContain('map_hover_route');

    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    expect(uiSrc).toContain('全取');
    expect(uiSrc).toContain('w.ammoLabel');
  });
});
