import { t } from '@kubition/application';
import type { Application, Container, Graphics, TextStyle } from 'pixi.js';
import type { DomainEvent, GameCommand, GameViewModel } from '@kubition/application';
import type { AssetManifestPort } from '../assets/manifest.js';

export type VisualTab = 'camp' | 'map' | 'place' | 'dungeon' | 'battle';

export interface PixiStageController {
  mount(hostEl: HTMLElement): Promise<void>;
  update(vm: GameViewModel, tab: VisualTab, events?: readonly DomainEvent[]): void;
  destroy(): void;
}

const W = 760;
const H = 475;
const FIRE_X = W / 2;
const FIRE_Y = 376;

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
  const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
  let fxLayer: Container | null = null;
  let mounted = false;
  let currentVm: GameViewModel | null = null;
  let currentTab: VisualTab = 'camp';
  const snowflakes: Array<{ gfx: Graphics; vy: number; vx: number }> = [];
  let activeWeatherMode = '';
  const embers: EmberParticle[] = [];
  let firePhase = 0;
  let emberSeed = 13;
  let shakeFrames = 0;
  let pixi: typeof import('pixi.js') | null = null;
  let labelStyle: TextStyle | null = null;
  const textureCache = new Map<string, import('pixi.js').Texture>();

  function clearContainer(c: Container): void {
    const removed = c.removeChildren();
    for (const child of removed) child.destroy({ children: true });
  }

  function nextEmberRand(): number {
    emberSeed = (emberSeed * 1664525 + 1013904223) >>> 0;
    return emberSeed / 0xffffffff;
  }

  function resetEmber(e: EmberParticle, initialSpread = false): void {
    e.gfx.x = FIRE_X + (nextEmberRand() - 0.5) * 34;
    e.gfx.y = FIRE_Y - 4 - (initialSpread ? nextEmberRand() * 70 : nextEmberRand() * 10);
    e.vx = (nextEmberRand() - 0.5) * 0.35;
    e.vy = -(0.45 + nextEmberRand() * 0.75);
    e.maxLife = 55 + Math.floor(nextEmberRand() * 55);
    e.life = initialSpread ? Math.floor(nextEmberRand() * e.maxLife) : e.maxLife;
  }

  function syncEmbers(enabled: boolean): void {
    if (!emberLayer || !pixi) return;
    if (!enabled) {
      clearContainer(emberLayer);
      embers.length = 0;
      return;
    }
    if (embers.length === 0) {
      for (let i = 0; i < 18; i++) {
        const gfx = new pixi.Graphics();
        const r = 1.1 + (i % 3) * 0.65;
        const col = i % 3 === 0 ? 0xfef08a : i % 3 === 1 ? 0xfb923c : 0xf97316;
        gfx.circle(0, 0, r).fill({ color: col, alpha: 0.9 });
        emberLayer.addChild(gfx);
        const e: EmberParticle = { gfx, vx: 0, vy: -0.6, life: 40, maxLife: 80 };
        resetEmber(e, true);
        embers.push(e);
      }
    }
  }

  function spawnFloatingDamage(text: string, color: number, x: number, y: number): void {
    if (!fxLayer) return;
    const t = new pixi!.Text({
      text,
      style: new pixi!.TextStyle({
        fontFamily: 'ui-monospace, Menlo, monospace',
        fontSize: 22,
        fontWeight: '800',
        fill: color,
      }),
    });
    t.x = x;
    t.y = y;
    t.anchor.set(0.5);
    fxLayer.addChild(t);
    let life = 28;
    const tick = () => {
      life -= 1;
      t.y -= 1.1;
      t.alpha = Math.max(0, life / 28);
      if (life <= 0) {
        app?.ticker.remove(tick);
        t.destroy();
      }
    };
    app?.ticker.add(tick);
  }

  function drawCamp(vm: GameViewModel): void {
    if (!rootLayer || !pixi) return;
    const night = vm.clock.isNight;
    const winter = vm.clock.season === 'winter';

    // Fallback atmospheric sky + ground
    const bg = new pixi.Graphics();
    bg.rect(0, 0, W, 290).fill(night ? 0x101526 : winter ? 0x5c6d7e : 0x3f4e59);
    bg.rect(0, 290, W, H - 290).fill(winter ? 0x9aa8b8 : 0x26221b);
    rootLayer.addChild(bg);

    const campTex = manifest.scenes.campBackdrop ? textureCache.get(manifest.scenes.campBackdrop) : undefined;
    if (campTex) {
      const sp = new pixi.Sprite(campTex);
      sp.width = W;
      sp.height = H;
      sp.alpha = night ? 0.78 : 0.96;
      rootLayer.addChild(sp);
      if (night) {
        const tint = new pixi.Graphics();
        tint.rect(0, 0, W, H).fill({ color: 0x090d1a, alpha: 0.24 });
        rootLayer.addChild(tint);
      }
    }

    // Soft breathing warm firelight glow (no harsh triangle flames)
    const glow = new pixi.Container();
    glow.label = 'campfire_glow';
    const outerGlow = new pixi.Graphics();
    outerGlow.ellipse(FIRE_X, FIRE_Y, 118, 56).fill({ color: 0xea580c, alpha: night ? 0.26 : 0.16 });
    outerGlow.ellipse(FIRE_X, FIRE_Y - 4, 68, 34).fill({ color: 0xf97316, alpha: night ? 0.28 : 0.18 });
    outerGlow.ellipse(FIRE_X, FIRE_Y - 6, 30, 16).fill({ color: 0xfde047, alpha: night ? 0.30 : 0.20 });
    glow.addChild(outerGlow);
    rootLayer.addChild(glow);

    // Temperature capsule badge positioned cleanly below the stone firepit
    const tempText = `营地篝火 · ${vm.clock.envTemp}°C · ${vm.clock.weather.label}`;
    const pillW = 196;
    const pillH = 24;
    const pillY = 442;
    const pill = new pixi.Graphics();
    pill
      .roundRect(FIRE_X - pillW / 2, pillY - pillH / 2, pillW, pillH, 12)
      .fill({ color: 0x100e0c, alpha: 0.82 })
      .stroke({ color: 0x574636, width: 1 });
    rootLayer.addChild(pill);

    const fireLbl = new pixi.Text({
      resolution: dpr,
      text: tempText,
      style: new pixi.TextStyle({
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 11.5,
        fill: 0xfde68a,
        fontWeight: '600',
      }),
    });
    fireLbl.anchor.set(0.5);
    fireLbl.x = FIRE_X;
    fireLbl.y = pillY;
    rootLayer.addChild(fireLbl);

    // Render ONLY camp-slotted buildings that are owned or unlocked (7 fixed non-overlapping slots)
    const visibleBuildings = vm.camp.filter(
      (b) => manifest.hasBuildingSlot(b.buildingId) && (b.owned || b.unlocked)
    );
    visibleBuildings.forEach((b, idx) => {
      const vis = manifest.resolveBuilding(b.buildingId, idx);
      const node = new pixi!.Container();
      node.x = vis.x;
      node.y = vis.y;
      node.eventMode = 'static';
      node.cursor = 'pointer';

      const bTex = vis.spriteUrl ? textureCache.get(vis.spriteUrl) : undefined;
      if (b.owned && bTex) {
        // Subtle ground contact shadow beneath transparent PNG sprite
        const shadow = new pixi!.Graphics();
        shadow.ellipse(0, 26, 34, 10).fill({ color: 0x090806, alpha: 0.55 });
        node.addChild(shadow);

        const sp = new pixi!.Sprite(bTex);
        sp.anchor.set(0.5);
        sp.width = 76;
        sp.height = 76;
        node.addChild(sp);
      } else if (b.owned) {
        const g = new pixi!.Graphics();
        if (vis.shape === 'tent') {
          g.poly([0, -30, 36, 16, -36, 16]).fill(vis.color).stroke({ color: 0x1c1917, width: 2 });
        } else if (vis.shape === 'chest') {
          g.roundRect(-30, -16, 60, 32, 5).fill(vis.color).stroke({ color: 0xf59e0b, width: 2 });
        } else {
          g.roundRect(-34, -18, 68, 34, 6).fill(vis.color).stroke({ color: 0x1c1917, width: 2 });
        }
        node.addChild(g);
      } else {
        // Subtle dashed-feel translucent ground plot for unlocked unbuilt camp building
        const plot = new pixi!.Graphics();
        plot
          .ellipse(0, 14, 34, 14)
          .fill({ color: 0x141210, alpha: 0.45 })
          .stroke({ color: b.canBuild ? 0xd95d24 : 0x5c5347, width: 1.5 });
        node.addChild(plot);
      }

      const tagBg = new pixi!.Graphics();
      tagBg
        .roundRect(-48, 30, 96, 20, 10)
        .fill({ color: 0x100e0c, alpha: 0.84 })
        .stroke({ color: b.owned ? 0x2dd4bf : b.canBuild ? 0xd95d24 : 0x3b352e, width: 1 });
      node.addChild(tagBg);

      const txt = new pixi!.Text({
        resolution: dpr,
      text: b.owned ? `${b.name} Lv.${b.level}` : `+ ${b.name}`,
        style: new pixi!.TextStyle({
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 10.5,
          fill: b.owned ? 0x5eead4 : b.canBuild ? 0xfde68a : 0xa69c8e,
          fontWeight: '600',
        }),
      });
      txt.anchor.set(0.5);
      txt.y = 40;
      node.addChild(txt);

      node.on('pointertap', () => {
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
  }

  function drawMap(vm: GameViewModel): void {
    if (!rootLayer || !pixi) return;
    const bg = new pixi.Graphics();
    bg.rect(0, 0, W, H).fill(0x1a1713);
    rootLayer.addChild(bg);

    const mapTex = manifest.scenes.worldMapBackdrop ? textureCache.get(manifest.scenes.worldMapBackdrop) : undefined;
    if (mapTex) {
      const sp = new pixi.Sprite(mapTex);
      sp.width = W;
      sp.height = H;
      sp.alpha = 0.94;
      rootLayer.addChild(sp);
    }

    // Subtle dark header badge on map
    const unlockedPlaces = vm.places.filter((p) => p.unlocked);
    const homePos = manifest.resolvePlace('home', 0);

    const activePos =
      vm.scene.current === 'home'
        ? { x: homePos.x, y: homePos.y }
        : (() => {
            const idx = unlockedPlaces.findIndex((p) => p.placeId === vm.scene.placeId);
            return idx >= 0 ? manifest.resolvePlace(unlockedPlaces[idx]!.placeId, idx + 1) : { x: homePos.x, y: homePos.y };
          })();

    // Draw parchment ink routes from camp to each unlocked place
    const lines = new pixi.Graphics();
    unlockedPlaces.forEach((p, i) => {
      const pos = manifest.resolvePlace(p.placeId, i + 1);
      const isActive = vm.scene.placeId === p.placeId;
      lines
        .moveTo(homePos.x, homePos.y)
        .lineTo(pos.x, pos.y)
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
        const pulseOuter = new pixi!.Graphics();
        pulseOuter.label = 'map_pulse_outer';
        pulseOuter.circle(0, 0, 22).stroke({ color, width: 2.2, alpha: 0.85 });
        c.addChild(pulseOuter);

        const pulseInner = new pixi!.Graphics();
        pulseInner.label = 'map_pulse_inner';
        pulseInner.circle(0, 0, 24).fill({ color, alpha: 0.24 });
        c.addChild(pulseInner);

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

      const t = new pixi!.Text({
        resolution: dpr,
      text: name,
        style: new pixi!.TextStyle({
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 11.5,
          fill: active ? 0xfef3c7 : 0xf2ede4,
          fontWeight: '700',
        }),
      });
      t.anchor.set(0.5);
      t.y = sub ? 29 : 30;
      c.addChild(t);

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
      const pos = manifest.resolvePlace(p.placeId, i + 1);
      const shortRes = p.resourceSummary.split(' · ')[0] ?? '';
      const sub = `${p.timeNeed}h · ${shortRes}`;
      drawNode(p.placeId, p.name, sub, pos.x, pos.y, pos.color, vm.scene.placeId === p.placeId, p.isNew);
    });
    if (vm.market.unlocked) {
      const townIdx = unlockedPlaces.findIndex((p) => p.placeId === 'town');
      const anchor = townIdx >= 0 ? manifest.resolvePlace('town', townIdx + 1) : { x: homePos.x + 110, y: homePos.y - 30 };
      const mx = Math.min(W - 60, anchor.x + 86);
      const my = Math.max(60, anchor.y - 26);
      drawNode('__market__', '集市', '以物易物', mx, my, 0xf59e0b, false, true);
    }

    // Bottom-left legend showing discovered places progress
    const legendBg = new pixi.Graphics();
    legendBg
      .roundRect(14, H - 34, 178, 22, 8)
      .fill({ color: 0x12100d, alpha: 0.82 })
      .stroke({ color: 0x3b352e, width: 1 });
    rootLayer.addChild(legendBg);
    const legend = new pixi.Text({
      resolution: dpr,
      text: `已解锁地点：${unlockedPlaces.length} / ${vm.places.length}`,
      style: new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 10.5, fill: 0xd6cfc2, fontWeight: '600' }),
    });
    legend.x = 24;
    legend.y = H - 29;
    rootLayer.addChild(legend);
  }

  function drawDungeon(vm: GameViewModel): void {
    if (!rootLayer || !pixi) return;
    const bg = new pixi.Graphics();
    bg.rect(0, 0, W, H).fill(0x0f0d0c);
    rootLayer.addChild(bg);

    const dngTex = manifest.scenes.dungeonCorridor ? textureCache.get(manifest.scenes.dungeonCorridor) : undefined;
    if (dngTex) {
      const sp = new pixi.Sprite(dngTex);
      sp.width = W;
      sp.height = H;
      sp.alpha = 0.94;
      rootLayer.addChild(sp);
    }

    // Top translucent title pill (unobtrusive, leaves archway clear)
    const headPill = new pixi.Graphics();
    headPill
      .roundRect(W / 2 - 165, 16, 330, 32, 16)
      .fill({ color: 0x100e0c, alpha: 0.78 })
      .stroke({ color: 0x574636, width: 1 });
    rootLayer.addChild(headPill);

    const head = new pixi.Text({
      resolution: dpr,
      text: `古老地牢 · 第 ${vm.dungeon.stairCount} / ${vm.dungeon.maxFloor} 层 · 第 ${vm.dungeon.roomCount} 室`,
      style: new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 13.5, fontWeight: '700', fill: 0xfde68a }),
    });
    head.anchor.set(0.5);
    head.x = W / 2;
    head.y = 32;
    rootLayer.addChild(head);

    // Sleek bottom translucent action bar (never blocks the central corridor perspective)
    const barW = 468;
    const barH = 50;
    const barY = H - 64;
    const bar = new pixi.Graphics();
    bar
      .roundRect(W / 2 - barW / 2, barY, barW, barH, 14)
      .fill({ color: 0x100e0c, alpha: 0.80 })
      .stroke({ color: 0x443c33, width: 1 });
    rootLayer.addChild(bar);

    const portals: Array<{ label: string; x: number; color: number; action: 'next_room' | 'next_stair' | 'leave' }> = [
      { label: '探索下一室', x: W / 2 - 148, color: 0xd95d24, action: 'next_room' },
      { label: '下潜下一层', x: W / 2, color: 0xef4444, action: 'next_stair' },
      { label: '撤离回营地', x: W / 2 + 148, color: 0x2dd4bf, action: 'leave' },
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
      const t = new pixi.Text({
        resolution: dpr,
      text: pt.label,
        style: new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 12, fill: 0xf2ede4, fontWeight: '600' }),
      });
      t.anchor.set(0.5);
      c.addChild(t);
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
    const b = vm.battle;
    const bg = new pixi.Graphics();
    bg.rect(0, 0, W, H).fill(0x14110f);
    rootLayer.addChild(bg);

    const retScene = b?.returnScene;
    const bgUrl =
      retScene?.current === 'dungeon'
        ? manifest.scenes.dungeonCorridor
        : retScene?.current === 'home'
          ? manifest.scenes.campBackdrop
          : manifest.resolvePlaceBackdrop(retScene?.placeId ?? vm.scene.placeId);
    const bgTex = bgUrl ? textureCache.get(bgUrl) : undefined;
    if (bgTex) {
      const sp = new pixi.Sprite(bgTex);
      sp.width = W;
      sp.height = H;
      sp.alpha = 0.78;
      rootLayer.addChild(sp);
    }
    const vignette = new pixi.Graphics();
    vignette.rect(0, 0, W, H).fill({ color: 0x090807, alpha: 0.44 });
    vignette.rect(0, 0, W, H).stroke({ color: 0x040302, width: 28, alpha: 0.65 });
    rootLayer.addChild(vignette);

    const pHpInt = Math.round(vm.player.vitals.hp);
    const pMaxInt = Math.round(vm.player.maxVital);
    const pPct = Math.max(0, Math.min(1, pHpInt / Math.max(1, pMaxInt)));
    const pCard = new pixi.Graphics();
    pCard.roundRect(105, 112, 190, 236, 14).fill({ color: 0x1c1917, alpha: 0.92 }).stroke({ color: 0x2dd4bf, width: 2 });
    pCard.roundRect(128, 300, 144, 10, 5).fill(0x292524);
    pCard.roundRect(128, 300, Math.round(144 * pPct), 10, 5).fill(0x2dd4bf);
    rootLayer.addChild(pCard);

    const pUrl = manifest.resolvePlayerPortrait();
    const pTex = pUrl ? textureCache.get(pUrl) : undefined;
    if (pTex) {
      const pSp = new pixi.Sprite(pTex);
      pSp.anchor.set(0.5);
      pSp.x = 200;
      pSp.y = 192;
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
    pTitle.x = 200;
    pTitle.y = 276;
    rootLayer.addChild(pTitle);

    const pLbl = new pixi.Text({
      resolution: dpr,
      text: `HP ${pHpInt} / ${pMaxInt}`,
      style: labelStyle!,
    });
    pLbl.anchor.set(0.5);
    pLbl.x = 200;
    pLbl.y = 328;
    rootLayer.addChild(pLbl);

    const vsTxt = new pixi.Text({
      resolution: dpr,
      text: 'VS',
      style: new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 24, fontWeight: '900', fill: 0xfde68a }),
    });
    vsTxt.anchor.set(0.5);
    vsTxt.x = W / 2;
    vsTxt.y = 212;
    rootLayer.addChild(vsTxt);

    if (b) {
      const distTxt = new pixi.Text({
        resolution: dpr,
        text: `距离 ${Math.round(b.distance ?? b.monsterRange ?? 10)}m`,
        style: new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 11.5, fontWeight: '600', fill: 0xd6cfc2 }),
      });
      distTxt.anchor.set(0.5);
      distTxt.x = W / 2;
      distTxt.y = 244;
      rootLayer.addChild(distTxt);
    }

    const mHpInt = Math.round(b?.monsterHp ?? 0);
    const mMaxInt = Math.round(b?.monsterMaxHp ?? 1);
    const card = new pixi.Graphics();
    card.roundRect(465, 112, 190, 236, 14).fill({ color: 0x251c1a, alpha: 0.92 }).stroke({ color: b ? 0xef4444 : 0x57534e, width: 2.2 });
    if (b) {
      const pct = Math.max(0, Math.min(1, mHpInt / Math.max(1, mMaxInt)));
      card.roundRect(488, 300, 144, 10, 5).fill(0x3b2320);
      card.roundRect(488, 300, Math.round(144 * pct), 10, 5).fill(0xef4444);
    }
    rootLayer.addChild(card);

    if (b?.monsterId) {
      const mVis = manifest.resolveMonster(b.monsterId);
      const mTex = mVis.spriteUrl ? textureCache.get(mVis.spriteUrl) : undefined;
      if (mTex) {
        const sp = new pixi.Sprite(mTex);
        sp.anchor.set(0.5);
        sp.x = 560;
        sp.y = 192;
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
    mTitle.x = 560;
    mTitle.y = 276;
    rootLayer.addChild(mTitle);

    const mHp = new pixi.Text({
      resolution: dpr,
      text: b ? `HP ${mHpInt} / ${mMaxInt}` : '在野外探索中可能触发遭遇战',
      style: labelStyle!,
    });
    mHp.anchor.set(0.5);
    mHp.x = 560;
    mHp.y = 328;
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
      gfx.x = (i * 53) % W;
      gfx.y = (i * 37) % H;
      particleLayer.addChild(gfx);
    }
  }

  function syncNightOverlay(vm: GameViewModel): void {
    if (!nightOverlayLayer || !pixi) return;
    clearContainer(nightOverlayLayer);
    if (!vm.clock.isNight || vm.scene.current === 'home') return;

    const sanRatio = Math.max(0, Math.min(1, vm.player.vitals.san / Math.max(1, vm.player.maxVital)));
    const veilAlpha = Math.round((0.26 + (1 - sanRatio) * 0.34) * 100) / 100;

    const veil = new pixi.Graphics();
    veil.rect(0, 0, W, H).fill({ color: 0x050814, alpha: veilAlpha });
    // Soft outer vignette pressure bands
    veil.rect(0, 0, W, H).stroke({ color: 0x020308, width: 34, alpha: Math.min(0.85, veilAlpha + 0.25) });
    veil.rect(14, 14, W - 28, H - 28).stroke({ color: 0x040712, width: 18, alpha: Math.min(0.7, veilAlpha + 0.12) });
    nightOverlayLayer.addChild(veil);

    const warnPill = new pixi.Graphics();
    warnPill
      .roundRect(W - 234, 12, 222, 26, 13)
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
    warnText.x = W - 123;
    warnText.y = 25;
    nightOverlayLayer.addChild(warnText);
  }

  function drawPlace(vm: GameViewModel): void {
    if (!rootLayer || !pixi) return;
    const night = vm.clock.isNight;
    const bg = new pixi.Graphics();
    bg.rect(0, 0, W, H).fill(night ? 0x0d111d : 0x1e221b);
    rootLayer.addChild(bg);

    const url = manifest.resolvePlaceBackdrop(vm.scene.placeId);
    const tex = url ? textureCache.get(url) : undefined;
    if (tex) {
      const sp = new pixi.Sprite(tex);
      sp.width = W;
      sp.height = H;
      sp.alpha = night ? 0.72 : 0.94;
      rootLayer.addChild(sp);
    }
    const scrim = new pixi.Graphics();
    scrim.rect(0, 0, W, H).fill({ color: 0x0b0a08, alpha: night ? 0.36 : 0.24 });
    rootLayer.addChild(scrim);
  }

  function redraw(): void {
    if (!mounted || !rootLayer || !currentVm) return;
    clearContainer(rootLayer);
    const activeTab: VisualTab = currentVm.battle ? 'battle' : currentVm.dungeon.active ? 'dungeon' : currentTab;
    if (activeTab === 'battle') drawBattle(currentVm);
    else if (activeTab === 'dungeon') drawDungeon(currentVm);
    else if (activeTab === 'place') drawPlace(currentVm);
    else if (activeTab === 'map') drawMap(currentVm);
    else drawCamp(currentVm);
    syncEmbers(activeTab === 'camp');
    syncWeatherParticles(activeTab === 'camp' || activeTab === 'place', currentVm.clock.weather.type, currentVm.clock.season === 'winter');
    syncNightOverlay(currentVm);
  }

  return {
    async mount(hostEl: HTMLElement): Promise<void> {
      try {
        pixi = await import('pixi.js');
        for (const url of manifest.listReferencedSpriteUrls()) {
          try {
            const tex = await pixi.Assets.load<import('pixi.js').Texture>(url);
            if (tex) textureCache.set(url, tex);
          } catch {
            // Fallback to vector drawing if texture unavailable
          }
        }
        labelStyle = new pixi.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 12, fill: 0xf2ede4, fontWeight: '600' });
        const nextApp = new pixi.Application();
        await nextApp.init({
          width: W,
          height: H,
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

        rootLayer = new pixi.Container();
        emberLayer = new pixi.Container();
        particleLayer = new pixi.Container();
        nightOverlayLayer = new pixi.Container();
        fxLayer = new pixi.Container();
        nextApp.stage.addChild(rootLayer, emberLayer, particleLayer, nightOverlayLayer, fxLayer);

        nextApp.ticker.add(() => {
          firePhase += 0.06;
          const glow = rootLayer?.getChildByLabel('campfire_glow');
          if (glow) {
            glow.alpha = 0.80 + Math.sin(firePhase) * 0.14 + Math.sin(firePhase * 2.3) * 0.06;
          }
          const pulseOuter = rootLayer?.getChildByLabel('map_pulse_outer', true);
          if (pulseOuter) {
            const p = (firePhase * 0.35) % 1;
            const sc = 0.95 + p * 0.95;
            pulseOuter.scale.set(sc, sc);
            pulseOuter.alpha = (1 - p) * 0.72;
          }
          const pulseInner = rootLayer?.getChildByLabel('map_pulse_inner', true);
          if (pulseInner) {
            const b = 0.94 + Math.sin(firePhase * 1.1) * 0.1;
            pulseInner.scale.set(b, b);
            pulseInner.alpha = 0.22 + Math.sin(firePhase * 1.1) * 0.1;
          }
          const compass = rootLayer?.getChildByLabel('map_compass_ring', true);
          if (compass) {
            compass.rotation += 0.012;
          }
          const pin = rootLayer?.getChildByLabel('map_loc_pin', true);
          if (pin) {
            pin.y = -24 + Math.sin(firePhase * 1.4) * 2.6;
          }

          for (const e of embers) {
            e.gfx.x += e.vx + Math.sin(firePhase + e.maxLife) * 0.15;
            e.gfx.y += e.vy;
            e.life -= 1;
            const t = e.life / e.maxLife;
            e.gfx.alpha = t > 0.8 ? (1 - t) * 4 : Math.max(0, t);
            if (e.life <= 0) resetEmber(e, false);
          }

          for (const f of snowflakes) {
            f.gfx.y += f.vy;
            f.gfx.x += f.vx;
            if (f.gfx.y > H) f.gfx.y = -4;
            if (f.gfx.y < -6) f.gfx.y = H + 2;
            if (f.gfx.x > W) f.gfx.x = 0;
            if (f.gfx.x < 0) f.gfx.x = W;
          }
          if (shakeFrames > 0 && rootLayer) {
            shakeFrames -= 1;
            rootLayer.x = shakeFrames > 0 ? (shakeFrames % 2 === 0 ? 5 : -5) : 0;
          }
        });

        app = nextApp;
        mounted = true;
        redraw();
      } catch {
        mounted = false;
      }
    },

    update(vm: GameViewModel, tab: VisualTab, events?: readonly DomainEvent[]): void {
      currentVm = vm;
      currentTab = tab;
      redraw();
      if (mounted && events) {
        for (const ev of events) {
          if (ev.type === 'COMBAT_HIT') {
            shakeFrames = 8;
            if (ev.actor === 'player') spawnFloatingDamage(`-${ev.damage}`, 0xf87171, 550, 200);
            else spawnFloatingDamage(`-${ev.damage}`, 0xfbbf24, 210, 190);
          }
        }
      }
    },

    destroy(): void {
      mounted = false;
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
      fxLayer = null;
    },
  };
}
