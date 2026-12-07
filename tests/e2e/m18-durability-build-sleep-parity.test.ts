import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '../../packages/content-classic/src/index.js';
import { createGameEngine } from '../../packages/application/src/index.js';
import {
  computeRobberTheftRatio,
  createInitialWorldState,
  previewSleepRecovery,
} from '../../packages/domain/src/index.js';

describe('M18: Durability Breakage Loop, Camp Build Sub-View, Clean BigBox & 1:1 Sleep Parity', () => {
  it('Scenario M18-1: Axe chopping & combat break at 0 durability (auto-unequip or swap spare) and legacy saves self-heal durable<=0', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270701, catalog);

    // 1. Chopping trees with last axe (durable=1) breaks it, removes from bag, and auto-unequips hand
    const inForest = {
      ...base,
      scene: { current: 'place' as const, placeId: 'forest', activeEventId: null },
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { axe: 1 } },
      },
      player: {
        ...base.player,
        equip: { ...base.player.equip, hand: 'axe' },
        durable: { axe: 1 },
      },
    };
    const chopEngine = createGameEngine({ catalog, initialState: inForest });
    const chopRes = chopEngine.dispatch({ type: 'COLLECT_RESOURCE', placeId: 'forest', resourceId: 'tree', times: 1 });
    expect(chopRes.ok).toBe(true);
    const brokenEv = chopRes.events.find((e) => e.type === 'ITEM_BROKEN');
    expect(brokenEv).toBeDefined();
    expect(brokenEv && brokenEv.type === 'ITEM_BROKEN' ? brokenEv.replacedWithSpare : true).toBe(false);
    expect(chopEngine.getState().containers.bag?.items.axe ?? 0).toBe(0);
    expect(chopEngine.getState().player.equip.weapon).toBeNull();
    expect(chopEngine.getState().player.durable.axe).toBeUndefined();

    // 2. Combat attack with spare axe (count=2, durable=1) deducts 1 axe and resets durability to full
    const combatState = {
      ...base,
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { axe: 2 } },
      },
      player: {
        ...base.player,
        equip: { ...base.player.equip, hand: 'axe' },
        durable: { axe: 1 },
      },
    };
    const combatEngine = createGameEngine({ catalog, initialState: combatState });
    expect(combatEngine.dispatch({ type: 'START_COMBAT', monsterId: 'rabbit' }).ok).toBe(true);
    let sawSpareBreak = false;
    for (let i = 0; i < 6 && combatEngine.getState().battle.active; i++) {
      const atk = combatEngine.dispatch({ type: 'COMBAT_ACTION', action: 'attack' });
      const ev = atk.events.find((e) => e.type === 'ITEM_BROKEN');
      if (ev && ev.type === 'ITEM_BROKEN') {
        expect(ev.replacedWithSpare).toBe(true);
        sawSpareBreak = true;
        break;
      }
    }
    expect(sawSpareBreak).toBe(true);
    expect(combatEngine.getState().containers.bag?.items.axe).toBe(1);
    expect(combatEngine.getState().player.equip.weapon).toBe('axe');
    expect(combatEngine.getState().player.durable.axe).toBeGreaterThan(1);

    // 3. Legacy save with durable <= 0 auto-heals on engine init
    const legacyBroken = {
      ...base,
      containers: {
        ...base.containers,
        bag: { capacity: 12, items: { axe: 1 } },
      },
      player: {
        ...base.player,
        equip: { ...base.player.equip, hand: 'axe' },
        durable: { axe: 0 },
      },
    };
    const healedEngine = createGameEngine({ catalog, initialState: legacyBroken });
    expect(healedEngine.getState().containers.bag?.items.axe ?? 0).toBe(0);
    expect(healedEngine.getState().player.equip.weapon).toBeNull();
    expect(healedEngine.getState().player.durable.axe).toBeUndefined();
  });

  it('Scenario M18-2: Camp build sub-view exposes full desc/reqs/timeNeed; BigBox removes per-item locks & uses passive STOLE*0.9^level', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270702, catalog);
    const engine = createGameEngine({ catalog, initialState: base });
    const vm = engine.getViewModel();

    expect(vm.camp.length).toBeGreaterThan(5);
    for (const b of vm.camp) {
      expect(typeof b.desc).toBe('string');
      expect(b.timeNeed).toBeGreaterThan(0);
      expect(Array.isArray(b.requirements)).toBe(true);
    }

    // Passive securityBox_1~4 theft reduction formula: STOLE * 0.9^level
    const baseStole = catalog.balance.STOLE ?? 0.3;
    expect(computeRobberTheftRatio(base, catalog)).toBeCloseTo(baseStole, 4);

    const withSec1 = { ...base, player: { ...base.player, skills: { securityBox_1: 1 } } };
    expect(computeRobberTheftRatio(withSec1, catalog)).toBeCloseTo(baseStole * 0.9, 4);

    const withSec2 = { ...base, player: { ...base.player, skills: { securityBox_1: 1, securityBox_2: 1 } } };
    expect(computeRobberTheftRatio(withSec2, catalog)).toBeCloseTo(baseStole * Math.pow(0.9, 2), 4);

    const withSec4 = {
      ...base,
      player: {
        ...base.player,
        skills: { securityBox_1: 1, securityBox_2: 1, securityBox_3: 1, securityBox_4: 1 },
      },
    };
    expect(computeRobberTheftRatio(withSec4, catalog)).toBeCloseTo(baseStole * Math.pow(0.9, 4), 4);

    // UI parity checks: build sub-view present, fabricated per-item lock UI removed
    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    expect(uiSrc).toContain("activeFacilityId === '__build__'");
    expect(uiSrc).toContain('🔨 营地建造');
    expect(uiSrc).not.toContain('保险箱防盗：');
    expect(uiSrc).not.toContain('🔒防盗中');
  });

  it('Scenario M18-3: Bed sleep formula matches v0.32 tiers 0..4 and enforces winter [火炕] + wood fuel + +10 temp rule', () => {
    const catalog = createClassicCatalog();
    const base = createInitialWorldState(20270703, catalog);

    // Tier 0: [地板] (1.0x)
    const p0_1h = previewSleepRecovery(base, 1, catalog);
    expect(p0_1h.tierLabel).toBe('地板');
    expect({ ps: p0_1h.ps, hp: p0_1h.hp, san: p0_1h.san }).toEqual({ ps: 10, hp: 0, san: 0 });
    const p0_2h = previewSleepRecovery(base, 2, catalog);
    expect({ ps: p0_2h.ps, hp: p0_2h.hp, san: p0_2h.san }).toEqual({ ps: 20, hp: 1, san: 1 });

    // Tier 1..4 labels & multipliers
    const tierExpected = [
      { upgrades: ['bed_1'], label: '木床', h1: { ps: 15, hp: 0, san: 0 }, h2: { ps: 30, hp: 1, san: 1 } },
      { upgrades: ['bed_1', 'bed_2'], label: '凉席', h1: { ps: 20, hp: 1, san: 1 }, h2: { ps: 40, hp: 2, san: 2 } },
      { upgrades: ['bed_1', 'bed_2', 'bed_3'], label: '棉被', h1: { ps: 25, hp: 1, san: 1 }, h2: { ps: 50, hp: 2, san: 2 } },
      { upgrades: ['bed_1', 'bed_2', 'bed_3', 'bed_4'], label: '枕头', h1: { ps: 30, hp: 1, san: 1 }, h2: { ps: 60, hp: 3, san: 3 } },
    ];
    for (const t of tierExpected) {
      const st = { ...base, buildingUpgrades: { ...base.buildingUpgrades, sleepPlaceUpdate: t.upgrades } };
      const r1 = previewSleepRecovery(st, 1, catalog);
      const r2 = previewSleepRecovery(st, 2, catalog);
      expect(r1.tierLabel).toBe(t.label);
      expect({ ps: r1.ps, hp: r1.hp, san: r1.san }).toEqual(t.h1);
      expect({ ps: r2.ps, hp: r2.hp, san: r2.san }).toEqual(t.h2);
    }

    // Winter without heatedBed -> blocked
    const winterNoHeated = {
      ...base,
      season: 'winter' as const,
      containers: { ...base.containers, bag: { capacity: 12, items: { wood: 5 } } },
    };
    const engWinterNo = createGameEngine({ catalog, initialState: winterNoHeated });
    expect(engWinterNo.getViewModel().sleepSummary.canSleep).toBe(false);
    const noRes = engWinterNo.dispatch({ type: 'SLEEP', hours: 2 });
    expect(noRes.ok).toBe(false);
    expect(noRes.errorCode).toBe('WINTER_REQUIRES_HEATED_BED');

    // Winter with heatedBed + wood -> consumes wood * hours and grants +10 temp
    const winterHeated = {
      ...base,
      season: 'winter' as const,
      player: {
        ...base.player,
        skills: { ...base.player.skills, heatedBed: 1 },
        vitals: { ...base.player.vitals, ps: 40, hp: 80, san: 80, temp: 20 },
      },
      containers: { ...base.containers, bag: { capacity: 12, items: { wood: 3 } } },
    };
    const engWinterYes = createGameEngine({ catalog, initialState: winterHeated });
    expect(engWinterYes.getViewModel().sleepSummary.canSleep).toBe(true);
    const yesRes = engWinterYes.dispatch({ type: 'SLEEP', hours: 2 });
    expect(yesRes.ok).toBe(true);
    expect(engWinterYes.getState().containers.bag?.items.wood).toBe(1);
    const vitalsEv = yesRes.events.find((e) => e.type === 'VITALS_CHANGED' && e.reason === 'sleep');
    expect(vitalsEv && vitalsEv.type === 'VITALS_CHANGED' ? vitalsEv.delta.temp : 0).toBe(10);
  });
});
