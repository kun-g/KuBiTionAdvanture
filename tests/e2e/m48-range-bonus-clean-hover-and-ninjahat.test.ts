import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  computeRangeBonus,
  computeSingleWeaponDamage,
  createInitialWorldState,
  createSeededRng,
  equipItem,
  resolveCombatAction,
  startCombat,
  type WorldState,
} from '@kubition/domain';
import { projectViewModel } from '@kubition/application';

const ROOT = path.resolve(__dirname, '..', '..');

describe('M48: Equipment agileInc Range Bonus, Clean Building Hover & ninjaHat Icon', () => {
  const catalog = createClassicCatalog();

  it('sums all equipped agileInc bonuses + agile skill in both Character Sheet stats.rangeBonus and combat effectiveRange', () => {
    const base = createInitialWorldState(4801, catalog);
    const withGearInBag: WorldState = {
      ...base,
      player: {
        ...base.player,
        skills: { ...base.player.skills, agile: 2 },
      },
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: { ...base.containers.bag!.items, ninjaHat: 1, ninjaShoe: 1 },
        },
      },
    };

    // Before equipping: only agile skill Lv.2 (+2)
    expect(computeRangeBonus(withGearInBag, catalog)).toBe(2);
    expect(projectViewModel(withGearInBag, catalog).character.stats.rangeBonus).toBe(2);
    const dmgBefore = computeSingleWeaponDamage(withGearInBag, null, catalog);

    // Equip ninjaHat (+4) and ninjaShoe (+4) -> total rangeBonus = 2 + 4 + 4 = 10
    const eq1 = equipItem(withGearInBag, 'ninjaHat', catalog);
    expect(eq1.ok).toBe(true);
    const eq2 = equipItem(eq1.nextState, 'ninjaShoe', catalog);
    expect(eq2.ok).toBe(true);

    expect(computeRangeBonus(eq2.nextState, catalog)).toBe(10);
    const vmAfter = projectViewModel(eq2.nextState, catalog);
    expect(vmAfter.character.stats.rangeBonus).toBe(10);

    const dmgAfter = computeSingleWeaponDamage(eq2.nextState, null, catalog);
    expect(dmgAfter.range).toBe(dmgBefore.range + 8);

    // Verify actual combat resolution uses equipped agileInc range (hits monster from distance = dmgAfter.range without closing in)
    const rng = createSeededRng(4802);
    const combatStart = startCombat(eq2.nextState, 'wolf', catalog, rng).nextState;
    const atMaxRange: WorldState = {
      ...combatStart,
      battle: { ...combatStart.battle, distance: dmgAfter.range, monsterHp: 200 },
    };
    const atk = resolveCombatAction(atMaxRange, 'attack', catalog, rng);
    expect(atk.ok).toBe(true);
    // Player should hit directly without needing a COMBAT_MOVED step
    expect(atk.events.some((e) => e.type === 'COMBAT_HIT' && e.actor === 'player')).toBe(true);
    expect(atk.events.some((e) => e.type === 'COMBAT_MOVED' && e.actor === 'player')).toBe(false);
  });

  it('removes jagged yellow hoverOutlineSp from built buildings and uses clean brighten + 1.02x scale + warm-gold nameplate', () => {
    const stageSrc = fs.readFileSync(
      path.join(ROOT, 'packages', 'plugins', 'renderer-2d', 'src', 'canvas', 'pixi-stage.ts'),
      'utf-8'
    );
    expect(stageSrc).not.toContain('hoverOutlineSp');
    expect(stageSrc).not.toContain('hoverOutlineTex');
    expect(stageSrc).toContain('node.scale.set(1.02)');
    expect(stageSrc).toContain('drawNameplate(true)');
    expect(stageSrc).toContain('drawNameplate(false)');
    expect(stageSrc).toContain('0xf6c86e');
  });

  it('installs ninjaHat.png on disk and binds ninjaHat in classic-manifest.ts', () => {
    const iconPath = path.join(ROOT, 'apps', 'web', 'public', 'assets', 'icons', 'ninjaHat.png');
    expect(fs.existsSync(iconPath)).toBe(true);
    expect(fs.statSync(iconPath).size).toBeGreaterThan(500);

    const manifestSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'assets', 'classic-manifest.ts'),
      'utf-8'
    );
    expect(manifestSrc).toContain("ninjaHat: '/assets/icons/ninjaHat.png'");
  });
});
