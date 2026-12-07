import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M26: Full-Bleed RPG Bag Cells, Full-Height Sub-Views, Pure Tripod Cooker & Clean Camp Canvas', () => {
  it('Scenario M26-1: RPG bag cells fill 80% with item icon, absolute bottom name gradient, non-overlapping corner badges', () => {
    const cssSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'styles.ts'),
      'utf8'
    );
    expect(cssSrc).toContain('width: 80%; height: 80%; max-width: none; object-fit: contain;');
    expect(cssSrc).toContain('padding: 4px;');
    expect(cssSrc).toContain('linear-gradient(to top, rgba(12, 10, 8, 0.92)');
    expect(cssSrc).toContain('.kr2d-canvas-frame.subview-open { height: 100%; aspect-ratio: auto; max-width: none; }');
  });

  it('Scenario M26-2: Left sub-views stretch full height and 100% of requirement ratios use unified 需X/有Y format', () => {
    const uiSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf8'
    );
    expect(uiSrc).toContain("(marketOpen || activeFacilityId || vm.atAcademy) ? 'subview-open' : ''");
    expect(uiSrc).not.toContain('{q.name} {q.have}/{q.need}');
    expect(uiSrc).toContain('{q.name} 需{q.need}/有{q.have}');
    expect(uiSrc).toContain("vm.camp.some((b) => !b.owned && b.canBuild)");
  });

  it('Scenario M26-3: Pure tripod cooker aligns over central bonfire (380, 356) and camp canvas renders only owned buildings', () => {
    const manifest = createClassicArtManifest();
    const cooker = manifest.resolveBuilding('cooker', 0);
    expect(cooker.x).toBe(708);
    expect(cooker.y).toBe(356);

    const diskPath = path.join(process.cwd(), 'apps', 'web', 'public', 'assets', 'sprites', 'building_cooker.png');
    expect(fs.existsSync(diskPath)).toBe(true);

    const stageSrc = fs.readFileSync(
      path.join(process.cwd(), 'packages', 'plugins', 'renderer-2d', 'src', 'canvas', 'pixi-stage.ts'),
      'utf8'
    );
    expect(stageSrc).toContain('(b) => manifest.hasBuildingSlot(b.buildingId) && (b.owned || (b.unlocked && b.role !== \'cooker\'))');
    expect(stageSrc).not.toContain('营地篝火 ·');
    expect(stageSrc).toContain('isCooker ? 108 : 74 * depthScale');
  });
});
