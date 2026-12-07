import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGameEngine, createPluginHost } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  createAgentAutopilotPlugin,
  invokeAgentTool,
  listAgentTools,
} from '@kubition/plugin-agent-autopilot';
import { createAiNarratorPlugin } from '@kubition/plugin-ai-narrator';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M3 Optional Agent/AI Plugins & Art Asset Pipeline', () => {
  it('Scenario H: agent-autopilot plays legally, interrupts on combat/low HP, and detaches cleanly', async () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 303 });
    const host = createPluginHost(engine);
    const interrupts: string[] = [];

    const agent = createAgentAutopilotPlugin({
      onInterrupt: (reason) => interrupts.push(reason),
    });
    await host.mount(agent.plugin);

    // Agent acts autonomously from camp
    const step1 = agent.stepOnce();
    expect(step1.status).toBe('acted');
    expect(engine.getState().time.hour).toBeGreaterThan(6);

    // Combat triggers mandatory human-in-the-loop interrupt
    engine.dispatch({ type: 'START_COMBAT', monsterId: 'robber_1', forcedPrefixId: 'atk' });
    const stepDuringCombat = agent.stepOnce();
    expect(stepDuringCombat.status).toBe('paused_for_human');
    expect(stepDuringCombat.reason).toBe('COMBAT_INTERRUPT');
    expect(interrupts).toContain('COMBAT_INTERRUPT');

    // Detaching agent leaves core engine unaffected
    await host.unmount('agent-autopilot');
    expect(host.listMountedIds()).not.toContain('agent-autopilot');
    expect(engine.dispatch({ type: 'COMBAT_ACTION', action: 'flee' }).ok).toBe(true);
  });

  it('Scenario I: ai-narrator degrades cleanly offline & MCP tool adapter enforces legal commands', async () => {
    const catalog = createClassicCatalog();
    const engine = createGameEngine({ catalog, seed: 404 });
    const host = createPluginHost(engine);

    const narrator = createAiNarratorPlugin({
      provider: {
        async narrate() {
          throw new Error('OFFLINE_SIMULATED');
        },
      },
    });
    await host.mount(narrator.plugin);

    engine.dispatch({ type: 'DUNGEON_STEP', action: 'enter' });
    engine.dispatch({ type: 'DUNGEON_STEP', action: 'next_stair' });
    await new Promise((r) => setTimeout(r, 20));
    expect(narrator.getEntries().length).toBeGreaterThan(0);
    expect(narrator.getEntries()[0]).toContain('第 2 层');

    // Verify MCP tool schema + invocation
    expect(listAgentTools().length).toBeGreaterThanOrEqual(6);
    const ctx = {
      getViewModel: () => engine.getViewModel(),
      dispatch: (c: Parameters<typeof engine.dispatch>[0]) => engine.dispatch(c),
      subscribe: (fn: Parameters<typeof engine.subscribe>[0]) => engine.subscribe(fn),
    };
    expect(invokeAgentTool(ctx, 'dungeon_step', { action: 'leave' }).ok).toBe(true);
    expect(invokeAgentTool(ctx, 'hack_gold', {}).ok).toBe(false);
  });

  it('Scenario J: AssetManifest maps all dark-woodblock sprite assets (incl. transparent PNG buildings & parchment map) and every file exists on disk', () => {
    const manifest = createClassicArtManifest();
    const urls = manifest.listReferencedSpriteUrls();
    expect(urls.length).toBeGreaterThanOrEqual(26);
    for (const url of urls) {
      const diskPath = path.resolve(process.cwd(), 'apps/web/public', url.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `Missing sprite on disk: ${diskPath}`).toBe(true);
    }
    expect(manifest.scenes.worldMapBackdrop).toBe('/assets/sprites/world_map_backdrop.jpg');
    expect(manifest.resolveBuilding('makeTable', 0).spriteUrl).toBe('/assets/sprites/building_makeTable.png');
    expect(manifest.resolveMonster('robber_1').spriteUrl).toBe('/assets/sprites/monster_robber_1.jpg');
  });
});
