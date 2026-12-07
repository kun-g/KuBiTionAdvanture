import { describe, expect, it } from 'vitest';
import { createGameEngine, createPluginHost } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import { createAudioPlugin } from '@kubition/plugin-audio';
import { createFallbackAssetManifest, createRenderer2DPlugin } from '@kubition/plugin-renderer-2d';
import { createTextRendererPlugin } from '@kubition/plugin-renderer-text';

describe('M2 Plugins & AssetManifest Acceptance', () => {
  it('AssetManifest resolves every classic building & place and gracefully falls back for unknown IDs', () => {
    const catalog = createClassicCatalog();
    const manifest = createFallbackAssetManifest();

    catalog.listBuildingIds().forEach((id, i) => {
      const vis = manifest.resolveBuilding(id, i);
      expect(typeof vis.x).toBe('number');
      expect(typeof vis.y).toBe('number');
      expect(typeof vis.color).toBe('number');
    });

    catalog.listPlaceIds().forEach((id, i) => {
      const vis = manifest.resolvePlace(id, i);
      expect(typeof vis.x).toBe('number');
      expect(typeof vis.y).toBe('number');
    });

    const fallback = manifest.resolveBuilding('custom_mod_tower', 99);
    expect(fallback.shape).toBe('box');
  });

  it('PluginHost mounts audio + hot-swaps renderer-2d <-> renderer-text cleanly without state loss', async () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 20261206 });
    const host = createPluginHost(engine);
    const audio = createAudioPlugin();

    await host.mount(audio.plugin);
    expect(host.listMountedIds()).toContain('audio');

    await host.switchRenderer(createRenderer2DPlugin());
    expect(host.getActiveRendererId()).toBe('renderer-2d');

    engine.dispatch({ type: 'SLEEP', hours: 4 });
    const dayBefore = engine.getState().time.day;
    const hourBefore = engine.getState().time.hour;

    await host.switchRenderer(createTextRendererPlugin());
    expect(host.getActiveRendererId()).toBe('renderer-text');
    expect(engine.getState().time.day).toBe(dayBefore);
    expect(engine.getState().time.hour).toBe(hourBefore);

    audio.setMuted(true);
    expect(audio.isMuted()).toBe(true);
    await host.unmount('audio');
    expect(host.listMountedIds()).not.toContain('audio');
  });
});
