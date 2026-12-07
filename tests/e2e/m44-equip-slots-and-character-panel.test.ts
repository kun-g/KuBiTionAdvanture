import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { normalizeWorldState } from '@kubition/domain';
import { formatEventLog } from '../../packages/plugins/renderer-2d/src/hud/log-formatter.js';

describe('M44: 6-Slot Equipment Separation, Legacy Save Migration, Character Panel & Skill Book Log', () => {
  it('1. Equipping weapon + head + body + hand + foot + neck occupies 6 independent slots simultaneously without overwriting each other', () => {
    const catalog = createClassicCatalog();
    const allIds = catalog.listItemIds();
    const headId = allIds.find((id) => catalog.getItem(id)?.equipType === 'head')!;
    const bodyId = allIds.find((id) => catalog.getItem(id)?.equipType === 'body')!;
    const handId = allIds.find((id) => catalog.getItem(id)?.equipType === 'hand')!;
    const footId = allIds.find((id) => catalog.getItem(id)?.equipType === 'foot')!;
    const neckId = allIds.find((id) => catalog.getItem(id)?.equipType === 'neck')!;
    const weaponId = 'bow';

    expect(headId && bodyId && handId && footId && neckId).toBeTruthy();

    const engine = createGameEngine({ catalog, seed: 44 });
    const base = engine.getState();
    engine.loadState({
      ...base,
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: {
            [weaponId]: 1,
            [headId]: 1,
            [bodyId]: 1,
            [handId]: 1,
            [footId]: 1,
            [neckId]: 1,
          },
        },
      },
    });

    for (const id of [weaponId, headId, bodyId, handId, footId, neckId]) {
      expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: id }).ok).toBe(true);
    }

    const eq = engine.getState().player.equip;
    expect(eq.weapon).toBe(weaponId);
    expect(eq.head).toBe(headId);
    expect(eq.body).toBe(bodyId);
    expect(eq.hand).toBe(handId);
    expect(eq.foot).toBe(footId);
    expect(eq.neck).toBe(neckId);

    // Unequipping hand leaves weapon and neck intact
    expect(engine.dispatch({ type: 'UNEQUIP_SLOT', slot: 'hand' }).ok).toBe(true);
    expect(engine.getState().player.equip.hand).toBeNull();
    expect(engine.getState().player.equip.weapon).toBe(weaponId);
    expect(engine.getState().player.equip.neck).toBe(neckId);
  });

  it('2. normalizeWorldState migrates legacy 4-slot equip.hand weapon or neck accessory into weapon/neck slots', () => {
    const catalog = createClassicCatalog();
    const neckId = catalog.listItemIds().find((id) => catalog.getItem(id)?.equipType === 'neck')!;
    const engine = createGameEngine({ catalog, seed: 44 });
    const base = engine.getState();

    // Legacy save with weapon in equip.hand (no weapon/neck keys)
    const legacyWeaponSave = {
      ...base,
      player: {
        ...base.player,
        equip: { head: null, body: null, hand: 'bow', foot: null } as unknown as typeof base.player.equip,
      },
    };
    const healedWeapon = normalizeWorldState(legacyWeaponSave, catalog);
    expect(healedWeapon.player.equip.weapon).toBe('bow');
    expect(healedWeapon.player.equip.hand).toBeNull();
    expect(healedWeapon.player.equip.neck).toBeNull();

    // Legacy save with neck accessory in equip.hand
    const legacyNeckSave = {
      ...base,
      player: {
        ...base.player,
        equip: { head: null, body: null, hand: neckId, foot: null } as unknown as typeof base.player.equip,
      },
    };
    const healedNeck = normalizeWorldState(legacyNeckSave, catalog);
    expect(healedNeck.player.equip.neck).toBe(neckId);
    expect(healedNeck.player.equip.hand).toBeNull();
    expect(healedNeck.player.equip.weapon).toBeNull();
  });

  it('3. Character ViewModel exposes 6 slots, live aggregated stats, activeTechs, and defUpgrade emits clear Chinese skill-up log', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 44 });
    const base = engine.getState();

    engine.loadState({
      ...base,
      player: {
        ...base.player,
        skills: { ...base.player.skills, heatedBed: 1, agile: 2 },
      },
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: { ...base.containers.bag!.items, defUpgrade: 1 },
        },
      },
    });

    const beforeRed = engine.getViewModel().character.stats.damageReductionPct;
    const useRes = engine.dispatch({ type: 'USE_ITEM', itemId: 'defUpgrade' });
    expect(useRes.ok).toBe(true);

    const skillEv = useRes.events.find((e) => e.type === 'SKILL_LEARNED');
    expect(skillEv).toBeDefined();
    const formatted = formatEventLog(skillEv!, engine.getViewModel().nameLookup);
    expect(formatted?.text).toBe('🎓 技能提升：防御技巧 Lv.1');

    const vm = engine.getViewModel();
    expect(vm.character.slots.map((s) => s.slot)).toEqual(['weapon', 'head', 'body', 'hand', 'foot', 'neck']);
    expect(vm.character.stats.damageReductionPct).toBeGreaterThan(beforeRed);
    expect(vm.character.stats.rangeBonus).toBe(2);
    expect(vm.character.activeTechs.some((t) => t.id === 'heatedBed')).toBe(true);

    const hudSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/plugins/renderer-2d/src/hud/Renderer2DView.tsx'),
      'utf8'
    );
    expect(hudSrc).toContain('🛡️ 角色属性 · 装备与技能');
    expect(hudSrc).toContain('vm.character.slots.map');
  });
});
