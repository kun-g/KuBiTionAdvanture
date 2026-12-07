import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGameEngine, getResourceTierLabel, getSeasonLabel } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { computeSingleWeaponDamage } from '@kubition/domain';

describe('M38: Zero Residual Hardcoding Audit (Renderer IDs, i18n Consolidation, Balance Fallbacks & noWeapon)', () => {
  it('1. Renderer2D has zero hardcoded "town"/"tramp" IDs or duplicate SEASON_LABELS, and ViewModel exposes anchorPlaceId & tramp portrait metadata', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 38 });
    const vm = engine.getViewModel();

    expect(vm.market.anchorPlaceId).toBe(catalog.initialLoadout.tradePlaceId);
    expect(vm.placeExploration.tramp.eventId).toBe(catalog.initialLoadout.trampEventId);
    expect(vm.placeExploration.tramp.npcPortraitId).toBe(catalog.initialLoadout.trampEventId);

    const stageSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/plugins/renderer-2d/src/canvas/pixi-stage.ts'),
      'utf8'
    );
    const hudSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/plugins/renderer-2d/src/hud/Renderer2DView.tsx'),
      'utf8'
    );
    const logSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/plugins/renderer-2d/src/hud/log-formatter.ts'),
      'utf8'
    );

    expect(stageSrc).not.toMatch(/['"]town['"]/);
    expect(stageSrc).toContain('vm.market.anchorPlaceId');
    expect(hudSrc).not.toMatch(/['"]tramp['"]/);
    expect(hudSrc).not.toContain('SEASON_LABELS');
    expect(logSrc).not.toContain('SEASON_LABELS');
  });

  it('2. Resource abundance tiers and season labels are unified in @kubition/application i18n dictionary', () => {
    expect(getSeasonLabel('spring')).toBe('春');
    expect(getSeasonLabel('summer')).toBe('夏');
    expect(getSeasonLabel('autumn')).toBe('秋');
    expect(getSeasonLabel('winter')).toBe('冬');

    expect([0, 1, 2, 3, 4].map((i) => getResourceTierLabel(i))).toEqual([
      '很少',
      '较少',
      '一般',
      '较多',
      '大量',
    ]);

    const vmSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/application/src/view-model.ts'),
      'utf8'
    );
    expect(vmSrc).not.toContain("['很少'");
  });

  it('3. Unarmed combat strictly reads noWeapon (damage=4, range=0) and balance.json declares all fallback constants', () => {
    const catalog = createClassicCatalog();
    const noWeapon = catalog.getItem('noWeapon')!;
    expect(noWeapon).toBeDefined();
    expect(noWeapon.damage).toBe(4);
    expect(noWeapon.range).toBe(0);

    // Verify balance.json declares all converged fallback constants
    expect(catalog.balance.DEFAULT_BUILD_TIME).toBe(4);
    expect(catalog.balance.DEFAULT_CRAFT_TIME).toBe(1);
    expect(catalog.balance.DEFAULT_SCIENCE_TIME).toBe(2);
    expect(catalog.balance.DEFAULT_TRAVEL_TIME).toBe(1);
    expect(catalog.balance.DEFAULT_EQUIP_DURABLE).toBe(30);
    expect(catalog.balance.DEFAULT_TRAP_CHANCE).toBe(0.2);
    expect(catalog.balance.FLEE_CHASE_CAP).toBe(0.75);
    expect(catalog.balance.DEFAULT_MONSTER_RANGE).toBe(10);
    expect(catalog.balance.DEFAULT_THROW_DAMAGE).toBe(20);
    expect(catalog.balance.DEFAULT_UNARMED_DAMAGE).toBe(4);
    expect(catalog.balance.DEFAULT_UNARMED_RANGE).toBe(0);

    // Verify unarmed combat preview uses noWeapon damage=4, range=0 instead of magic 12/5
    const engine = createGameEngine({ catalog, seed: 38 });
    const base = engine.getState();
    const unarmedState = {
      ...base,
      player: {
        ...base.player,
        equip: { ...base.player.equip, hand: null },
        skills: {},
      },
      battle: {
        active: true,
        prefixId: null,
        monsterId: 'rabbit',
        monsterName: '兔子',
        monsterHp: 20,
        monsterMaxHp: 20,
        monsterDamage: 1,
        monsterRange: 5,
        distance: 5,
        turn: 1,
        chaseChance: 0,
      },
    };
    const res = computeSingleWeaponDamage(unarmedState, null, catalog);
    expect(res.damage).toBe(noWeapon.damage);
    expect(res.range).toBe(noWeapon.range);

    const combatSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/domain/src/rules/combat.ts'),
      'utf8'
    );
    expect(combatSrc).not.toMatch(/damage\s*\?\?\s*12\b/);
    expect(combatSrc).not.toMatch(/range\s*\?\?\s*5\b/);
  });
});
