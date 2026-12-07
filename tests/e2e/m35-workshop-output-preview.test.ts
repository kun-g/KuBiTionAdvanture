import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';

describe('M35: Real-Time Output Attribute Preview Across All 4 Workshops (Cook / Make / Magic / Alchemy)', () => {
  it('1. Cook, Make, Magic, and Alchemy recipes expose non-empty outputBadges matching items.json stats', () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261235 });
    const vm = engine.getViewModel();

    // Cook: hamburger -> 满腹:+40
    const hamburger = vm.studio.cook.find((r) => r.id === 'hamburger')!;
    expect(hamburger).toBeDefined();
    expect(hamburger.outputBadges.map((b) => b.label)).toContain('满腹:+40');
    expect(hamburger.outputBadges.find((b) => b.label === '满腹:+40')!.tone).toBe('pos');

    // Cook with temperature effect: hotWater -> 水分:+10, 体温:+10
    const hotWater = vm.studio.cook.find((r) => r.id === 'hotWater')!;
    expect(hotWater.outputBadges.map((b) => b.label)).toContain('水分:+10');
    expect(hotWater.outputBadges.map((b) => b.label)).toContain('体温:+10');

    // Make weapon: shortSword -> 伤害:17, 射程:2, 耐久:60
    const shortSword = vm.studio.make.find((r) => r.id === 'shortSword')!;
    expect(shortSword).toBeDefined();
    expect(shortSword.outputBadges.map((b) => b.label)).toEqual(
      expect.arrayContaining(['伤害:17', '射程:2', '耐久:60'])
    );

    // Make armor: slightArm -> 减伤:20%
    const slightArm = vm.studio.make.find((r) => r.id === 'slightArm')!;
    expect(slightArm).toBeDefined();
    expect(slightArm.outputBadges.map((b) => b.label)).toContain('减伤:20%');
    expect(slightArm.outputBadges.find((b) => b.label === '减伤:20%')!.tone).toBe('pos');

    // Magic staff: fireStaff -> 伤害:125, 射程:25, 耐久:30
    const fireStaff = vm.studio.magic.find((r) => r.id === 'fireStaff')!;
    expect(fireStaff).toBeDefined();
    expect(fireStaff.outputBadges.map((b) => b.label)).toEqual(
      expect.arrayContaining(['伤害:125', '射程:25', '耐久:30'])
    );

    // Alchemy potion: bighpPotion -> 生命:+80, 水分:+10
    const bighpPotion = vm.studio.alchemy.find((r) => r.id === 'bighpPotion')!;
    expect(bighpPotion).toBeDefined();
    expect(bighpPotion.outputBadges.map((b) => b.label)).toEqual(
      expect.arrayContaining(['生命:+80', '水分:+10'])
    );
  });

  it('2. Renderer2DView renders outputBadges both inline in workshop recipe rows and in the bottom checklist bar with output icon', () => {
    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    expect(uiSrc).toContain('r.outputBadges.slice(0, 4).map');
    expect(uiSrc).toContain('activeRec.outputBadges.map');
    expect(uiSrc).toContain('artManifest.resolveItemIcon(activeRec.id)');
  });
});
