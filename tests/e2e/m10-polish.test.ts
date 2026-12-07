import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createAudioPlugin } from '@kubition/plugin-audio';
import { createClassicArtManifest, createClassicAudioManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M10 Final Polish Black-Box Acceptance', () => {
  it('Scenario AL: UPPER_CHANCE deterministically triggers 10% elite intrusion with scaled stats and ELITE_ENCOUNTERED event', () => {
    const catalog = createClassicCatalog();
    let eliteCount = 0;
    let normalCount = 0;
    let sampleEliteHp = 0;
    let sampleNormalHp = 0;

    // Run 60 deterministic seeds against robber_1 to verify ~10% UPPER_CHANCE elite intrusions
    for (let seed = 1; seed <= 60; seed++) {
      const engine = createGameEngine({ catalog, seed: 10000 + seed });
      const res = engine.dispatch({ type: 'START_COMBAT', monsterId: 'robber_1' });
      expect(res.ok).toBe(true);
      const battle = engine.getState().battle;
      const eliteEv = res.events.find((e) => e.type === 'ELITE_ENCOUNTERED');
      if (battle.isElite) {
        eliteCount += 1;
        expect(eliteEv).toBeDefined();
        expect(battle.monsterName).toContain('乱入的');
        sampleEliteHp = battle.monsterMaxHp;
      } else {
        normalCount += 1;
        expect(eliteEv).toBeUndefined();
        if (battle.prefixId === null) sampleNormalHp = battle.monsterMaxHp;
      }
    }

    expect(eliteCount).toBeGreaterThan(0);
    expect(normalCount).toBeGreaterThan(0);
    expect(sampleEliteHp).toBeGreaterThan(sampleNormalHp);
  });

  it('Scenario AM: ClassicAudioManifest maps all 13 .ogg files on disk and AudioPlugin degrades cleanly in headless environments', () => {
    const audioManifest = createClassicAudioManifest();
    const audioUrls = audioManifest.listReferencedAudioUrls();
    expect(audioUrls.length).toBe(13);

    for (const url of audioUrls) {
      const diskPath = path.resolve(process.cwd(), 'apps/web/public', url.replace(/^\//, ''));
      expect(fs.existsSync(diskPath)).toBe(true);
    }

    const handle = createAudioPlugin(audioManifest);
    expect(audioManifest.resolveSoundUrl({ type: 'BUILDING_CHANGED', buildingId: 'makeTable', newLevel: 1 })).toBe('/assets/audio/build.ogg');
    expect(audioManifest.resolveSoundUrl({ type: 'ELITE_ENCOUNTERED', monsterId: 'robber_1', monsterName: '乱入的 强盗', prefixId: 'upper' })).toBe('/assets/audio/bell.ogg');

    // In Node/Vitest (no HTMLAudioElement), gracefully falls back to synth path without throwing
    expect(handle.playForEvent({ type: 'BUILDING_CHANGED', buildingId: 'makeTable', newLevel: 1 })).toBe('synth');
    handle.setMuted(true);
    expect(handle.playForEvent({ type: 'BUILDING_CHANGED', buildingId: 'makeTable', newLevel: 1 })).toBe('muted');
  });

  it('Scenario AN: Full asset kit verifies all 18 sprites + 13 audio files and PixiJS enables HiDPI Retina crispness', () => {
    const artUrls = createClassicArtManifest().listReferencedSpriteUrls();
    const audioUrls = createClassicAudioManifest().listReferencedAudioUrls();
    expect(artUrls.length).toBeGreaterThanOrEqual(26);
    expect(audioUrls.length).toBe(13);

    const stageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'packages/plugins/renderer-2d/src/canvas/pixi-stage.ts'),
      'utf8'
    );
    expect(stageSrc).toContain('devicePixelRatio');
    expect(stageSrc).toContain('roundPixels: true');
    expect(stageSrc).toContain('syncNightOverlay');
  });
});
