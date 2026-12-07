const persistentTextureCache = new Map<string, import('pixi.js').Texture>();
const persistentOutlineCache = new Map<string, import('pixi.js').Texture>();
const persistentRadialGlowCache = new Map<string, import('pixi.js').Texture>();
const inflightTextureLoads = new Set<string>();
import { t } from '@kubition/application';
import type { Application, Container, Graphics, TextStyle } from 'pixi.js';
import type { DomainEvent, GameCommand, GameViewModel } from '@kubition/application';
import type { AssetManifestPort } from '../assets/manifest.js';
import { computeCookerAnchorPoint, resolveCookerVfxProfile, type CookerVfxMode, type CookerVfxProfile } from './cooker-vfx.js';

export type VisualTab = 'camp' | 'map' | 'place' | 'dungeon' | 'battle';

export interface PixiStageController {
  mount(hostEl: HTMLElement): Promise<void>;
  update(vm: GameViewModel, tab: VisualTab, events?: readonly DomainEvent[]): void;
  destroy(): void;
}

const REF_W = 760;
const REF_H = 475;
const CAMP_PANORAMA_MUL = 1.8;
const CAMP_REF_W = Math.round(REF_W * CAMP_PANORAMA_MUL); // 1368
const CAMP_FIRE_REF_X = 708; // 51.8% of native 21:9 camp_backdrop_wide.jpg
const CAMP_FIRE_REF_Y = 374;

interface EmberParticle {
  gfx: Graphics;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

export function createPixiStage(
  manifest: AssetManifestPort,
  onDispatch: (cmd: GameCommand) => void,
  onSelectBuilding?: (buildingId: string) => void,
  onOpenBuild?: (buildingId: string) => void,
  onOpenMarket?: () => void
): PixiStageController {
  let app: Application | null = null;
  let rootLayer: Container | null = null;
  let emberLayer: Container | null = null;
  let particleLayer: Container | null = null;
  let nightOverlayLayer: Container | null = null;
  let campNavLayer: Container | null = null;
  let fxLayer: Container | null = null;
  let leftArrowBtn: Container | null = null;
  let rightArrowBtn: Container | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let boundHostEl: HTMLElement | null = null;
  let cleanupPanListeners: (() => void) | null = null;

  let viewW = REF_W;
  let viewH = REF_H;
  let campScrollX = 0;
  let campTargetScrollX = 0;
  let campScrollInitialized = false;
  let isDraggingCamp = false;
  let dragMoved = false;
  let dragStartClientX = 0;
  let dragStartScrollX = 0;

  const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
  let mounted = false;
  let currentVm: GameViewModel | null = null;
  let currentTab: VisualTab = 'camp';
  const snowflakes: Array<{ gfx: Graphics; vy: number; vx: number }> = [];
  let activeWeatherMode = '';
  const embers: EmberParticle[] = [];
  let firePhase = 0;
  let emberSeed = 13;
  let activeCookerVfx: CookerVfxProfile = resolveCookerVfxProfile(false, 0);
  let activeEmberMode: CookerVfxMode | null = null;
  let cookerAnchorX = CAMP_FIRE_REF_X;
  let cookerAnchorY = CAMP_FIRE_REF_Y;
  let cookerAnchorSize = 108;
  let shakeFrames = 0;
  let pixi: typeof import('pixi.js') | null = null;
  let labelStyle: TextStyle | null = null;
  const textureCache = persistentTextureCache;

  function getCampWorldW(): number {
    const campTex = manifest.scenes.campBackdrop ? getCachedTexture(manifest.scenes.campBackdrop) : undefined;
    const nativeW = campTex && campTex.height > 0 ? Math.round(viewH * (campTex.width / campTex.height)) : Math.round(viewW * CAMP_PANORAMA_MUL);
    return Math.max(Math.round(viewW * CAMP_PANORAMA_MUL), nativeW);
  }

  function getCampMaxScrollX(): number {
    return Math.max(0, getCampWorldW() - viewW);
  }

  function clampCampScroll(val: number): number {
    return Math.max(0, Math.min(getCampMaxScrollX(), val));
  }

  function isCampActive(): boolean {
    if (!currentVm) return currentTab === 'camp';
    const activeTab: VisualTab = currentVm.battle ? 'battle' : currentVm.dungeon.active ? 'dungeon' : currentTab;
    return activeTab === 'camp';
  }

  function clearContainer(c: Container): void {
    const removed = c.removeChildren();
    for (const child of removed) child.destroy({ children: true });
  }

  function getCachedTexture(url: string | undefined): import('pixi.js').Texture | undefined {
    if (!url) return undefined;
    const tex = textureCache.get(url);
    if (tex && !tex.destroyed) return tex;
    if (tex?.destroyed) textureCache.delete(url);
    if (pixi && !inflightTextureLoads.has(url)) {
      inflightTextureLoads.add(url);
      pixi.Assets.load<import('pixi.js').Texture>(url)
        .then((loaded) => {
          if (loaded && !loaded.destroyed) {
            textureCache.set(url, loaded);
            if (mounted) redraw();
          }
        })
        .catch(() => {})
        .finally(() => {
          inflightTextureLoads.delete(url);
        });
    }
    return undefined;
  }

  function getProceduralOutlineTexture(
    url: string,
    sourceTex: import('pixi.js').Texture,
    colorHex: string,
    thicknessPx: number
  ): import('pixi.js').Texture | null {
    if (!pixi || typeof document === 'undefined') return null;
    const key = `${url}::${colorHex}::${thicknessPx}`;
    const cached = persistentOutlineCache.get(key);
    if (cached && !cached.destroyed) return cached;
    try {
      const resource = (sourceTex.source as { resource?: unknown } | undefined)?.resource;
      if (!resource) return null;
      const srcW = Math.max(1, Math.round(sourceTex.width || 128));
      const srcH = Math.max(1, Math.round(sourceTex.height || 128));
      // Threshold alpha > 0.5 (128) so faint steam or semi-transparent feathering never creates fuzzy outlines
      const maskCanvas = document.createElement('canvas');
      maskCanvas.width = srcW;
      maskCanvas.height = srcH;
      const maskCtx = maskCanvas.getContext('2d');
      if (!maskCtx) return null;
      maskCtx.drawImage(resource as CanvasImageSource, 0, 0, srcW, srcH);
      const imgData = maskCtx.getImageData(0, 0, srcW, srcH);
      const px = imgData.data;
      const ALPHA_THRESHOLD = 128; // alpha > 0.5
      for (let i = 3; i < px.length; i += 4) {
        px[i] = px[i]! > ALPHA_THRESHOLD ? 255 : 0;
      }
      maskCtx.putImageData(imgData, 0, 0);

      const pad = Math.ceil(thicknessPx) + 2;
      const canvas = document.createElement('canvas');
      canvas.width = srcW + pad * 2;
      canvas.height = srcH + pad * 2;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const steps = 12;
      for (let i = 0; i < steps; i++) {
        const angle = (i / steps) * Math.PI * 2;
        const ox = Math.cos(angle) * thicknessPx;
        const oy = Math.sin(angle) * thicknessPx;
        ctx.drawImage(maskCanvas, pad + ox, pad + oy, srcW, srcH);
      }
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = colorHex;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const outTex = pixi.Texture.from(canvas);
      persistentOutlineCache.set(key, outTex);
      return outTex;
    } catch {
      return null;
    }
  }

  function getSoftRadialGlowTexture(key: string, centerRgba: string, midRgba: string, edgeRgba: string): import('pixi.js').Texture | null {
    if (!pixi || typeof document === 'undefined') return null;
    const cached = persistentRadialGlowCache.get(key);
    if (cached && !cached.destroyed) return cached;
    try {
      const w = 256;
      const h = 128;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.save();
      ctx.scale(1, h / w);
      const grad = ctx.createRadialGradient(w / 2, w / 2, 4, w / 2, w / 2, w / 2);
      grad.addColorStop(0, centerRgba);
      grad.addColorStop(0.45, midRgba);
      grad.addColorStop(1, edgeRgba);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, w);
      ctx.restore();
      const tex = pixi.Texture.from(canvas);
      persistentRadialGlowCache.set(key, tex);
      return tex;
    } catch {
      return null;
    }
  }

