import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GamePluginPort, ImprovisedTacticsPort, PluginContext } from '@kubition/application';
import { createAssetManifest, createFallbackAssetManifest, type AssetManifestConfig, type AssetManifestPort } from './assets/manifest.js';
import { Renderer2DView } from './hud/Renderer2DView.js';
import { ensureRenderer2DStyles } from './hud/styles.js';

export { createAssetManifest, createFallbackAssetManifest, type AssetManifestConfig, type AssetManifestPort };

export function createRenderer2DPlugin(options?: {
  readonly manifest?: AssetManifestPort;
  readonly improvisedTactics?: ImprovisedTacticsPort;
}): GamePluginPort {
  let reactRoot: Root | null = null;
  let hostEl: HTMLElement | null = null;

  return {
    id: 'renderer-2d',
    kind: 'renderer',
    mount(ctx: PluginContext, container?: HTMLElement): void {
      if (!container) return;
      ensureRenderer2DStyles();
      hostEl = container;
      reactRoot = createRoot(container);
      reactRoot.render(
        React.createElement(Renderer2DView, {
          ctx,
          manifest: options?.manifest,
          ...(options?.improvisedTactics ? { improvisedTactics: options.improvisedTactics } : {}),
        })
      );
    },
    unmount(): void {
      if (reactRoot) {
        reactRoot.unmount();
        reactRoot = null;
      }
      if (hostEl) {
        hostEl.innerHTML = '';
        hostEl = null;
      }
    },
  };
}

export {
  aggregateCommandLogs,
  createClientAlertLogEntry,
  formatClockHHMM,
  formatCompactHours,
  formatEventLog,
  formatEventsForAgentLogs,
  prependAggregatedLogs,
  type AggregatedLogEntry,
  type LogCategory,
  type LogEntry,
  type LogTimestamp,
} from './hud/log-formatter.js';
export { COOKER_VFX_PROFILES, resolveCookerVfxProfile, computeCookerAnchorPoint, type CookerVfxMode, type CookerVfxProfile } from './canvas/cooker-vfx.js';
export { sortScienceRecipes, shouldShowRecipeCost, sortBuildList, shouldShowBuildingCost, sortUpgradeChains, shouldShowUpgradeCost, type GroupedScienceRecipes } from './hud/list-sorting.js';
export { DropConfirmModal, buildDropConfirmCopy, type PendingDropItem, type DropConfirmCopy } from './hud/DropConfirmModal.js';
export { getWinterFacilityBanner, resolveFacilityActionButton, type FacilityActionButtonState } from './hud/facility-status.js';
export {
  ImprovisedTacticsBench,
  ImprovisedVerdictCard,
  type ImprovisedResolvedEvent,
  type ImprovisedTacticsBenchProps,
} from './hud/ImprovisedTacticsBench.js';
export {
  checkCatalystStockSufficient,
  RemixCatalystForgingBar,
  RemixEcologyBanner,
  RemixScienceAssayPanel,
  RemixTacticalDrawer,
  RemixTopMutatorCapsules,
  resolveSelectedCatalyst,
} from './hud/RemixHudWidgets.js';
