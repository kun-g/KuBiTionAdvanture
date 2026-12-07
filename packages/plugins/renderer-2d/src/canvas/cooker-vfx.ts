export type CookerVfxMode = 'embers' | 'steam' | 'smoke';

export interface CookerVfxProfile {
  readonly mode: CookerVfxMode;
  readonly renderLayer: 'behind' | 'front';
  readonly particleCount: number;
  readonly colors: readonly number[];
  readonly radiusMin: number;
  readonly radiusStep: number;
  readonly peakAlpha: number;
  /** Emitter anchor X relative to cooker sprite anchor (0.5), in units of spriteSize. */
  readonly emitterRelX: number;
  /** Emitter anchor Y relative to cooker sprite anchor (0.54), in units of spriteSize. */
  readonly emitterRelY: number;
  /** Horizontal spawn jitter width in units of spriteSize. */
  readonly spreadXRatio: number;
  /** Initial vertical scatter height in pixels when seeding pool. */
  readonly initialScatterY: number;
  readonly vxBase: number;
  readonly vxJitter: number;
  readonly swayAmp: number;
  readonly vyMin: number;
  readonly vyJitter: number;
  readonly lifeMin: number;
  readonly lifeJitter: number;
  /** Soft scale growth factor from birth (1.0) to death (1.0 + scaleGrowth). */
  readonly scaleGrowth: number;
  /** Firelight glow configuration relative to cooker sprite. */
  readonly glow: {
    readonly relX: number;
    readonly relY: number;
    readonly widthRatio: number;
    readonly heightRatio: number;
    readonly dayInner: string;
    readonly dayMid: string;
    readonly nightInner: string;
    readonly nightMid: string;
    readonly baseAlpha: number;
    readonly pulseAmp: number;
  };
}

export const COOKER_VFX_PROFILES: Readonly<Record<CookerVfxMode, CookerVfxProfile>> = {
  embers: {
    mode: 'embers',
    renderLayer: 'behind',
    particleCount: 18,
    colors: [0xfef08a, 0xfb923c, 0xf97316],
    radiusMin: 1.1,
    radiusStep: 0.65,
    peakAlpha: 0.9,
    emitterRelX: 0,
    emitterRelY: -0.04,
    spreadXRatio: 0.32,
    initialScatterY: 70,
    vxBase: 0,
    vxJitter: 0.35,
    swayAmp: 0.15,
    vyMin: 0.45,
    vyJitter: 0.75,
    lifeMin: 55,
    lifeJitter: 55,
    scaleGrowth: 0,
    glow: {
      relX: 0,
      relY: 0.08,
      widthRatio: 2.0,
      heightRatio: 0.78,
      dayInner: 'rgba(255, 165, 60, 0.22)',
      dayMid: 'rgba(245, 130, 40, 0.08)',
      nightInner: 'rgba(255, 165, 60, 0.28)',
      nightMid: 'rgba(245, 130, 40, 0.11)',
      baseAlpha: 0.8,
      pulseAmp: 0.14,
    },
  },
  steam: {
    mode: 'steam',
    renderLayer: 'front',
    particleCount: 8,
    colors: [0xf5f0e6, 0xe7e2d8, 0xd6d0c4],
    radiusMin: 2.2,
    radiusStep: 0.95,
    peakAlpha: 0.26,
    // Directly above copper pot mouth in building_cooker_lv1.png (x=120/320, y=94/320 vs anchor 0.5, 0.54)
    emitterRelX: -0.125,
    emitterRelY: -0.246,
    spreadXRatio: 0.11,
    initialScatterY: 36,
    vxBase: 0.02,
    vxJitter: 0.12,
    swayAmp: 0.14,
    vyMin: 0.18,
    vyJitter: 0.2,
    lifeMin: 75,
    lifeJitter: 45,
    scaleGrowth: 0.65,
    glow: {
      // Restricted tightly to lower-right stone hearth firebox arch (x=200/320, y=198/320)
      relX: 0.125,
      relY: 0.079,
      widthRatio: 0.68,
      heightRatio: 0.34,
      dayInner: 'rgba(255, 152, 54, 0.18)',
      dayMid: 'rgba(240, 118, 34, 0.06)',
      nightInner: 'rgba(255, 158, 60, 0.24)',
      nightMid: 'rgba(240, 120, 36, 0.08)',
      baseAlpha: 0.68,
      pulseAmp: 0.12,
    },
  },
  smoke: {
    mode: 'smoke',
    renderLayer: 'front',
    particleCount: 11,
    colors: [0xe5e7eb, 0xd1d5db, 0xcbd5e1],
    radiusMin: 3.1,
    radiusStep: 1.25,
    peakAlpha: 0.3,
    // Directly above top stone chimney mouth in building_cooker_lv3.png (x=160/320, y=26/320 vs anchor 0.5, 0.54)
    emitterRelX: 0,
    emitterRelY: -0.459,
    spreadXRatio: 0.1,
    initialScatterY: 54,
    vxBase: 0.14,
    vxJitter: 0.16,
    swayAmp: 0.18,
    vyMin: 0.22,
    vyJitter: 0.22,
    lifeMin: 90,
    lifeJitter: 55,
    scaleGrowth: 0.9,
    glow: {
      // Restricted tightly to lower-left brick firebox arch (x=86/320, y=232/320)
      relX: -0.231,
      relY: 0.185,
      widthRatio: 0.6,
      heightRatio: 0.3,
      dayInner: 'rgba(255, 148, 52, 0.16)',
      dayMid: 'rgba(235, 114, 32, 0.05)',
      nightInner: 'rgba(255, 154, 58, 0.22)',
      nightMid: 'rgba(235, 118, 34, 0.07)',
      baseAlpha: 0.66,
      pulseAmp: 0.1,
    },
  },
};

/**
 * Pure data-driven mapping from central cooker build status & upgrade level to its VFX profile:
 * - Unbuilt (bonfire) or Lv.0 (open campfire): 'embers'
 * - Lv.1–Lv.2 (stone hearth + copper pot): 'steam'
 * - Lv.3+ (brick chimney stove): 'smoke'
 */
export function resolveCookerVfxProfile(cookerOwned: boolean, upgradeLevel: number): CookerVfxProfile {
  if (!cookerOwned || upgradeLevel <= 0) {
    return COOKER_VFX_PROFILES.embers;
  }
  if (upgradeLevel <= 2) {
    return COOKER_VFX_PROFILES.steam;
  }
  return COOKER_VFX_PROFILES.smoke;
}

/** Computes world-space emitter/glow coordinates from a sprite's anchor position & rendered size. */
export function computeCookerAnchorPoint(
  spriteX: number,
  spriteY: number,
  spriteSize: number,
  relX: number,
  relY: number
): { readonly x: number; readonly y: number } {
  return {
    x: spriteX + relX * spriteSize,
    y: spriteY + relY * spriteSize,
  };
}
