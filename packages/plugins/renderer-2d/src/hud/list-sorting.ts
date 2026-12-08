import type { BuildingUpgradeChainView, CampBuildingView, StudioRecipeView } from '@kubition/application';

export interface GroupedScienceRecipes {
  readonly pending: readonly StudioRecipeView[];
  readonly completed: readonly StudioRecipeView[];
  readonly ordered: readonly StudioRecipeView[];
}

function sciencePendingRank(r: StudioRecipeView): number {
  if (r.canExecute) return 0; // Ready to research now
  if (r.unlocked) return 1;   // Unlocked, missing materials
  return 2;                   // Locked by prerequisite
}

/**
 * Splits & sorts science tech entries:
 * 1. Pending items first: craftable/researchable now -> unlocked missing materials -> locked
 * 2. Completed ("已研发") items sunk cleanly to the bottom
 */
export function sortScienceRecipes(recipes: readonly StudioRecipeView[]): GroupedScienceRecipes {
  const pending: StudioRecipeView[] = [];
  const completed: StudioRecipeView[] = [];
  for (const r of recipes) {
    if (r.completed) completed.push(r);
    else pending.push(r);
  }
  pending.sort((a, b) => sciencePendingRank(a) - sciencePendingRank(b));
  return {
    pending,
    completed,
    ordered: [...pending, ...completed],
  };
}

/** Completed science items must hide duration & material cost rows. */
export function shouldShowRecipeCost(r: Pick<StudioRecipeView, 'completed'>): boolean {
  return !r.completed;
}

function buildingRank(b: CampBuildingView): number {
  if (b.owned) return 3;      // Already built -> sink to bottom
  if (b.canBuild) return 0;   // Ready to build now
  if (b.unlocked) return 1;   // Unlocked, missing materials
  return 2;                   // Locked by prerequisite
}

/** Sorts camp build entries: ready to build -> missing materials -> locked -> already built (bottom). */
export function sortBuildList(buildings: readonly CampBuildingView[]): readonly CampBuildingView[] {
  return [...buildings].sort((a, b) => buildingRank(a) - buildingRank(b));
}

/** Built camp buildings hide material requirements & build duration. */
export function shouldShowBuildingCost(b: Pick<CampBuildingView, 'owned'>): boolean {
  return !b.owned;
}

function upgradeChainRank(u: BuildingUpgradeChainView): number {
  if (!u.nextUpgrade) return 3;            // Maxed out -> sink to bottom
  if (u.nextUpgrade.canUpgrade) return 0;  // Ready to upgrade now
  if (u.baseOwned) return 1;               // Base built, missing materials
  return 2;                                // Base building not built yet
}

/** Sorts building upgrade chains: ready to upgrade -> missing materials -> base unbuilt -> maxed out (bottom). */
export function sortUpgradeChains(chains: readonly BuildingUpgradeChainView[]): readonly BuildingUpgradeChainView[] {
  return [...chains].sort((a, b) => upgradeChainRank(a) - upgradeChainRank(b));
}

/** Maxed upgrade chains hide material requirements & duration. */
export function shouldShowUpgradeCost(u: Pick<BuildingUpgradeChainView, 'nextUpgrade'>): boolean {
  return Boolean(u.nextUpgrade);
}
