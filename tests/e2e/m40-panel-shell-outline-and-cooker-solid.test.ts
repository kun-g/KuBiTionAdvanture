import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M40: FacilityPanelShell Scroll Unification, Hover-Only Warm Amber Outline & Solid Cooker Lv.0', () => {
  it('1. FacilityPanelShell enforces 3-part flex layout (fixed header, flex:1 minHeight:0 overflowY:auto body, optional fixed footer) and wraps Market, Build & all Facility overlays', () => {
    const shellSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/plugins/renderer-2d/src/hud/FacilityPanelShell.tsx'),
      'utf8'
    );
    expect(shellSrc).toContain('export const FacilityPanelShell');
    expect(shellSrc).toContain('flex: 1');
    expect(shellSrc).toContain('minHeight: 0');
    expect(shellSrc).toContain("overflowY: 'auto'");
    expect(shellSrc).toContain('flexShrink: 0');

    const hudSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/plugins/renderer-2d/src/hud/Renderer2DView.tsx'),
      'utf8'
    );
    expect(hudSrc).toContain("import { FacilityPanelShell } from './FacilityPanelShell.js';");
    // Market, Build, and All-Facilities panels all use <FacilityPanelShell ...>
    const shellUsages = hudSrc.match(/<FacilityPanelShell\b/g) ?? [];
    expect(shellUsages.length).toBeGreaterThanOrEqual(3);
  });

  it('2. PixiStage removes pale resting sticker outline (#F3E6C8 / restOutlineSp), uses hover-only 2px #F6C86E outline with alpha > 0.5 threshold', () => {
    const stageSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages/plugins/renderer-2d/src/canvas/pixi-stage.ts'),
      'utf8'
    );
    expect(stageSrc).not.toContain('#F3E6C8');
    expect(stageSrc).not.toContain('restOutlineSp');
    expect(stageSrc).toContain('#F6C86E');
    expect(stageSrc).toContain('ALPHA_THRESHOLD = 128');
    expect(stageSrc).toContain('hoverOutlineSp.visible = true');
    expect(stageSrc).toContain('hoverOutlineSp.visible = false');
  });

  it('3. Cooker Lv.0 resolves to 100% solid building_cooker_lv0_solid.png, is preloaded, and exists on disk', () => {
    const manifest = createClassicArtManifest();
    const url = manifest.resolveBuildingSprite('cooker', 0);
    expect(url).toBe('/assets/building_cooker_lv0_solid.png');
    expect(manifest.listReferencedSpriteUrls()).toContain('/assets/building_cooker_lv0_solid.png');

    const diskPath = path.join(process.cwd(), 'apps', 'web', 'public', 'assets', 'building_cooker_lv0_solid.png');
    expect(fs.existsSync(diskPath)).toBe(true);
    expect(fs.statSync(diskPath).size).toBeGreaterThan(1024);
  });
});
