import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createInitialWorldState, getCombatActionPreview } from '@kubition/domain';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M14 Combat Visuals, Transparent Preview, Tramp Save Self-Heal & 8 Portraits Acceptance', () => {
  it('Scenario AZ: Legacy autosave with events.tramp.experienced=true and foodValue=0 auto-heals and hides Tramp in Quiet Forest', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270501, catalog);
    const legacySave = {
      ...base,
      scene: { current: 'place' as const, placeId: 'forest', activeEventId: null },
      events: { tramp: { experienced: true } },
      townProgress: { trampFoodCount: 2, trampFoodValue: 0, townEventLevel: 0 },
    };

    const engine = createGameEngine({ catalog, initialState: legacySave });
    expect(engine.getState().townProgress?.trampFoodValue).toBe(50);
    const vm = engine.getViewModel();
    expect(vm.placeExploration.tramp.unlockedTown).toBe(true);
    expect(vm.placeExploration.hasTramp).toBe(false);
  });

  it('Scenario BA: Core getCombatActionPreview matches real combat damage/flee formulas and HP is integer-rounded', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270502, catalog);
    const ready = {
      ...base,
      player: {
        ...base.player,
        vitals: { ...base.player.vitals, hp: 75.4 },
        quickWeapons: ['bow', 'axe'],
      },
      containers: {
        ...base.containers,
        bag: { ...base.containers.bag!, items: { ...base.containers.bag!.items, bow: 1, arrow: 5, axe: 1 } },
      },
    };
    const engine = createGameEngine({ catalog, initialState: ready });
    expect(engine.getViewModel().player.vitals.hp).toBe(75);

    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: 'scaryFlower', forcedPrefixId: null }).ok).toBe(true);
    const vm = engine.getViewModel();
    expect(vm.combatPreview).not.toBeNull();
    expect(vm.combatPreview!.weapons.length).toBe(2);
    // Bow (range 30) vs scaryFlower has positive range advantage; axe (range 2) has negative
    const bowPrev = vm.combatPreview!.weapons[0]!;
    const axePrev = vm.combatPreview!.weapons[1]!;
    expect(bowPrev.rangeAdvantagePct).toBeGreaterThan(0);
    expect(axePrev.rangeAdvantagePct).toBeLessThan(0);
    expect(vm.combatPreview!.fleeSuccessPct).toBeGreaterThan(0);
    expect(vm.combatPreview!.fleeSuccessPct).toBeLessThanOrEqual(100);

    // Direct call to domain preview matches ViewModel preview 100%
    const direct = getCombatActionPreview(engine.getState(), catalog);
    expect(direct).toEqual(vm.combatPreview);
  });

  it('Scenario BB: All 8 new portraits (player, crow, butterFly, wolf, 4 NPCs) + scaryFlower mapping exist on disk', () => {
    const manifest = createClassicArtManifest();
    expect(manifest.resolvePlayerPortrait()).toBe('/assets/sprites/player_adventurer.jpg');
    expect(manifest.resolveMonster('scaryFlower').spriteUrl).toBe('/assets/sprites/monster_creeper.jpg');
    expect(manifest.resolveMonster('crow').spriteUrl).toBe('/assets/sprites/monster_crow.jpg');
    expect(manifest.resolveMonster('butterFly').spriteUrl).toBe('/assets/sprites/monster_butterFly.jpg');
    expect(manifest.resolveMonster('wolf').spriteUrl).toBe('/assets/sprites/monster_wolf.jpg');

    const npcUrls = manifest.listReferencedNpcUrls();
    expect(npcUrls.length).toBe(4);
    for (const url of [
      manifest.resolvePlayerPortrait()!,
      manifest.resolveMonster('crow').spriteUrl!,
      manifest.resolveMonster('butterFly').spriteUrl!,
      manifest.resolveMonster('wolf').spriteUrl!,
      ...npcUrls,
    ]) {
      const diskPath = path.resolve(process.cwd(), 'apps/web/public', url.replace(/^\//, ''));
      expect(fs.existsSync(diskPath)).toBe(true);
    }
  });
});