  function addCoverSprite(
    layer: Container,
    tex: import('pixi.js').Texture,
    alpha = 1
  ): { x: number; y: number; width: number; height: number; scale: number } {
    const sp = new pixi!.Sprite(tex);
    const tw = Math.max(1, tex.width || REF_W);
    const th = Math.max(1, tex.height || REF_H);
    const scale = Math.max(viewW / tw, viewH / th);
    const drawW = tw * scale;
    const drawH = th * scale;
    const drawX = (viewW - drawW) / 2;
    const drawY = (viewH - drawH) / 2;
    sp.x = drawX;
    sp.y = drawY;
    sp.width = drawW;
    sp.height = drawH;
    sp.alpha = alpha;
    layer.addChild(sp);
    return { x: drawX, y: drawY, width: drawW, height: drawH, scale };
  }

  function projectPanoramicPoint(rx: number, ry: number, worldW: number): { x: number; y: number } {
    return {
      x: (rx / CAMP_REF_W) * worldW,
      y: (ry / REF_H) * viewH,
    };
  }

  function mapX(rx: number): number {
    return (rx / REF_W) * viewW;
  }

  function mapY(ry: number): number {
    return (ry / REF_H) * viewH;
  }

  function nextEmberRand(): number {
    emberSeed = (emberSeed * 1664525 + 1013904223) >>> 0;
    return emberSeed / 0xffffffff;
  }

  function getFirePos(): { x: number; y: number } {
    return projectPanoramicPoint(CAMP_FIRE_REF_X, CAMP_FIRE_REF_Y, getCampWorldW());
  }

  function resetEmber(e: EmberParticle, initialSpread = false): void {
    const p = activeCookerVfx;
    const anchor = computeCookerAnchorPoint(cookerAnchorX, cookerAnchorY, cookerAnchorSize, p.emitterRelX, p.emitterRelY);
    const spreadW = Math.max(8, cookerAnchorSize * p.spreadXRatio);
    e.gfx.x = anchor.x + (nextEmberRand() - 0.5) * spreadW;
    e.gfx.y = anchor.y - (initialSpread ? nextEmberRand() * p.initialScatterY : nextEmberRand() * 5);
    e.gfx.scale.set(1);
    e.vx = p.vxBase + (nextEmberRand() - 0.5) * p.vxJitter;
    e.vy = -(p.vyMin + nextEmberRand() * p.vyJitter);
    e.maxLife = p.lifeMin + Math.floor(nextEmberRand() * p.lifeJitter);
    e.life = initialSpread ? Math.floor(nextEmberRand() * e.maxLife) : e.maxLife;
  }

  function syncEmbers(enabled: boolean): void {
    if (!emberLayer || !pixi) return;
    emberLayer.eventMode = 'none';
    if (!enabled) {
      clearContainer(emberLayer);
      embers.length = 0;
      activeEmberMode = null;
      emberLayer.x = 0;
      return;
    }
    const p = activeCookerVfx;
    if (embers.length === 0 || activeEmberMode !== p.mode) {
      clearContainer(emberLayer);
      embers.length = 0;
      activeEmberMode = p.mode;
      for (let i = 0; i < p.particleCount; i++) {
        const gfx = new pixi.Graphics();
        const r = p.radiusMin + (i % 3) * p.radiusStep;
        const col = p.colors[i % p.colors.length]!;
        if (p.mode === 'embers') {
          gfx.circle(0, 0, r).fill({ color: col, alpha: p.peakAlpha });
        } else {
          // Soft multi-ring puff for gentle copper-pot steam / chimney smoke
          gfx.circle(0, 0, r * 1.35).fill({ color: col, alpha: p.peakAlpha * 0.45 });
          gfx.circle(0, 0, r * 0.85).fill({ color: col, alpha: p.peakAlpha });
        }
        emberLayer.addChild(gfx);
        const e: EmberParticle = { gfx, vx: 0, vy: -0.4, life: 40, maxLife: 80 };
        resetEmber(e, true);
        embers.push(e);
      }
    }
  }

  function syncCampNavArrows(enabled: boolean): void {
    if (!campNavLayer || !pixi) return;
    clearContainer(campNavLayer);
    leftArrowBtn = null;
    rightArrowBtn = null;
    if (!enabled || getCampMaxScrollX() <= 8) return;

    const makeArrow = (dir: -1 | 1): Container => {
      const btn = new pixi!.Container();
      btn.x = dir < 0 ? 22 : viewW - 22;
      btn.y = viewH / 2;
      btn.eventMode = 'static';
      btn.cursor = 'pointer';
      btn.alpha = 0.88;

      const bg = new pixi!.Graphics();
      bg.circle(0, 0, 18)
        .fill({ color: 0x14110e, alpha: 0.88 })
        .stroke({ color: 0xd4a359, width: 1.6 });
      btn.addChild(bg);

      const chevron = new pixi!.Graphics();
      if (dir < 0) {
        chevron.moveTo(3.5, -6.5).lineTo(-4.5, 0).lineTo(3.5, 6.5).stroke({ color: 0xfef08a, width: 2.4, cap: 'round', join: 'round' });
      } else {
        chevron.moveTo(-3.5, -6.5).lineTo(4.5, 0).lineTo(-3.5, 6.5).stroke({ color: 0xfef08a, width: 2.4, cap: 'round', join: 'round' });
      }
      btn.addChild(chevron);

      btn.on('pointerover', () => {
        btn.alpha = 1.0;
        btn.scale.set(1.06);
      });
      btn.on('pointerout', () => {
        btn.alpha = 0.88;
        btn.scale.set(1);
      });
      btn.on('pointertap', (ev) => {
        ev.stopPropagation();
        campTargetScrollX = clampCampScroll(campTargetScrollX + dir * Math.round(viewW * 0.42));
      });
      return btn;
    };

    leftArrowBtn = makeArrow(-1);
    rightArrowBtn = makeArrow(1);
    campNavLayer.addChild(leftArrowBtn, rightArrowBtn);
  }

  function spawnFloatingDamage(text: string, color: number, x: number, y: number): void {
    if (!fxLayer) return;
    const lbl = new pixi!.Text({
      text,
      style: new pixi!.TextStyle({
        fontFamily: 'ui-monospace, Menlo, monospace',
        fontSize: 22,
        fontWeight: '800',
        fill: color,
      }),
    });
    lbl.x = x;
    lbl.y = y;
    lbl.anchor.set(0.5);
    fxLayer.addChild(lbl);
    let life = 28;
    const tick = () => {
      life -= 1;
      lbl.y -= 1.1;
      lbl.alpha = Math.max(0, life / 28);
      if (life <= 0) {
        app?.ticker.remove(tick);
        lbl.destroy();
      }
    };
    app?.ticker.add(tick);
  }

