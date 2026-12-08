import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { BuildingUpgradeChainView, CampBuildingView, StudioRecipeView } from '@kubition/application';
import {
  shouldShowBuildingCost,
  shouldShowRecipeCost,
  shouldShowUpgradeCost,
  sortBuildList,
  sortScienceRecipes,
  sortUpgradeChains,
} from '@kubition/plugin-renderer-2d';

const ROOT = path.resolve(__dirname, '..', '..');

function makeSci(id: string, opts: { completed?: boolean; unlocked: boolean; canExecute: boolean }): StudioRecipeView {
  return {
    id,
    recipeKey: id,
    name: id,
    desc: `${id} 效果说明`,
    outputBadges: [],
    yieldAmount: 1,
    maxCraftable: opts.canExecute ? 1 : 0,
    station: 'science',
    requirements: [{ itemId: 'wood', name: '木头', need: 4, have: opts.canExecute ? 4 : 1 }],
    timeCostHours: 4,
    unlocked: opts.unlocked,
    completed: opts.completed,
    canExecute: opts.canExecute,
    command: { type: 'RESEARCH_SCIENCE', scienceId: id },
  };
}

function makeBld(id: string, opts: { owned: boolean; unlocked: boolean; canBuild: boolean }): CampBuildingView {
  return {
    buildingId: id,
    name: id,
    desc: `${id} 说明`,
    timeNeed: 3,
    requirements: [{ itemId: 'wood', name: '木头', need: 5, have: opts.canBuild ? 5 : 1 }],
    owned: opts.owned,
    level: opts.owned ? 1 : 0,
    hasUpgradeChain: false,
    upgradeLevel: 0,
    displayLabel: id,
    unlocked: opts.unlocked,
    canBuild: opts.canBuild,
    canExecute: opts.canBuild,
    role: 'other',
  };
}

function makeUpgrade(id: string, opts: { baseOwned: boolean; canUpgrade?: boolean; maxed?: boolean }): BuildingUpgradeChainView {
  return {
    chainId: id,
    baseBuildingId: id,
    baseBuildingName: id,
    baseOwned: opts.baseOwned,
    currentLevel: opts.maxed ? 3 : 1,
    maxLevel: 3,
    ...(opts.maxed
      ? {}
      : {
          nextUpgrade: {
            upgradeId: `${id}_next`,
            name: `${id} 升级`,
            desc: '升级说明',
            timeNeed: 2,
            requirements: [{ itemId: 'wood', name: '木头', need: 5, have: opts.canUpgrade ? 5 : 0 }],
            canUpgrade: Boolean(opts.canUpgrade),
            canExecute: Boolean(opts.canUpgrade),
          },
        }),
  };
}

describe('M49: Science & Build/Upgrade Completed Cleanup & Priority Sorting', () => {
  it('sorts science items: ready-to-research -> missing materials -> locked, and sinks completed items to bottom while hiding their costs', () => {
    const input = [
      makeSci('done_a', { completed: true, unlocked: true, canExecute: false }),
      makeSci('locked_b', { completed: false, unlocked: false, canExecute: false }),
      makeSci('missing_c', { completed: false, unlocked: true, canExecute: false }),
      makeSci('ready_d', { completed: false, unlocked: true, canExecute: true }),
      makeSci('done_e', { completed: true, unlocked: true, canExecute: false }),
    ];

    const grouped = sortScienceRecipes(input);
    expect(grouped.pending.map((r) => r.id)).toEqual(['ready_d', 'missing_c', 'locked_b']);
    expect(grouped.completed.map((r) => r.id)).toEqual(['done_a', 'done_e']);
    expect(grouped.ordered.map((r) => r.id)).toEqual(['ready_d', 'missing_c', 'locked_b', 'done_a', 'done_e']);

    expect(shouldShowRecipeCost(grouped.pending[0]!)).toBe(true);
    expect(shouldShowRecipeCost(grouped.completed[0]!)).toBe(false);
  });

  it('sorts build & upgrade lists so actionable entries come first and owned/maxed entries sink to bottom with hidden costs', () => {
    const blds = [
      makeBld('owned_a', { owned: true, unlocked: true, canBuild: false }),
      makeBld('missing_b', { owned: false, unlocked: true, canBuild: false }),
      makeBld('ready_c', { owned: false, unlocked: true, canBuild: true }),
      makeBld('locked_d', { owned: false, unlocked: false, canBuild: false }),
    ];
    const sortedBlds = sortBuildList(blds);
    expect(sortedBlds.map((b) => b.buildingId)).toEqual(['ready_c', 'missing_b', 'locked_d', 'owned_a']);
    expect(shouldShowBuildingCost(sortedBlds[0]!)).toBe(true);
    expect(shouldShowBuildingCost(sortedBlds[3]!)).toBe(false);

    const upgs = [
      makeUpgrade('maxed_a', { baseOwned: true, maxed: true }),
      makeUpgrade('unbuilt_b', { baseOwned: false, canUpgrade: false }),
      makeUpgrade('missing_c', { baseOwned: true, canUpgrade: false }),
      makeUpgrade('ready_d', { baseOwned: true, canUpgrade: true }),
    ];
    const sortedUpgs = sortUpgradeChains(upgs);
    expect(sortedUpgs.map((u) => u.chainId)).toEqual(['ready_d', 'missing_c', 'unbuilt_b', 'maxed_a']);
    expect(shouldShowUpgradeCost(sortedUpgs[0]!)).toBe(true);
    expect(shouldShowUpgradeCost(sortedUpgs[3]!)).toBe(false);
  });

  it('wires collapsible completed science group and cost-hiding guards into Renderer2DView.tsx', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf-8'
    );
    expect(src).toContain('sortScienceRecipes(filteredRecipes)');
    expect(src).toContain('已研发（{grouped.completed.length}）');
    expect(src).toContain('shouldShowRecipeCost(r)');
    expect(src).toContain('sortBuildList(');
    expect(src).toContain('shouldShowBuildingCost(b)');
    expect(src).toContain('sortUpgradeChains(vm.upgrades)');
  });
});
