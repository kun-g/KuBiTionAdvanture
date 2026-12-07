import type { Application, Container, Graphics, Text, TextStyle } from 'pixi.js';
import type { DomainEvent, GameCommand, GameViewModel } from '@kubition/application';
import type { AssetManifestPort } from '../assets/manifest.js';

export type VisualTab = 'camp' | 'map' | 'dungeon' | 'battle';

export interface PixiStageController {
  mount(hostEl: HTMLElement): Promise<void>;
  update(vm: GameViewModel, tab: VisualTab, events?: readonly DomainEvent[]): void;
  destroy(): void;
}

const W = 760;
const H = 475;

export function createPixiStage(
  manifest: AssetManifestPort,
  onDispatch: (cmd: GameCommand) => void
): PixiStageController {
  let app: Application | null = null;
  let rootLayer: Container | null = null;
  let particleLayer: Container | null = null;
  let fxLayer: Container | null = null;
  let mounted = false;
  let currentVm: GameViewModel | null = null;
  let currentTab: VisualTab = 'camp';
  const snowflakes: Array<{ gfx: Graphics; vy: number; vx: number }> = [];
  let fireFlicker = 0;
  let shakeFrames = 0;
  let pixi: typeof import('pixi.js') | null = null;
  let labelStyle: TextStyle | null = null;
  const textureCache = new Map<string, import('pixi.js').Texture>();

  function clearContainer(c: Container): void {
    const removed = c.removeChildren();
    for (const child of removed) child.destroy({ children: true });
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
    if (!rootLayer) return;
    const night = vm.clock.isNight;
    const winter = vm.clock.season === 'winter';

    // Sky + ground
    const bg = new pixi!.Graphics();
    bg.rect(0, 0, W, 290).fill(night ? 0x101526 : winter ? 0x5c6d7e : 0x475966);
    bg.rect(0, 290, W, H - 290).fill(winter ? 0xbecad8 : 0x2c2820);
    bg.ellipse(W / 2, 375, 290, 72).fill({ color: winter ? 0x94a3b8 : 0x1e1b16, alpha: 0.6 });

    // Distant silhouette mountains
    bg.poly([0, 290, 120, 210, 260, 268, 415, 195, 580, 262, 760, 200, 760, 290]).fill({
      color: night ? 0x171c2c : 0x313836,
      alpha: 0.85,
    });

    // Sun or Moon
    bg.circle(670, 62, night ? 16 : 22).fill({ color: night ? 0xfef3c7 : 0xfde68a, alpha: 0.9 });
    rootLayer.addChild(bg);
    const campTex = manifest.scenes.campBackdrop ? textureCache.get(manifest.scenes.campBackdrop) : undefined;
    if (campTex && pixi) {
      const sp = new pixi.Sprite(campTex);
      sp.width = W;
      sp.height = H;
      sp.alpha = night ? 0.62 : 0.88;
      rootLayer.addChild(sp);
    }

    // Central animated campfire
    const fire = new pixi!.Graphics();
    fire.circle(W / 2, 355, 86).fill({ color: 0xf97316, alpha: night ? 0.34 : 0.18 });
    fire.poly([W / 2, 316, W / 2 + 16, 356, W / 2 - 16, 356]).fill(0xf97316);
    fire.poly([W / 2, 330, W / 2 + 8, 355, W / 2 - 8, 355]).fill(0xfde047);
    fire.label = 'campfire';
    rootLayer.addChild(fire);

    const fireLbl = new pixi!.Text({ text: `营地篝火 · ${vm.clock.envTemp}°C`, style: labelStyle! });
    fireLbl.anchor.set(0.5);
    fireLbl.x = W / 2;
    fireLbl.y = 382;
    rootLayer.addChild(fireLbl);

    // Interactive buildings from ViewModel
    const visibleBuildings = vm.camp.filter((b) => b.buildingId !== 'build').slice(0, 6);
    visibleBuildings.forEach((b, idx) => {
      const vis = manifest.resolveBuilding(b.buildingId, idx);
      const node = new pixi!.Container();
      node.x = vis.x;
      node.y = vis.y;
      node.eventMode = 'static';
      node.cursor = 'pointer';

      const g = new pixi!.Graphics();
      const bTex = vis.spriteUrl ? textureCache.get(vis.spriteUrl) : undefined;
      if (b.owned && bTex && pixi) {
        const sp = new pixi.Sprite(bTex);
        sp.anchor.set(0.5);
        sp.width = 76;
        sp.height = 76;
        node.addChild(sp);
      } else if (b.owned) {
        if (vis.shape === 'tent') {
          g.poly([0, -34, 42, 16, -42, 16]).fill(vis.color).stroke({ color: 0x1c1917, width: 2 });
        } else if (vis.shape === 'chest') {
          g.roundRect(-34, -18, 68, 36, 5).fill(vis.color).stroke({ color: 0xf59e0b, width: 2 });
        } else {
          g.roundRect(-40, -20, 80, 36, 6).fill(vis.color).stroke({ color: 0x1c1917, width: 2 });
        }
      } else {
        g.roundRect(-40, -18, 80, 34, 7).stroke({ color: b.canBuild ? 0xd95d24 : 0x6b645c, width: 2 });
      }
      node.addChild(g);

      const tagBg = new pixi!.Graphics();
      tagBg.roundRect(-52, 22, 104, 22, 6).fill({ color: 0x100f0d, alpha: 0.8 });
      node.addChild(tagBg);

      const txt = new pixi!.Text({
        text: b.owned ? `${b.name} Lv.${b.level}` : `+ ${b.name}`,
        style: new pixi!.TextStyle({
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 11,
          fill: b.owned ? 0x2dd4bf : b.canBuild ? 0xfde68a : 0xa69c8e,
          fontWeight: '600',
        }),
      });
      txt.anchor.set(0.5);
      txt.y = 33;
      node.addChild(txt);

      node.on('pointertap', () => {
        if (b.buildingId === 'sleepPlace' && b.owned) {
          onDispatch({ type: 'SLEEP', hours: 6 });
        } else {
          onDispatch({ type: 'BUILD_OR_UPGRADE', buildingId: b.buildingId });
        }
      });
      rootLayer?.addChild(node);
    });
  }

  function drawMap(vm: GameViewModel): void {
    if (!rootLayer) return;
    const bg = new pixi!.Graphics();
    bg.rect(0, 0, W, H).fill(0x181613);
    rootLayer.addChild(bg);

    const homePos = manifest.resolvePlace('home', 0);
    const mapPlaces = vm.places.slice(0, 6);
    const lines = new pixi!.Graphics();
    mapPlaces.forEach((p, i) => {
      const pos = manifest.resolvePlace(p.placeId, i + 1);
      lines.moveTo(homePos.x, homePos.y).lineTo(pos.x, pos.y).stroke({ color: 0x3e3830, width: 2 });
    });
    rootLayer.addChild(lines);

    const drawNode = (id: string, name: string, x: number, y: number, color: number, active: boolean) => {
      const c = new pixi!.Container();
      c.x = x;
      c.y = y;
      c.eventMode = 'static';
      c.cursor = 'pointer';

      const g = new pixi!.Graphics();
      g.circle(0, 0, active ? 24 : 18).fill(0x25221d).stroke({ color, width: active ? 3.5 : 2 });
      c.addChild(g);

      const t = new pixi!.Text({ text: name, style: labelStyle! });
      t.anchor.set(0.5);
      t.y = 32;
      c.addChild(t);

      c.on('pointertap', () => {
        if (id === 'home') onDispatch({ type: 'RETURN_HOME' });
        else onDispatch({ type: 'TRAVEL_TO', placeId: id });
      });
      rootLayer?.addChild(c);
    };

    drawNode('home', '营地', homePos.x, homePos.y, 0x2dd4bf, vm.scene.current === 'home');
    mapPlaces.forEach((p, i) => {
      const pos = manifest.resolvePlace(p.placeId, i + 1);
      drawNode(p.placeId, p.name, pos.x, pos.y, pos.color, vm.scene.placeId === p.placeId);
    });
  }


  function drawDungeon(vm: GameViewModel): void {
    if (!rootLayer) return;
    const bg = new pixi!.Graphics();
    bg.rect(0, 0, W, H).fill(0x0f0d0c);
    // Stone corridor archway
    bg.roundRect(140, 56, 480, 320, 18).fill(0x1b1815).stroke({ color: 0x3b342c, width: 3 });
    bg.circle(210, 150, 48).fill({ color: 0xf97316, alpha: 0.22 });
    bg.circle(550, 150, 48).fill({ color: 0xf97316, alpha: 0.22 });
    bg.circle(210, 150, 8).fill(0xfde047);
    bg.circle(550, 150, 8).fill(0xfde047);
    rootLayer.addChild(bg);
    const dngTex = manifest.scenes.dungeonCorridor ? textureCache.get(manifest.scenes.dungeonCorridor) : undefined;
    if (dngTex && pixi) {
      const sp = new pixi.Sprite(dngTex);
      sp.width = W;
      sp.height = H;
      sp.alpha = 0.72;
      rootLayer.addChild(sp);
    }

    const head = new pixi!.Text({
      text: `古老地牢 · 第 ${vm.dungeon.stairCount} / ${vm.dungeon.maxFloor} 层 · 第 ${vm.dungeon.roomCount} 室`,
      style: new pixi!.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 16, fontWeight: '700', fill: 0xfde68a }),
    });
    head.anchor.set(0.5);
    head.x = W / 2;
    head.y = 104;
    rootLayer.addChild(head);

    const portals: Array<{ label: string; x: number; color: number; action: 'next_room' | 'next_stair' | 'leave' }> = [
      { label: '探索下一室', x: 255, color: 0xd95d24, action: 'next_room' },
      { label: '下潜下一层', x: 380, color: 0xef4444, action: 'next_stair' },
      { label: '撤离回营地', x: 505, color: 0x2dd4bf, action: 'leave' },
    ];
    for (const pt of portals) {
      const c = new pixi!.Container();
      c.x = pt.x;
      c.y = 265;
      c.eventMode = 'static';
      c.cursor = 'pointer';
      const box = new pixi!.Graphics();
      box.roundRect(-52, -38, 104, 76, 10).fill(0x24201c).stroke({ color: pt.color, width: 2 });
      c.addChild(box);
      const t = new pixi!.Text({ text: pt.label, style: labelStyle! });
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
    if (!rootLayer) return;
    const bg = new pixi!.Graphics();
    bg.rect(0, 0, W, H).fill(0x161110);
    bg.ellipse(210, 345, 92, 22).fill({ color: 0x000000, alpha: 0.45 });
    bg.ellipse(550, 345, 102, 24).fill({ color: 0x000000, alpha: 0.45 });

    // Player silhouette
    bg.circle(210, 212, 22).fill(0xd95d24);
    bg.poly([176, 332, 190, 242, 230, 242, 244, 332]).fill(0x44403c).stroke({ color: 0xf2ede4, width: 1.5 });
    rootLayer.addChild(bg);

    const pLbl = new pixi!.Text({ text: `冒险者 HP ${vm.player.vitals.hp}/${vm.player.maxVital}`, style: labelStyle! });
    pLbl.anchor.set(0.5);
    pLbl.x = 210;
    pLbl.y = 374;
    rootLayer.addChild(pLbl);

    // Monster card
    const b = vm.battle;
    const card = new pixi!.Graphics();
    card.roundRect(465, 136, 170, 192, 14).fill(0x251c1a).stroke({ color: b ? 0xef4444 : 0x57534e, width: 2.2 });
    if (b) {
      const pct = Math.max(0, b.monsterHp / Math.max(1, b.monsterMaxHp));
      card.roundRect(488, 278, 124, 10, 5).fill(0x3b2320);
      card.roundRect(488, 278, Math.round(124 * pct), 10, 5).fill(0xef4444);
    }
    rootLayer.addChild(card);
    if (b?.monsterId && pixi) {
      const mVis = manifest.resolveMonster(b.monsterId);
      const mTex = mVis.spriteUrl ? textureCache.get(mVis.spriteUrl) : undefined;
      if (mTex) {
        const sp = new pixi.Sprite(mTex);
        sp.anchor.set(0.5);
        sp.x = 550;
        sp.y = 196;
        sp.width = 112;
        sp.height = 112;
        if (mVis.tint) sp.tint = mVis.tint;
        rootLayer.addChild(sp);
      }
    }

    const mTitle = new pixi!.Text({
      text: b ? (b.monsterName ?? '未知怪物') : '当前无战斗',
      style: new pixi!.TextStyle({ fontFamily: 'Inter, system-ui, sans-serif', fontSize: 14, fontWeight: '700', fill: 0xfca5a5 }),
    });
    mTitle.anchor.set(0.5);
    mTitle.x = 550;
    mTitle.y = 246;
    rootLayer.addChild(mTitle);

    const mHp = new pixi!.Text({
      text: b ? `HP ${b.monsterHp} / ${b.monsterMaxHp}` : '在探索中触发遭遇战',
      style: labelStyle!,
    });
    mHp.anchor.set(0.5);
    mHp.x = 550;
    mHp.y = 305;
    rootLayer.addChild(mHp);
  }

  function syncSnow(enabled: boolean): void {
    if (!particleLayer) return;
    if (!enabled) {
      clearContainer(particleLayer);
      snowflakes.length = 0;
      return;
    }
    if (snowflakes.length === 0) {
      for (let i = 0; i < 24; i++) {
        const gfx = new pixi!.Graphics();
        gfx.circle(0, 0, (i % 3) + 1.4).fill({ color: 0xffffff, alpha: 0.75 });
        gfx.x = (i * 53) % W;
        gfx.y = (i * 37) % H;
        particleLayer.addChild(gfx);
        snowflakes.push({ gfx, vy: 0.6 + (i % 3) * 0.4, vx: -0.25 + (i % 2) * 0.5 });
      }
    }
  }

  function redraw(): void {
    if (!mounted || !rootLayer || !currentVm) return;
    clearContainer(rootLayer);
    const activeTab: VisualTab = currentVm.battle ? 'battle' : currentVm.dungeon.active ? 'dungeon' : currentTab;
    if (activeTab === 'battle') drawBattle(currentVm);
    else if (activeTab === 'dungeon') drawDungeon(currentVm);
    else if (activeTab === 'map') drawMap(currentVm);
    else drawCamp(currentVm);
    syncSnow(activeTab === 'camp' && currentVm.clock.season === 'winter');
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
            // Automatic fallback to vector drawing when texture unavailable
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
        });
        nextApp.canvas.style.width = '100%';
        nextApp.canvas.style.height = '100%';
        nextApp.canvas.style.display = 'block';
        hostEl.innerHTML = '';
        hostEl.appendChild(nextApp.canvas);

        rootLayer = new pixi!.Container();
        particleLayer = new pixi!.Container();
        fxLayer = new pixi!.Container();
        nextApp.stage.addChild(rootLayer, particleLayer, fxLayer);

        nextApp.ticker.add(() => {
          fireFlicker += 0.12;
          const fire = rootLayer?.getChildByLabel('campfire');
          if (fire) fire.alpha = 0.88 + Math.sin(fireFlicker) * 0.12;

          for (const f of snowflakes) {
            f.gfx.y += f.vy;
            f.gfx.x += f.vx;
            if (f.gfx.y > H) f.gfx.y = -4;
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
        // Headless / WebGL-unavailable environment fallback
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
      if (app) {
        app.destroy(true, { children: true });
        app = null;
      }
      rootLayer = null;
      particleLayer = null;
      fxLayer = null;
    },
  };
}