  function drawCamp(vm: GameViewModel): void {
    if (!rootLayer || !pixi) return;
    const night = vm.clock.isNight;
    const winter = vm.clock.season === 'winter';
    const worldW = getCampWorldW();
    const maxScroll = getCampMaxScrollX();

    if (!campScrollInitialized) {
      campScrollX = maxScroll / 2;
      campTargetScrollX = maxScroll / 2;
      campScrollInitialized = true;
    } else {
      campScrollX = clampCampScroll(campScrollX);
      campTargetScrollX = clampCampScroll(campTargetScrollX);
    }

    // Fallback panoramic sky + ground
    const horizonY = Math.round(viewH * 0.62);
    const bg = new pixi.Graphics();
    bg.rect(0, 0, worldW, horizonY).fill(night ? 0x101526 : winter ? 0x5c6d7e : 0x3f4e59);
    bg.rect(0, horizonY, worldW, viewH - horizonY).fill(winter ? 0x9aa8b8 : 0x26221b);
    rootLayer.addChild(bg);

    // Native 21:9 panoramic camp backdrop (single continuous sprite, cover-fitted with zero seams & zero black bars)
    const campTex = manifest.scenes.campBackdrop ? getCachedTexture(manifest.scenes.campBackdrop) : undefined;
    if (campTex) {
      const tw = Math.max(1, campTex.width || CAMP_REF_W);
      const th = Math.max(1, campTex.height || REF_H);
      const scale = Math.max(worldW / tw, viewH / th);
      const drawW = tw * scale;
      const drawH = th * scale;
      const bgSp = new pixi.Sprite(campTex);
      bgSp.x = (worldW - drawW) / 2;
      bgSp.y = (viewH - drawH) / 2;
      bgSp.width = drawW;
      bgSp.height = drawH;
      bgSp.alpha = night ? 0.80 : 0.98;
      rootLayer.addChild(bgSp);

      if (night) {
        const tint = new pixi.Graphics();
        tint.rect(0, 0, worldW, viewH).fill({ color: 0x090d1a, alpha: 0.24 });
        rootLayer.addChild(tint);
      }
    }

    const vpScale = Math.max(0.82, Math.min(1.26, viewH / REF_H));
    const fire = projectPanoramicPoint(CAMP_FIRE_REF_X, CAMP_FIRE_REF_Y, worldW);

    // Resolve central cooker tier VFX profile (data-driven by role & upgrade level, zero hardcoded building IDs)
    const cookerView = vm.camp.find((b) => b.role === 'cooker');
    const cookerOwned = Boolean(cookerView?.owned);
    const cookerUpgLevel = cookerView
      ? (cookerView.upgradeLevel ?? (vm.upgrades.find((u) => u.baseBuildingId === cookerView.buildingId)?.currentLevel ?? 0))
      : 0;
    activeCookerVfx = resolveCookerVfxProfile(cookerOwned, cookerUpgLevel);

    // Compute exact central cooker/bonfire anchor coordinates (used for both glow & particles across all resolutions)
    if (cookerOwned && cookerView && manifest.hasBuildingSlot(cookerView.buildingId)) {
      const cVis = manifest.resolveBuilding(cookerView.buildingId, 0);
      const cPos = projectPanoramicPoint(cVis.x, cVis.y, worldW);
      cookerAnchorX = cPos.x;
      cookerAnchorY = cPos.y;
      cookerAnchorSize = 108 * vpScale;
    } else {
      cookerAnchorX = fire.x;
      cookerAnchorY = fire.y - 12 * vpScale;
      cookerAnchorSize = 104 * vpScale;
    }

    // Natural ground contact shadow strictly beneath the central bonfire/cooker
    const groundShadowTex = getSoftRadialGlowTexture(
      'camp_ground_shadow',
      'rgba(9, 8, 6, 0.42)',
      'rgba(9, 8, 6, 0.16)',
      'rgba(9, 8, 6, 0)'
    );
    if (groundShadowTex) {
      const shSp = new pixi.Sprite(groundShadowTex);
      shSp.anchor.set(0.5, 0.5);
      shSp.x = fire.x;
      shSp.y = fire.y + 12 * vpScale;
      shSp.width = 128 * vpScale;
      shSp.height = 46 * vpScale;
      rootLayer.addChild(shSp);
    }

    // Tier-aware feathered radial-gradient firelight (open bonfire vs tight hearth firebox glow)
    const glowCfg = activeCookerVfx.glow;
    const glowPos = computeCookerAnchorPoint(cookerAnchorX, cookerAnchorY, cookerAnchorSize, glowCfg.relX, glowCfg.relY);
    const glow = new pixi.Container();
    glow.label = 'campfire_glow';
    glow.eventMode = 'none';
    const fireGlowTex = getSoftRadialGlowTexture(
      `camp_fire_glow_${activeCookerVfx.mode}_${night ? 'night' : 'day'}`,
      night ? glowCfg.nightInner : glowCfg.dayInner,
      night ? glowCfg.nightMid : glowCfg.dayMid,
      'rgba(234, 88, 12, 0)'
    );
    if (fireGlowTex) {
      const glowSp = new pixi.Sprite(fireGlowTex);
      glowSp.anchor.set(0.5, 0.5);
      glowSp.x = glowPos.x;
      glowSp.y = glowPos.y;
      glowSp.width = cookerAnchorSize * glowCfg.widthRatio;
      glowSp.height = cookerAnchorSize * glowCfg.heightRatio;
      glow.addChild(glowSp);
    }
    if (activeCookerVfx.renderLayer === 'behind') {
      rootLayer.addChild(glow);
    }

    // For open fire / Lv.0, mount embers behind the cauldron/bonfire
    if (emberLayer && activeCookerVfx.renderLayer === 'behind') {
      emberLayer.x = 0;
      rootLayer.addChild(emberLayer);
    }
    if (!cookerOwned) {
      const bonfireTex = getCachedTexture(manifest.scenes.campBonfire);
      if (bonfireTex) {
        const bfNode = new pixi.Container();
        bfNode.x = fire.x;
        bfNode.y = fire.y - 12 * vpScale;
        const bfSize = 104 * vpScale;
        const bfSp = new pixi.Sprite(bonfireTex);
        bfSp.anchor.set(0.5, 0.56);
        bfSp.width = bfSize;
        bfSp.height = bfSize;
        bfNode.addChild(bfSp);
        if (cookerView?.unlocked) {
          bfNode.eventMode = 'static';
          bfNode.cursor = 'pointer';
          const hoverHint = new pixi.Container();
          hoverHint.visible = false;
          hoverHint.y = bfSize * 0.42;
          const hText = cookerView.canBuild ? '可建 · 炊具' : '+ 炊具';
          const hw = Math.max(74, hText.length * 11 + 16);
          const hBg = new pixi.Graphics();
          hBg.roundRect(-hw / 2, -10, hw, 20, 9).fill({ color: 0x12100d, alpha: 0.92 }).stroke({ color: cookerView.canBuild ? 0xf59e0b : 0x6b6052, width: 1.1 });
          hoverHint.addChild(hBg);
          const hLbl = new pixi.Text({
            resolution: dpr,
            text: hText,
            style: new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 10.5, fill: cookerView.canBuild ? 0xfde68a : 0xe7e0d4, fontWeight: '600' }),
          });
          hLbl.anchor.set(0.5);
          hoverHint.addChild(hLbl);
          bfNode.addChild(hoverHint);
          bfNode.on('pointerover', () => {
            bfNode.scale.set(1.03);
            hoverHint.visible = true;
          });
          bfNode.on('pointerout', () => {
            bfNode.scale.set(1);
            hoverHint.visible = false;
          });
          bfNode.on('pointertap', () => {
            if (dragMoved) return;
            if (onOpenBuild) onOpenBuild(cookerView.buildingId);
            else onDispatch({ type: 'BUILD_OR_UPGRADE', buildingId: cookerView.buildingId });
          });
        }
        rootLayer.addChild(bfNode);
      }
    }

    // Render owned buildings + unlocked unbuilt ground foundation markers, Y-sorted by perspective depth
    const visibleBuildings = vm.camp
      .filter((b) => manifest.hasBuildingSlot(b.buildingId) && (b.owned || (b.unlocked && b.role !== 'cooker')))
      .map((b, idx) => ({ b, vis: manifest.resolveBuilding(b.buildingId, idx) }))
      .sort((a, b) => a.vis.y - b.vis.y);

    visibleBuildings.forEach(({ b, vis }) => {
      const isCooker = b.role === 'cooker';
      const pos = projectPanoramicPoint(vis.x, vis.y, worldW);
      const depthScale = 0.86 + Math.max(0, Math.min(1, (vis.y - 315) / 115)) * 0.20;
      const node = new pixi!.Container();
      node.x = pos.x;
      node.y = pos.y;
      node.eventMode = 'static';
      node.cursor = 'pointer';

      const upgLevel = b.upgradeLevel ?? (vm.upgrades.find((u) => u.baseBuildingId === b.buildingId)?.currentLevel ?? 0);
      const resolvedSpriteUrl = manifest.resolveBuildingSprite(b.buildingId, upgLevel) ?? vis.spriteUrl;
      const bTex = resolvedSpriteUrl ? getCachedTexture(resolvedSpriteUrl) : undefined;
      if (b.owned && bTex) {
        const spriteSize = (isCooker ? 108 : 74 * depthScale) * vpScale;
        if (!isCooker) {
          const shadow = new pixi!.Graphics();
          shadow
            .ellipse(0, spriteSize * 0.34, spriteSize * 0.44, spriteSize * 0.13)
            .fill({ color: 0x090806, alpha: 0.55 });
          node.addChild(shadow);
        }

        const anchorY = isCooker ? 0.54 : 0.5;
        // Hover-only 2px warm amber-gold outline (no pale sticker border at rest)
        const hoverOutlineTex = resolvedSpriteUrl
          ? getProceduralOutlineTexture(resolvedSpriteUrl, bTex, '#F6C86E', 2.0)
          : null;

        let hoverOutlineSp: import('pixi.js').Sprite | null = null;
        if (hoverOutlineTex) {
          hoverOutlineSp = new pixi!.Sprite(hoverOutlineTex);
          hoverOutlineSp.anchor.set(0.5, anchorY);
          hoverOutlineSp.width = spriteSize * 1.03;
          hoverOutlineSp.height = spriteSize * 1.03;
          hoverOutlineSp.alpha = 0.92;
          hoverOutlineSp.visible = false;
          node.addChild(hoverOutlineSp);
        }

        const sp = new pixi!.Sprite(bTex);
        sp.anchor.set(0.5, anchorY);
        sp.width = spriteSize;
        sp.height = spriteSize;
        node.addChild(sp);

        node.on('pointerover', () => {
          if (hoverOutlineSp) hoverOutlineSp.visible = true;
          sp.tint = 0xfffbeb;
          node.scale.set(1.03);
        });
        node.on('pointerout', () => {
          if (hoverOutlineSp) hoverOutlineSp.visible = false;
          sp.tint = 0xffffff;
          node.scale.set(1);
        });

        const labelText = b.displayLabel || b.name;
        const labelW = Math.max(66, labelText.length * 11 + 22);
        const labelY = isCooker ? spriteSize * 0.48 : spriteSize * 0.44;
        const tagBg = new pixi!.Graphics();
        tagBg
          .roundRect(-labelW / 2, labelY - 10, labelW, 20, 10)
          .fill({ color: 0x100e0c, alpha: 0.84 })
          .stroke({ color: 0x2dd4bf, width: 1 });
        node.addChild(tagBg);

        const txt = new pixi!.Text({
          resolution: dpr,
          text: labelText,
          style: new pixi!.TextStyle({
            fontFamily: 'Inter, system-ui, sans-serif',
            fontSize: 10.5,
            fill: 0x5eead4,
            fontWeight: '600',
          }),
        });
        txt.anchor.set(0.5);
        txt.y = labelY;
        node.addChild(txt);
      } else if (b.owned) {
        const g = new pixi!.Graphics();
        if (vis.shape === 'tent') {
          g.poly([0, -28, 34, 14, -34, 14]).fill(vis.color).stroke({ color: 0x1c1917, width: 2 });
        } else if (vis.shape === 'chest') {
          g.roundRect(-28, -14, 56, 28, 5).fill(vis.color).stroke({ color: 0xf59e0b, width: 2 });
        } else {
          g.roundRect(-32, -16, 64, 32, 6).fill(vis.color).stroke({ color: 0x1c1917, width: 2 });
        }
        node.addChild(g);

        const labelText = b.displayLabel || b.name;
        const labelW = Math.max(66, labelText.length * 11 + 22);
        const tagBg = new pixi!.Graphics();
        tagBg
          .roundRect(-labelW / 2, 22, labelW, 20, 10)
          .fill({ color: 0x100e0c, alpha: 0.84 })
          .stroke({ color: 0x2dd4bf, width: 1 });
        node.addChild(tagBg);
        const txt = new pixi!.Text({
          resolution: dpr,
          text: labelText,
          style: new pixi!.TextStyle({
            fontFamily: 'Inter, system-ui, sans-serif',
            fontSize: 10.5,
            fill: 0x5eead4,
            fontWeight: '600',
          }),
        });
        txt.anchor.set(0.5);
        txt.y = 32;
        node.addChild(txt);
      } else {
        // Restrained but clearly legible unbuilt plot foundation + default dark-wood signboard (alpha 0.85 at rest, 1.0 + gold border on hover)
        const plotW = Math.round(42 * depthScale * vpScale);
        const plotH = Math.round(14 * depthScale * vpScale);
        const plotWrap = new pixi!.Container();
        plotWrap.alpha = 0.72;

        const plot = new pixi!.Graphics();
        plot
          .roundRect(-plotW / 2, -plotH / 2 + 10, plotW, plotH, 4)
          .fill({ color: 0x14110e, alpha: 0.52 })
          .stroke({ color: b.canBuild ? 0xf6c86e : 0xa89b84, width: 1.2 });
        const stakeCoords: Array<[number, number]> = [
          [-plotW / 2 + 2, -plotH / 2 + 10],
          [plotW / 2 - 2, -plotH / 2 + 10],
          [-plotW / 2 + 2, plotH / 2 + 10],
          [plotW / 2 - 2, plotH / 2 + 10],
        ];
        for (const [sx, sy] of stakeCoords) {
          plot.rect(sx - 1.5, sy - 6, 3, 7).fill({ color: 0xa68a64, alpha: 0.95 });
        }
        plotWrap.addChild(plot);
        node.addChild(plotWrap);

        // Always-visible compact dark translucent wooden signboard (alpha 0.85)
        const plotSign = new pixi!.Container();
        plotSign.alpha = 0.85;
        plotSign.y = -10;
        const labelText = `+ ${b.name}`;
        const dotPad = b.canBuild ? 12 : 0;
        const pillW = Math.max(68, labelText.length * 10.5 + 18 + dotPad);
        const pillBg = new pixi!.Graphics();
        pillBg
          .roundRect(-pillW / 2, -10, pillW, 20, 7)
          .fill({ color: 0x14110e, alpha: 0.78 })
          .stroke({ color: b.canBuild ? 0xf6c86e : 0xb8aa94, width: b.canBuild ? 1.3 : 1.0 });
        plotSign.addChild(pillBg);

        const hoverBorder = new pixi!.Graphics();
        hoverBorder
          .roundRect(-pillW / 2, -10, pillW, 20, 7)
          .stroke({ color: 0xf6c86e, width: 1.6 });
        hoverBorder.visible = false;
        plotSign.addChild(hoverBorder);

        if (b.canBuild) {
          const beacon = new pixi!.Graphics();
          beacon.label = 'plot_build_beacon';
          beacon.circle(-pillW / 2 + 9, 0, 4.8).fill({ color: 0xf6c86e, alpha: 0.32 });
          beacon.circle(-pillW / 2 + 9, 0, 2.3).fill({ color: 0xfef08a, alpha: 0.96 });
          plotSign.addChild(beacon);
        }

        const signTxt = new pixi!.Text({
          resolution: dpr,
          text: labelText,
          style: new pixi!.TextStyle({
            fontFamily: 'Inter, system-ui, sans-serif',
            fontSize: 10.5,
            fill: b.canBuild ? 0xfde68a : 0xe7dfd2,
            fontWeight: '600',
          }),
        });
        signTxt.anchor.set(0.5);
        signTxt.x = b.canBuild ? 5 : 0;
        plotSign.addChild(signTxt);
        node.addChild(plotSign);

        node.hitArea = new pixi!.Rectangle(-Math.max(plotW, pillW) / 2 - 8, -24, Math.max(plotW, pillW) + 16, plotH + 46);
        node.on('pointerover', () => {
          plotWrap.alpha = 1.0;
          plotSign.alpha = 1.0;
          hoverBorder.visible = true;
        });
        node.on('pointerout', () => {
          plotWrap.alpha = 0.72;
          plotSign.alpha = 0.85;
          hoverBorder.visible = false;
        });
      }

      node.on('pointertap', () => {
        if (dragMoved) return;
        if (b.owned && onSelectBuilding) {
          onSelectBuilding(b.buildingId);
        } else if (onOpenBuild) {
          onOpenBuild(b.buildingId);
        } else {
          onDispatch({ type: 'BUILD_OR_UPGRADE', buildingId: b.buildingId });
        }
      });
      rootLayer?.addChild(node);
    });

    // For Lv.1+ enclosed hearths & chimney stoves, mount hearth-only glow and pot steam / chimney smoke above the sprite
    if (activeCookerVfx.renderLayer === 'front') {
      rootLayer.addChild(glow);
      if (emberLayer) {
        emberLayer.x = 0;
        rootLayer.addChild(emberLayer);
      }
    }

    rootLayer.x = -Math.round(campScrollX);
  }

  function drawMap(vm: GameViewModel): void {
    if (!rootLayer || !pixi) return;
    rootLayer.x = 0;
    const bg = new pixi.Graphics();
    bg.rect(0, 0, viewW, viewH).fill(0x1a1713);
    rootLayer.addChild(bg);

    const mapTex = manifest.scenes.worldMapBackdrop ? getCachedTexture(manifest.scenes.worldMapBackdrop) : undefined;
    if (mapTex) {
      addCoverSprite(rootLayer, mapTex, 0.94);
    }

    const unlockedPlaces = vm.places.filter((p) => p.unlocked);
    const homeRaw = manifest.resolvePlace('home', 0);
    const homePos = { x: mapX(homeRaw.x), y: mapY(homeRaw.y) };

    const activePos =
      vm.scene.current === 'home'
        ? { x: homePos.x, y: homePos.y }
        : (() => {
            const idx = unlockedPlaces.findIndex((p) => p.placeId === vm.scene.placeId);
            if (idx < 0) return { x: homePos.x, y: homePos.y };
            const raw = manifest.resolvePlace(unlockedPlaces[idx]!.placeId, idx + 1);
            return { x: mapX(raw.x), y: mapY(raw.y) };
          })();

    const lines = new pixi.Graphics();
    unlockedPlaces.forEach((p, i) => {
      const raw = manifest.resolvePlace(p.placeId, i + 1);
      const px = mapX(raw.x);
      const py = mapY(raw.y);
      const isActive = vm.scene.placeId === p.placeId;
      lines
        .moveTo(homePos.x, homePos.y)
        .lineTo(px, py)
        .stroke({ color: isActive ? 0xf59e0b : 0x7c6f5b, width: isActive ? 2.6 : 1.6, alpha: isActive ? 0.9 : 0.55 });
    });
    rootLayer.addChild(lines);

    const hoverRoute = new pixi.Graphics();
    hoverRoute.label = 'map_hover_route';
    rootLayer.addChild(hoverRoute);

    const drawNode = (
      id: string,
      name: string,
      sub: string,
      x: number,
      y: number,
      color: number,
      active: boolean,
      isNew: boolean
    ) => {
      const c = new pixi!.Container();
      c.x = x;
      c.y = y;
      c.eventMode = 'static';
      c.cursor = 'pointer';

      if (active) {
        const compass = new pixi!.Graphics();
        compass.label = 'map_compass_ring';
        for (let seg = 0; seg < 12; seg++) {
          const a0 = (seg / 12) * Math.PI * 2;
          const a1 = a0 + (Math.PI * 2) / 24;
          compass.moveTo(Math.cos(a0) * 26, Math.sin(a0) * 26).arc(0, 0, 26, a0, a1).stroke({ color: 0xd4a359, width: 1.4, alpha: 0.85 });
        }
        c.addChild(compass);

        const pin = new pixi!.Graphics();
        pin.label = 'map_loc_pin';
        pin.poly([0, -2, -5, -11, 5, -11]).fill(0xfde68a).stroke({ color: 0x1c1917, width: 1 });
        pin.y = -24;
        c.addChild(pin);
      }

      const g = new pixi!.Graphics();
      g.circle(0, 0, active ? 18 : 14)
        .fill({ color: 0x1b1814, alpha: 0.94 })
        .stroke({ color, width: active ? 3 : 2 });
      g.circle(0, 0, active ? 6 : 4.5).fill(color);
      c.addChild(g);

      if (isNew) {
        const badgeBg = new pixi!.Graphics();
        badgeBg.roundRect(10, -24, 32, 15, 7).fill(0x16a34a);
        c.addChild(badgeBg);
        const badgeTxt = new pixi!.Text({
          resolution: dpr,
          text: 'NEW',
          style: new pixi!.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 9, fontWeight: '800', fill: 0xffffff }),
        });
        badgeTxt.anchor.set(0.5);
        badgeTxt.x = 26;
        badgeTxt.y = -16.5;
        c.addChild(badgeTxt);
      }

      const pillW = Math.max(74, name.length * 14 + 18);
      const lblBg = new pixi!.Graphics();
      lblBg
        .roundRect(-pillW / 2, 20, pillW, sub ? 32 : 20, 7)
        .fill({ color: 0x12100d, alpha: 0.86 })
        .stroke({ color: active ? color : 0x3b352e, width: 1 });
      c.addChild(lblBg);

      const lbl = new pixi!.Text({
        resolution: dpr,
        text: name,
        style: new pixi!.TextStyle({
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 11.5,
          fill: active ? 0xfef3c7 : 0xf2ede4,
          fontWeight: '700',
        }),
      });
      lbl.anchor.set(0.5);
      lbl.y = sub ? 29 : 30;
      c.addChild(lbl);

      if (sub) {
        const st = new pixi!.Text({
          resolution: dpr,
          text: sub,
          style: new pixi!.TextStyle({
            fontFamily: 'Inter, system-ui, sans-serif',
            fontSize: 9.5,
            fill: 0xa69c8e,
            fontWeight: '500',
          }),
        });
        st.anchor.set(0.5);
        st.y = 43;
        c.addChild(st);
      }

      if (!active) {
        c.on('pointerover', () => {
          hoverRoute.clear();
          hoverRoute
            .moveTo(activePos.x, activePos.y)
            .lineTo(x, y)
            .stroke({ color: 0xfde68a, width: 3, alpha: 0.92 });
        });
        c.on('pointerout', () => {
          hoverRoute.clear();
        });
      }
      c.on('pointertap', () => {
        if (id === '__market__') {
          if (onOpenMarket) onOpenMarket();
        } else if (id === 'home') onDispatch({ type: 'RETURN_HOME' });
        else onDispatch({ type: 'TRAVEL_TO', placeId: id });
      });
      rootLayer?.addChild(c);
    };

    drawNode('home', '营地', '安全据点', homePos.x, homePos.y, 0x2dd4bf, vm.scene.current === 'home', false);
    unlockedPlaces.forEach((p, i) => {
      const raw = manifest.resolvePlace(p.placeId, i + 1);
      const shortRes = p.resourceSummary.split(' · ')[0] ?? '';
      const sub = `${p.timeNeed}h · ${shortRes}`;
      drawNode(p.placeId, p.name, sub, mapX(raw.x), mapY(raw.y), raw.color, vm.scene.placeId === p.placeId, p.isNew);
    });
    if (vm.market.unlocked) {
      const anchorId = vm.market.anchorPlaceId;
      const anchorIdx = anchorId ? unlockedPlaces.findIndex((p) => p.placeId === anchorId) : -1;
      const anchorRaw = anchorIdx >= 0 && anchorId ? manifest.resolvePlace(anchorId, anchorIdx + 1) : { x: homeRaw.x + 110, y: homeRaw.y - 30 };
      const mx = Math.min(viewW - 60, mapX(anchorRaw.x) + 86);
      const my = Math.max(60, mapY(anchorRaw.y) - 26);
      drawNode('__market__', '集市', '以物易物', mx, my, 0xf59e0b, false, true);
    }

    const legendBg = new pixi.Graphics();
    legendBg
      .roundRect(14, viewH - 34, 178, 22, 8)
      .fill({ color: 0x12100d, alpha: 0.82 })
      .stroke({ color: 0x3b352e, width: 1 });
    rootLayer.addChild(legendBg);
    const legend = new pixi.Text({
      resolution: dpr,
      text: `已解锁地点：${unlockedPlaces.length} / ${vm.places.length}`,
      style: new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 10.5, fill: 0xd6cfc2, fontWeight: '600' }),
    });
    legend.x = 24;
    legend.y = viewH - 29;
    rootLayer.addChild(legend);
  }

  function drawDungeon(vm: GameViewModel): void {
    if (!rootLayer || !pixi) return;
    rootLayer.x = 0;
    const bg = new pixi.Graphics();
    bg.rect(0, 0, viewW, viewH).fill(0x0f0d0c);
    rootLayer.addChild(bg);

    const dngTex = manifest.scenes.dungeonCorridor ? getCachedTexture(manifest.scenes.dungeonCorridor) : undefined;
    if (dngTex) {
      addCoverSprite(rootLayer, dngTex, 0.94);
    }

    const headPill = new pixi.Graphics();
    headPill
      .roundRect(viewW / 2 - 165, 16, 330, 32, 16)
      .fill({ color: 0x100e0c, alpha: 0.78 })
      .stroke({ color: 0x574636, width: 1 });
    rootLayer.addChild(headPill);

    const head = new pixi.Text({
      resolution: dpr,
      text: `古老地牢 · 第 ${vm.dungeon.stairCount} / ${vm.dungeon.maxFloor} 层 · 第 ${vm.dungeon.roomCount} 室`,
      style: new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 13.5, fontWeight: '700', fill: 0xfde68a }),
    });
    head.anchor.set(0.5);
    head.x = viewW / 2;
    head.y = 32;
    rootLayer.addChild(head);

    const barW = Math.min(468, viewW - 24);
    const barH = 50;
    const barY = viewH - 64;
    const bar = new pixi.Graphics();
    bar
      .roundRect(viewW / 2 - barW / 2, barY, barW, barH, 14)
      .fill({ color: 0x100e0c, alpha: 0.80 })
      .stroke({ color: 0x443c33, width: 1 });
    rootLayer.addChild(bar);

    const span = Math.min(148, Math.round(barW / 3 - 8));
    const portals: Array<{ label: string; x: number; color: number; action: 'next_room' | 'next_stair' | 'leave' }> = [
      { label: '探索下一室', x: viewW / 2 - span, color: 0xd95d24, action: 'next_room' },
      { label: '下潜下一层', x: viewW / 2, color: 0xef4444, action: 'next_stair' },
      { label: '撤离回营地', x: viewW / 2 + span, color: 0x2dd4bf, action: 'leave' },
    ];
    for (const pt of portals) {
      const c = new pixi.Container();
      c.x = pt.x;
      c.y = barY + barH / 2;
      c.eventMode = 'static';
      c.cursor = 'pointer';
      const box = new pixi.Graphics();
      box
        .roundRect(-64, -17, 128, 34, 9)
        .fill({ color: 0x1e1a16, alpha: 0.90 })
        .stroke({ color: pt.color, width: 1.6 });
      c.addChild(box);
      const lbl = new pixi.Text({
        resolution: dpr,
        text: pt.label,
        style: new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 12, fill: 0xf2ede4, fontWeight: '600' }),
      });
      lbl.anchor.set(0.5);
      c.addChild(lbl);
      c.on('pointertap', () => {
        if (!vm.dungeon.active && pt.action !== 'leave') {
          onDispatch({ type: 'DUNGEON_STEP', action: 'enter' });
        } else {
          onDispatch({ type: 'DUNGEON_STEP', action: pt.action });
        }
      });
      rootLayer.addChild(c);
    }
  }

  function drawBattle(vm: GameViewModel): void {
    if (!rootLayer || !pixi) return;
    rootLayer.x = 0;
    const b = vm.battle;
    const bg = new pixi.Graphics();
    bg.rect(0, 0, viewW, viewH).fill(0x14110f);
    rootLayer.addChild(bg);

    const retScene = b?.returnScene;
    const bgUrl =
      retScene?.current === 'dungeon'
        ? manifest.scenes.dungeonCorridor
        : retScene?.current === 'home'
          ? manifest.scenes.campBackdrop
          : manifest.resolvePlaceBackdrop(retScene?.placeId ?? vm.scene.placeId);
    const bgTex = bgUrl ? getCachedTexture(bgUrl) : undefined;
    if (bgTex) {
      addCoverSprite(rootLayer, bgTex, 0.78);
    }
    const vignette = new pixi.Graphics();
    vignette.rect(0, 0, viewW, viewH).fill({ color: 0x090807, alpha: 0.44 });
    vignette.rect(0, 0, viewW, viewH).stroke({ color: 0x040302, width: 28, alpha: 0.65 });
    rootLayer.addChild(vignette);

    const cx = viewW / 2;
    const cy = viewH / 2;
    const cardOffset = Math.min(180, Math.max(120, Math.round(viewW * 0.24)));
    const pCenterX = cx - cardOffset;
    const mCenterX = cx + cardOffset;
    const cardTop = Math.round(cy - 118);

    const pHpInt = Math.round(vm.player.vitals.hp);
    const pMaxInt = Math.round(vm.player.maxVitals.hp);
    const pPct = Math.max(0, Math.min(1, pHpInt / Math.max(1, pMaxInt)));
    const pCard = new pixi.Graphics();
    pCard.roundRect(pCenterX - 95, cardTop, 190, 236, 14).fill({ color: 0x1c1917, alpha: 0.92 }).stroke({ color: 0x2dd4bf, width: 2 });
    pCard.roundRect(pCenterX - 72, cardTop + 188, 144, 10, 5).fill(0x292524);
    pCard.roundRect(pCenterX - 72, cardTop + 188, Math.round(144 * pPct), 10, 5).fill(0x2dd4bf);
    rootLayer.addChild(pCard);

    const pUrl = manifest.resolvePlayerPortrait();
    const pTex = pUrl ? getCachedTexture(pUrl) : undefined;
    if (pTex) {
      const pSp = new pixi.Sprite(pTex);
      pSp.anchor.set(0.5);
      pSp.x = pCenterX;
      pSp.y = cardTop + 80;
      pSp.width = 132;
      pSp.height = 132;
      rootLayer.addChild(pSp);
    }

    const pTitle = new pixi.Text({
      resolution: dpr,
      text: '冒险者',
      style: new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 14, fontWeight: '700', fill: 0x99f6e4 }),
    });
    pTitle.anchor.set(0.5);
    pTitle.x = pCenterX;
    pTitle.y = cardTop + 164;
    rootLayer.addChild(pTitle);

    const pLbl = new pixi.Text({
      resolution: dpr,
      text: `HP ${pHpInt} / ${pMaxInt}`,
      style: labelStyle!,
    });
    pLbl.anchor.set(0.5);
    pLbl.x = pCenterX;
    pLbl.y = cardTop + 216;
    rootLayer.addChild(pLbl);

    const vsTxt = new pixi.Text({
      resolution: dpr,
      text: 'VS',
      style: new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 24, fontWeight: '900', fill: 0xfde68a }),
    });
    vsTxt.anchor.set(0.5);
    vsTxt.x = cx;
    vsTxt.y = cy - 16;
    rootLayer.addChild(vsTxt);

    if (b) {
      const distTxt = new pixi.Text({
        resolution: dpr,
        text: `距离 ${Math.round(b.distance ?? b.monsterRange ?? 10)}m`,
        style: new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 11.5, fontWeight: '600', fill: 0xd6cfc2 }),
      });
      distTxt.anchor.set(0.5);
      distTxt.x = cx;
      distTxt.y = cy + 16;
      rootLayer.addChild(distTxt);
    }

    const mHpInt = Math.round(b?.monsterHp ?? 0);
    const mMaxInt = Math.round(b?.monsterMaxHp ?? 1);
    const card = new pixi.Graphics();
    card.roundRect(mCenterX - 95, cardTop, 190, 236, 14).fill({ color: 0x251c1a, alpha: 0.92 }).stroke({ color: b ? 0xef4444 : 0x57534e, width: 2.2 });
    if (b) {
      const pct = Math.max(0, Math.min(1, mHpInt / Math.max(1, mMaxInt)));
      card.roundRect(mCenterX - 72, cardTop + 188, 144, 10, 5).fill(0x3b2320);
      card.roundRect(mCenterX - 72, cardTop + 188, Math.round(144 * pct), 10, 5).fill(0xef4444);
    }
    rootLayer.addChild(card);

    if (b?.monsterId) {
      const mVis = manifest.resolveMonster(b.monsterId);
      const mTex = mVis.spriteUrl ? getCachedTexture(mVis.spriteUrl) : undefined;
      if (mTex) {
        const sp = new pixi.Sprite(mTex);
        sp.anchor.set(0.5);
        sp.x = mCenterX;
        sp.y = cardTop + 80;
        sp.width = 132;
        sp.height = 132;
        if (mVis.tint) sp.tint = mVis.tint;
        rootLayer.addChild(sp);
      }
    }

    const mTitle = new pixi.Text({
      resolution: dpr,
      text: b ? (b.monsterName ?? '未知怪物') : '当前无战斗',
      style: new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 14, fontWeight: '700', fill: 0xfca5a5 }),
    });
    mTitle.anchor.set(0.5);
    mTitle.x = mCenterX;
    mTitle.y = cardTop + 164;
    rootLayer.addChild(mTitle);

    const mHp = new pixi.Text({
      resolution: dpr,
      text: b ? `HP ${mHpInt} / ${mMaxInt}` : '在野外探索中可能触发遭遇战',
      style: labelStyle!,
    });
    mHp.anchor.set(0.5);
    mHp.x = mCenterX;
    mHp.y = cardTop + 216;
    rootLayer.addChild(mHp);
  }

  function syncWeatherParticles(enabled: boolean, weatherType: string, isWinter: boolean): void {
    if (!particleLayer || !pixi) return;
    const mode = !enabled
      ? 'none'
      : weatherType === 'rain'
        ? 'rain'
        : weatherType === 'wind'
          ? 'wind'
          : weatherType === 'cold_snap' || isWinter
            ? 'snow'
            : weatherType === 'heatwave'
              ? 'heatwave'
              : 'none';

    if (mode === activeWeatherMode) return;
    activeWeatherMode = mode;
    clearContainer(particleLayer);
    snowflakes.length = 0;
    if (mode === 'none') return;

    const count = mode === 'rain' ? 38 : mode === 'wind' ? 22 : mode === 'snow' ? 28 : 16;
    for (let i = 0; i < count; i++) {
      const gfx = new pixi.Graphics();
      if (mode === 'rain') {
        gfx.moveTo(0, 0).lineTo(-3, 12).stroke({ color: 0x93c5fd, width: 1.2, alpha: 0.55 });
        snowflakes.push({ gfx, vy: 4.5 + (i % 3) * 1.4, vx: -1.4 });
      } else if (mode === 'wind') {
        gfx.moveTo(0, 0).lineTo(18 + (i % 3) * 8, 1.5).stroke({ color: 0xd6cfc2, width: 1.1, alpha: 0.35 });
        snowflakes.push({ gfx, vy: 0.25, vx: 3.4 + (i % 3) * 1.1 });
      } else if (mode === 'heatwave') {
        gfx.circle(0, 0, 1.4 + (i % 2) * 0.8).fill({ color: 0xfdba74, alpha: 0.32 });
        snowflakes.push({ gfx, vy: -(0.45 + (i % 3) * 0.25), vx: (i % 2 === 0 ? 0.2 : -0.2) });
      } else {
        gfx.circle(0, 0, (i % 3) + 1.4).fill({ color: 0xffffff, alpha: 0.78 });
        snowflakes.push({ gfx, vy: 0.7 + (i % 3) * 0.45, vx: -0.4 + (i % 2) * 0.65 });
      }
      gfx.x = (i * 53) % Math.max(1, viewW);
      gfx.y = (i * 37) % Math.max(1, viewH);
      particleLayer.addChild(gfx);
    }
  }

  function syncNightOverlay(vm: GameViewModel): void {
    if (!nightOverlayLayer || !pixi) return;
    clearContainer(nightOverlayLayer);
    if (!vm.clock.isNight || vm.scene.current === 'home') return;

    const sanRatio = Math.max(0, Math.min(1, vm.player.vitals.san / Math.max(1, vm.player.maxVitals.san)));
    const veilAlpha = Math.round((0.26 + (1 - sanRatio) * 0.34) * 100) / 100;

    const veil = new pixi.Graphics();
    veil.rect(0, 0, viewW, viewH).fill({ color: 0x050814, alpha: veilAlpha });
    veil.rect(0, 0, viewW, viewH).stroke({ color: 0x020308, width: 34, alpha: Math.min(0.85, veilAlpha + 0.25) });
    veil.rect(14, 14, viewW - 28, viewH - 28).stroke({ color: 0x040712, width: 18, alpha: Math.min(0.7, veilAlpha + 0.12) });
    nightOverlayLayer.addChild(veil);

    const warnPill = new pixi.Graphics();
    warnPill
      .roundRect(viewW - 234, 12, 222, 26, 13)
      .fill({ color: 0x0d1020, alpha: 0.88 })
      .stroke({ color: 0x6366f1, width: 1, alpha: 0.7 });
    nightOverlayLayer.addChild(warnPill);

    const warnText = new pixi.Text({
      resolution: dpr,
      text: t('ui.nightWarning'),
      style: new pixi.TextStyle({
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 11.5,
        fill: 0xc7d2fe,
        fontWeight: '600',
      }),
    });
    warnText.anchor.set(0.5);
    warnText.x = viewW - 123;
    warnText.y = 25;
    nightOverlayLayer.addChild(warnText);
  }

  function drawPlace(vm: GameViewModel): void {
    if (!rootLayer || !pixi) return;
    rootLayer.x = 0;
    const night = vm.clock.isNight;
    const bg = new pixi.Graphics();
    bg.rect(0, 0, viewW, viewH).fill(night ? 0x0d111d : 0x1e221b);
    rootLayer.addChild(bg);

    const url = manifest.resolvePlaceBackdrop(vm.scene.placeId);
    const tex = url ? getCachedTexture(url) : undefined;
    if (tex) {
      addCoverSprite(rootLayer, tex, night ? 0.72 : 0.94);
    }
    const scrim = new pixi.Graphics();
    scrim.rect(0, 0, viewW, viewH).fill({ color: 0x0b0a08, alpha: night ? 0.36 : 0.24 });
    rootLayer.addChild(scrim);
  }

  function redraw(): void {
    if (!mounted || !rootLayer || !currentVm) return;
    if (emberLayer && emberLayer.parent === rootLayer) {
      rootLayer.removeChild(emberLayer);
    }
    clearContainer(rootLayer);
    const activeTab: VisualTab = currentVm.battle ? 'battle' : currentVm.dungeon.active ? 'dungeon' : currentTab;
    if (activeTab === 'battle') drawBattle(currentVm);
    else if (activeTab === 'dungeon') drawDungeon(currentVm);
    else if (activeTab === 'place') drawPlace(currentVm);
    else if (activeTab === 'map') drawMap(currentVm);
    else drawCamp(currentVm);
    syncEmbers(activeTab === 'camp');
    syncCampNavArrows(activeTab === 'camp');
    syncWeatherParticles(activeTab === 'camp' || activeTab === 'place', currentVm.clock.weather.type, currentVm.clock.season === 'winter');
    syncNightOverlay(currentVm);
  }

  return {
    async mount(hostEl: HTMLElement): Promise<void> {
      try {
        pixi = await import('pixi.js');
        labelStyle = new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 12, fill: 0xf2ede4, fontWeight: '600' });
        viewW = Math.max(320, Math.round(hostEl.clientWidth || REF_W));
        viewH = Math.max(240, Math.round(hostEl.clientHeight || REF_H));
        const nextApp = new pixi.Application();
        await nextApp.init({
          width: viewW,
          height: viewH,
          backgroundColor: 0x11100e,
          antialias: true,
          autoDensity: true,
          resolution: dpr,
          roundPixels: true,
        });
        nextApp.canvas.style.width = '100%';
        nextApp.canvas.style.height = '100%';
        nextApp.canvas.style.display = 'block';
        hostEl.innerHTML = '';
        hostEl.appendChild(nextApp.canvas);
        boundHostEl = hostEl;

        rootLayer = new pixi.Container();
        emberLayer = new pixi.Container();
        particleLayer = new pixi.Container();
        nightOverlayLayer = new pixi.Container();
        campNavLayer = new pixi.Container();
        fxLayer = new pixi.Container();
        nextApp.stage.addChild(rootLayer, particleLayer, nightOverlayLayer, campNavLayer, fxLayer);

        // Immediate subtle dark loading indicator before first scene textures finish
        const loadingText = new pixi.Text({
          text: '正在加载场景…',
          style: new pixi.TextStyle({
            fontFamily: 'Inter, system-ui, sans-serif',
            fontSize: 13,
            fill: 0xa89f91,
            fontWeight: '500',
          }),
        });
        loadingText.anchor.set(0.5);
        loadingText.x = viewW / 2;
        loadingText.y = viewH / 2;
        rootLayer.addChild(loadingText);

        // Bind drag-to-pan and touchpad/wheel horizontal scrolling for panoramic camp
        const onPointerDown = (e: PointerEvent) => {
          if (e.button !== 0 || !isCampActive()) return;
          isDraggingCamp = true;
          dragMoved = false;
          dragStartClientX = e.clientX;
          dragStartScrollX = campTargetScrollX;
        };
        const onPointerMove = (e: PointerEvent) => {
          if (!isDraggingCamp || !isCampActive()) return;
          const dx = e.clientX - dragStartClientX;
          if (Math.abs(dx) > 5) dragMoved = true;
          campTargetScrollX = clampCampScroll(dragStartScrollX - dx);
        };
        const onPointerUp = () => {
          if (!isDraggingCamp) return;
          isDraggingCamp = false;
          if (dragMoved) {
            setTimeout(() => {
              dragMoved = false;
            }, 30);
          }
        };
        const onWheel = (e: WheelEvent) => {
          if (!isCampActive()) return;
          const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
          if (Math.abs(delta) < 0.5) return;
          e.preventDefault();
          campTargetScrollX = clampCampScroll(campTargetScrollX + delta * 0.9);
        };
        hostEl.addEventListener('pointerdown', onPointerDown);
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
        hostEl.addEventListener('wheel', onWheel, { passive: false });
        cleanupPanListeners = () => {
          hostEl.removeEventListener('pointerdown', onPointerDown);
          window.removeEventListener('pointermove', onPointerMove);
          window.removeEventListener('pointerup', onPointerUp);
          hostEl.removeEventListener('wheel', onWheel);
        };

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver((entries) => {
            const entry = entries[0];
            if (!entry || !app) return;
            const nextW = Math.max(320, Math.round(entry.contentRect.width));
            const nextH = Math.max(240, Math.round(entry.contentRect.height));
            if (nextW === viewW && nextH === viewH) return;
            const prevMax = Math.max(1, getCampMaxScrollX());
            const scrollRatio = campScrollX / prevMax;
            viewW = nextW;
            viewH = nextH;
            campScrollX = clampCampScroll(scrollRatio * getCampMaxScrollX());
            campTargetScrollX = campScrollX;
            app.renderer.resize(viewW, viewH);
            redraw();
          });
          resizeObserver.observe(hostEl);
        }

        nextApp.ticker.add(() => {
          firePhase += 0.06;
          const glow = rootLayer?.getChildByLabel('campfire_glow');
          if (glow) {
            const gCfg = activeCookerVfx.glow;
            glow.alpha = gCfg.baseAlpha + Math.sin(firePhase) * gCfg.pulseAmp + Math.sin(firePhase * 2.3) * (gCfg.pulseAmp * 0.42);
          }
          if (rootLayer) {
            const beaconPulse = 0.58 + Math.sin(firePhase * 0.85) * 0.38;
            for (const child of rootLayer.children) {
              const beacon = (child as Container).getChildByLabel?.('plot_build_beacon', true);
              if (beacon) beacon.alpha = beaconPulse;
            }
          }
          const compass = rootLayer?.getChildByLabel('map_compass_ring', true);
          if (compass) {
            compass.rotation += 0.005;
          }
          const pin = rootLayer?.getChildByLabel('map_loc_pin', true);
          if (pin) {
            pin.y = -24 + Math.sin(firePhase * 0.56) * 2.2;
          }

          // Smooth panoramic camp camera damping & edge arrow visibility
          if (isCampActive() && rootLayer) {
            campScrollX += (campTargetScrollX - campScrollX) * 0.18;
            if (Math.abs(campTargetScrollX - campScrollX) < 0.25) campScrollX = campTargetScrollX;
            const maxS = getCampMaxScrollX();
            const baseX = -Math.round(campScrollX);
            const shakeOffset = shakeFrames > 0 ? (shakeFrames % 2 === 0 ? 5 : -5) : 0;
            rootLayer.x = baseX + shakeOffset;
            if (leftArrowBtn) leftArrowBtn.visible = campScrollX > 4;
            if (rightArrowBtn) rightArrowBtn.visible = campScrollX < maxS - 4;
          } else if (shakeFrames > 0 && rootLayer) {
            rootLayer.x = shakeFrames % 2 === 0 ? 5 : -5;
          } else if (rootLayer && shakeFrames === 0 && !isCampActive()) {
            rootLayer.x = 0;
          }
          if (shakeFrames > 0) {
            shakeFrames -= 1;
          }

          const vfx = activeCookerVfx;
          for (const e of embers) {
            e.gfx.x += e.vx + Math.sin(firePhase * 0.7 + e.maxLife) * vfx.swayAmp;
            e.gfx.y += e.vy;
            e.life -= 1;
            const ratio = Math.max(0, e.life / e.maxLife);
            const age = 1 - ratio;
            const fadeEnvelope = age < 0.2 ? age / 0.2 : ratio / 0.8;
            e.gfx.alpha = Math.max(0, Math.min(1, fadeEnvelope));
            if (vfx.scaleGrowth > 0) {
              e.gfx.scale.set(1 + age * vfx.scaleGrowth);
            }
            if (e.life <= 0) resetEmber(e, false);
          }

          for (const f of snowflakes) {
            f.gfx.y += f.vy;
            f.gfx.x += f.vx;
            if (f.gfx.y > viewH) f.gfx.y = -4;
            if (f.gfx.y < -6) f.gfx.y = viewH + 2;
            if (f.gfx.x > viewW) f.gfx.x = 0;
            if (f.gfx.x < 0) f.gfx.x = viewW;
          }
        });

        app = nextApp;
        mounted = true;

        // Staged fast boot: load ONLY current scene essentials first, then silently preload remaining textures in chunks of 4
        const loadOne = async (url: string) => {
          const existing = textureCache.get(url);
          if (existing && !existing.destroyed) return;
          const tex = await pixi!.Assets.load<import('pixi.js').Texture>(url);
          if (tex && !tex.destroyed) textureCache.set(url, tex);
        };

        const allUrls = manifest.listReferencedSpriteUrls();
        const criticalSet = new Set<string>();
        const vmSnap = currentVm;
        if (vmSnap?.scene.current === 'place' && vmSnap.scene.placeId) {
          const placeUrl = manifest.resolvePlaceBackdrop(vmSnap.scene.placeId);
          if (placeUrl) criticalSet.add(placeUrl);
        } else {
          if (manifest.scenes.campBackdrop) criticalSet.add(manifest.scenes.campBackdrop);
          if (manifest.scenes.campBonfire) criticalSet.add(manifest.scenes.campBonfire);
          if (vmSnap) {
            for (const b of vmSnap.camp) {
              if (!b.owned) continue;
              const u = manifest.resolveBuildingSprite(b.buildingId, b.upgradeLevel);
              if (u) criticalSet.add(u);
            }
          }
        }
        const criticalUrls = [...criticalSet];
        const backgroundUrls = allUrls.filter((u) => !criticalSet.has(u));

        // Render immediately if we already have cached textures or after critical set resolves
        if (criticalUrls.length > 0) {
          void Promise.allSettled(criticalUrls.map(loadOne)).then(() => {
            if (mounted) redraw();
          });
        } else {
          redraw();
        }

        // Background batch preloader (concurrency = 4)
        const preloadBackground = async () => {
          const BATCH_SIZE = 4;
          for (let i = 0; i < backgroundUrls.length; i += BATCH_SIZE) {
            if (!mounted) return;
            const batch = backgroundUrls.slice(i, i + BATCH_SIZE);
            await Promise.allSettled(batch.map(loadOne));
            if (mounted) redraw();
          }
        };
        void preloadBackground();
      } catch {
        mounted = false;
      }
    },

    update(vm: GameViewModel, tab: VisualTab, events?: readonly DomainEvent[]): void {
      const wasCamp = isCampActive();
      currentVm = vm;
      currentTab = tab;
      if (!wasCamp && isCampActive()) {
        // Re-center on central bonfire when returning to camp
        campScrollInitialized = false;
      }
      redraw();
      if (mounted && events) {
        for (const ev of events) {
          if (ev.type === 'COMBAT_HIT') {
            shakeFrames = 8;
            if (ev.actor === 'player') spawnFloatingDamage(`-${ev.damage}`, 0xf87171, viewW * 0.72, viewH * 0.42);
            else spawnFloatingDamage(`-${ev.damage}`, 0xfbbf24, viewW * 0.28, viewH * 0.40);
          }
        }
      }
    },

    destroy(): void {
      mounted = false;
      if (cleanupPanListeners) {
        cleanupPanListeners();
        cleanupPanListeners = null;
      }
      boundHostEl = null;
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      snowflakes.length = 0;
      embers.length = 0;
      if (app) {
        app.destroy(true, { children: true });
        app = null;
      }
      rootLayer = null;
      emberLayer = null;
      particleLayer = null;
      nightOverlayLayer = null;
      campNavLayer = null;
      leftArrowBtn = null;
      rightArrowBtn = null;
      fxLayer = null;
    },
  };
}
