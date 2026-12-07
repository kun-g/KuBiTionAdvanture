import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  COOKER_VFX_PROFILES,
  computeCookerAnchorPoint,
  resolveCookerVfxProfile,
} from '@kubition/plugin-renderer-2d';

const ROOT = path.resolve(__dirname, '..', '..');

describe('M46: Tiered Central Bonfire & Cooker VFX Particles (Anti-Clipping)', () => {
  it('maps unbuilt bonfire and Cooker Lv.0 to open-fire embers behind the sprite', () => {
    const unbuilt = resolveCookerVfxProfile(false, 0);
    const lv0 = resolveCookerVfxProfile(true, 0);

    expect(unbuilt.mode).toBe('embers');
    expect(lv0.mode).toBe('embers');
    expect(unbuilt).toBe(COOKER_VFX_PROFILES.embers);
    expect(lv0).toBe(COOKER_VFX_PROFILES.embers);
    expect(lv0.renderLayer).toBe('behind');
    expect(lv0.peakAlpha).toBeGreaterThanOrEqual(0.8);
    expect(lv0.glow.widthRatio).toBeGreaterThan(1.5);
  });

  it('maps Cooker Lv.1 and Lv.2 to soft low-opacity pot steam + tight firebox-only glow (zero open embers)', () => {
    const lv1 = resolveCookerVfxProfile(true, 1);
    const lv2 = resolveCookerVfxProfile(true, 2);

    expect(lv1.mode).toBe('steam');
    expect(lv2.mode).toBe('steam');
    expect(lv1).toBe(COOKER_VFX_PROFILES.steam);
    expect(lv1.renderLayer).toBe('front');
    expect(lv1.peakAlpha).toBeLessThanOrEqual(0.35);
    expect(lv1.particleCount).toBeLessThan(COOKER_VFX_PROFILES.embers.particleCount);
    // Steam emits above the upper-left copper pot mouth (negative X & negative Y relative to sprite center)
    expect(lv1.emitterRelX).toBeLessThan(0);
    expect(lv1.emitterRelY).toBeLessThan(-0.15);
    // Hearth glow stays compact and confined to the lower-right firebox arch
    expect(lv1.glow.widthRatio).toBeLessThan(1.0);
    expect(lv1.glow.relX).toBeGreaterThan(0);
    expect(lv1.glow.relY).toBeGreaterThan(0);
  });

  it('maps Cooker Lv.3+ to gentle translucent chimney smoke rising from top stone chimney mouth', () => {
    const lv3 = resolveCookerVfxProfile(true, 3);
    const lv5 = resolveCookerVfxProfile(true, 5);

    expect(lv3.mode).toBe('smoke');
    expect(lv5.mode).toBe('smoke');
    expect(lv3).toBe(COOKER_VFX_PROFILES.smoke);
    expect(lv3.renderLayer).toBe('front');
    expect(lv3.peakAlpha).toBeLessThanOrEqual(0.35);
    // Chimney mouth sits near the top center of the Lv.3 sprite
    expect(Math.abs(lv3.emitterRelX)).toBeLessThanOrEqual(0.05);
    expect(lv3.emitterRelY).toBeLessThan(-0.4);
    // Gentle lateral breeze drift
    expect(lv3.vxBase).toBeGreaterThan(0);
    expect(lv3.scaleGrowth).toBeGreaterThan(0);
    // Tight firebox glow stays strictly in the lower-left firebox
    expect(lv3.glow.widthRatio).toBeLessThan(1.0);
    expect(lv3.glow.relX).toBeLessThan(0);
    expect(lv3.glow.relY).toBeGreaterThan(0);
  });

  it('computes resolution-independent anchor coordinates relative to cooker sprite bounds and wires pixi-stage.ts cleanly', () => {
    const p1 = computeCookerAnchorPoint(500, 320, 100, -0.125, -0.246);
    const p2 = computeCookerAnchorPoint(500, 320, 200, -0.125, -0.246);
    expect(p1.x).toBeCloseTo(487.5, 3);
    expect(p1.y).toBeCloseTo(295.4, 3);
    // Doubling sprite size doubles the offset from sprite anchor
    expect(p2.x - 500).toBeCloseTo((p1.x - 500) * 2, 3);
    expect(p2.y - 320).toBeCloseTo((p1.y - 320) * 2, 3);

    const stageSrc = fs.readFileSync(
      path.join(ROOT, 'packages', 'plugins', 'renderer-2d', 'src', 'canvas', 'pixi-stage.ts'),
      'utf-8'
    );
    expect(stageSrc).toContain('resolveCookerVfxProfile(');
    expect(stageSrc).toContain('computeCookerAnchorPoint(');
    expect(stageSrc).toContain('activeEmberMode !== p.mode');
    expect(stageSrc).toContain("activeCookerVfx.renderLayer === 'front'");
  });
});
