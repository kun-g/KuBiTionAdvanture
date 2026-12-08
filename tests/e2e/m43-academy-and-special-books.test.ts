import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

const SPECIAL_BOOK_AND_ESSENCE_IDS = [
  'farmUpgrade',
  'strUpgrade',
  'shootUpgrade',
  'defUpgrade',
  'agileUpgrade',
  'alcoUpgrade',
  'magicUpgrade',
  'magicPotion',
  'strPotion',
  'shootPotion',
  'agiPotion',
  'defPotion',
] as const;

describe('M43: Academy Dedicated Skill Panel (upgradePlace), Special Skill Books/Essences & 12 Icons (211 Total)', () => {
  it('1. Entering upgradePlace sets vm.atAcademy, exposes all 16 skills with accurate cost/costHave/canLearn, and LEARN_SKILL upgrades skills', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 43 });
    const base = engine.getState();

    engine.loadState({
      ...base,
      scene: { current: 'place', placeId: 'upgradePlace', activeEventId: null },
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: { gold: 5 },
        },
      },
    });

    const vm = engine.getViewModel();
    expect(vm.atAcademy).toBe(true);
    expect(vm.skills.length).toBe(16);

    const greedy = vm.skills.find((s) => s.skillId === 'greedy')!;
    expect(greedy).toBeDefined();
    expect(greedy.level).toBe(0);
    expect(greedy.costCount).toBe(1);
    expect(greedy.costHave).toBe(5);
    expect(greedy.canLearn).toBe(true);

    const learnRes = engine.dispatch({ type: 'LEARN_SKILL', skillId: 'greedy' });
    expect(learnRes.ok).toBe(true);
    const vmAfter = engine.getViewModel();
    const greedyAfter = vmAfter.skills.find((s) => s.skillId === 'greedy')!;
    expect(greedyAfter.level).toBe(1);
    expect(greedyAfter.costHave).toBe(4);
    expect(greedyAfter.costCount).toBe(3); // cost(1) + 1 * costInc(2)

    const hudSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/plugins/renderer-2d/src/hud/Renderer2DView.tsx'),
      'utf8'
    );
    expect(hudSrc).toContain('vm.atAcademy && !vm.battle && !vm.dungeon.active');
    expect(hudSrc).toContain('🎓 学院 · 技能进修');
    expect(hudSrc).toContain("vm.scene.current === 'place' && !vm.atAcademy");
  });

  it('2. Using special skill book defUpgrade (防身指南) consumes the book, upgrades def skill level, and syncs in Academy ViewModel', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 43 });
    const base = engine.getState();

    engine.loadState({
      ...base,
      containers: {
        ...base.containers,
        bag: {
          ...base.containers.bag!,
          items: { defUpgrade: 2, defPotion: 1 },
        },
      },
    });

    expect(engine.getState().player.skills.def ?? 0).toBe(0);
    const res1 = engine.dispatch({ type: 'USE_ITEM', itemId: 'defUpgrade' });
    expect(res1.ok).toBe(true);
    expect(engine.getState().player.skills.def).toBe(1);
    expect(engine.getState().containers.bag?.items.defUpgrade).toBe(1);
    expect(res1.events.some((e) => e.type === 'SKILL_LEARNED' && e.skillId === 'def' && e.level === 1)).toBe(true);

    const res2 = engine.dispatch({ type: 'USE_ITEM', itemId: 'defPotion' });
    expect(res2.ok).toBe(true);
    expect(engine.getState().player.skills.def).toBe(2);

    const defSkill = engine.getViewModel().skills.find((s) => s.skillId === 'def')!;
    expect(defSkill.level).toBe(2);
  });

  it('3. All 12 special skill books/essences (and beer) resolve to non-empty PNG paths on disk (211 total item icons)', () => {
    const manifest = createClassicArtManifest();
    const publicDir = path.join(process.cwd(), 'apps', 'web', 'public');

    expect(SPECIAL_BOOK_AND_ESSENCE_IDS.length).toBe(12);
    for (const id of SPECIAL_BOOK_AND_ESSENCE_IDS) {
      const url = manifest.resolveItemIcon(id);
      expect(url, `Missing icon for ${id}`).toBe(`/assets/icons/${id}.png`);
      const diskPath = path.join(publicDir, url!.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `File missing on disk: ${diskPath}`).toBe(true);
      expect(fs.statSync(diskPath).size).toBeGreaterThan(200);
    }

    expect(manifest.resolveItemIcon('beer')).toBe('/assets/icons/beer.png');
    expect(manifest.listReferencedIconUrls().length).toBeGreaterThanOrEqual(211);
  });
});
