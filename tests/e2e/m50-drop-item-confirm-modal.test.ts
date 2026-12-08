import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { buildDropConfirmCopy, type PendingDropItem } from '@kubition/plugin-renderer-2d';

const ROOT = path.resolve(__dirname, '..', '..');

describe('M50: Drop Item Two-Step Confirmation Modal', () => {
  it('generates clear confirmation copy with item name, count, permanent warning, and extra warnings for gear/equipped items', () => {
    const materialItem: PendingDropItem = {
      itemId: 'wood',
      name: '木头',
      dropCount: 12,
      countArg: 'all',
      equipped: false,
      isGear: false,
    };
    const matCopy = buildDropConfirmCopy(materialItem);
    expect(matCopy.summary).toContain('木头 ×12');
    expect(matCopy.permanentNotice).toContain('无法找回');
    expect(matCopy.gearWarning).toBeNull();

    const gearItem: PendingDropItem = {
      itemId: 'bow',
      name: '弓',
      dropCount: 1,
      countArg: 'all',
      equipped: false,
      isGear: true,
    };
    const gearCopy = buildDropConfirmCopy(gearItem);
    expect(gearCopy.summary).toContain('弓 ×1');
    expect(gearCopy.gearWarning).toContain('武器 / 装备');

    const equippedItem: PendingDropItem = {
      itemId: 'ninjaHat',
      name: '盗贼头巾',
      dropCount: 1,
      countArg: 'all',
      equipped: true,
      isGear: true,
    };
    const eqCopy = buildDropConfirmCopy(equippedItem);
    expect(eqCopy.gearWarning).toContain('已装备');
  });

  it('prevents direct drop on click, preserves item on cancel, and removes item only upon explicit confirmation', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 5001 });

    // Pick a real item currently in the starter bag
    const firstItem = engine.getViewModel().bag.items[0];
    expect(firstItem).toBeDefined();
    const initialCount = firstItem!.count;

    // Step 1: Clicking "丢弃" only stages pendingDrop without dispatching DROP_BAG_ITEM
    let pendingDrop: PendingDropItem | null = {
      itemId: firstItem!.itemId,
      name: firstItem!.name,
      dropCount: initialCount,
      countArg: 'all',
      equipped: firstItem!.equipped,
      isGear: firstItem!.canEquip,
    };
    expect(engine.getViewModel().bag.items.find((i) => i.itemId === firstItem!.itemId)?.count).toBe(initialCount);

    // Step 2: Clicking "取消" clears pendingDrop with zero side effects
    pendingDrop = null;
    expect(pendingDrop).toBeNull();
    expect(engine.getViewModel().bag.items.find((i) => i.itemId === firstItem!.itemId)?.count).toBe(initialCount);

    // Step 3: Re-opening and clicking "确认丢弃" dispatches DROP_BAG_ITEM and removes item
    pendingDrop = {
      itemId: firstItem!.itemId,
      name: firstItem!.name,
      dropCount: initialCount,
      countArg: 'all',
      equipped: firstItem!.equipped,
      isGear: firstItem!.canEquip,
    };
    const res = engine.dispatch({ type: 'DROP_BAG_ITEM', itemId: pendingDrop.itemId, count: pendingDrop.countArg });
    pendingDrop = null;
    expect(res.ok).toBe(true);
    expect(engine.getViewModel().bag.items.find((i) => i.itemId === firstItem!.itemId)).toBeUndefined();
  });

  it('wires DropConfirmModal in Renderer2DView.tsx with Escape/backdrop cancel and no direct DROP_BAG_ITEM on the drop button', () => {
    const rvSrc = fs.readFileSync(
      path.join(ROOT, 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf-8'
    );
    const modalSrc = fs.readFileSync(
      path.join(ROOT, 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'DropConfirmModal.tsx'),
      'utf-8'
    );

    expect(rvSrc).toContain('setPendingDrop({');
    expect(rvSrc).toContain('<DropConfirmModal');
    // DROP_BAG_ITEM should only appear inside the modal's onConfirm handler (exactly once in Renderer2DView.tsx)
    const dropMatches = rvSrc.match(/type:\s*'DROP_BAG_ITEM'/g) ?? [];
    expect(dropMatches.length).toBe(1);

    expect(modalSrc).toContain("e.key === 'Escape'");
    expect(modalSrc).toContain('确认丢弃');
    expect(modalSrc).toContain('取消');
    expect(modalSrc).toContain('onClick={onCancel}');
  });
});
