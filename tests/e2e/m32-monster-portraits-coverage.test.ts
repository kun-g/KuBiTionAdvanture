import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClassicCatalog } from '@kubition/content-classic';
import { createClassicArtManifest } from '../../apps/web/src/assets/classic-manifest.js';

describe('M32: 16 Core Monster & Boss Dark-Woodblock Portraits + 99/99 Full Monster Coverage', () => {
  it('1. All 16 new core & boss monsters resolve to their exact dedicated portraits on disk', () => {
    const manifest = createClassicArtManifest();
    const expectedExact: Record<string, string> = {
      robber: '/assets/monster_robber_bandit.jpg',
      robberHead: '/assets/monster_robberHead.jpg',
      thief: '/assets/monster_thief.jpg',
      pirate: '/assets/monster_pirate.jpg',
      rabbit: '/assets/monster_rabbit.jpg',
      eagle: '/assets/monster_eagle.jpg',
      bear: '/assets/monster_bear.jpg',
      bull: '/assets/monster_bull.jpg',
      spider: '/assets/monster_spider.jpg',
      bigSpider: '/assets/monster_bigSpider.jpg',
      ice: '/assets/monster_ice.jpg',
      fire: '/assets/monster_fire.jpg',
      dragon: '/assets/monster_dragon.jpg',
      dragonKing: '/assets/monster_dragonKing.jpg',
      maou: '/assets/monster_maou.jpg',
      siren: '/assets/monster_siren.jpg',
    };

    const preloaded = new Set(manifest.listReferencedSpriteUrls());
    for (const [monsterId, url] of Object.entries(expectedExact)) {
      expect(manifest.resolveMonsterPortrait(monsterId)).toBe(url);
      expect(manifest.resolveMonster(monsterId).spriteUrl).toBe(url);
      expect(preloaded.has(url), `${url} must be preloaded in listReferencedSpriteUrls()`).toBe(true);
      const diskPath = path.join(process.cwd(), 'apps', 'web', 'public', url.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `${diskPath} missing on disk`).toBe(true);
      expect(fs.statSync(diskPath).size).toBeGreaterThan(2048);
    }
  });

  it('2. Every single monster in monsters.json (99/99) resolves a valid non-empty portrait file on disk (22 unique monster portraits)', () => {
    const catalog = createClassicCatalog();
    const manifest = createClassicArtManifest();

    const allMonsterIds = catalog.listMonsterIds();
    expect(allMonsterIds.length).toBe(99);

    const uniqueMonsterUrls = new Set<string>();
    for (const monsterId of allMonsterIds) {
      const url = manifest.resolveMonsterPortrait(monsterId);
      expect(url, `monster '${monsterId}' must have a non-empty portrait`).toBeTruthy();
      uniqueMonsterUrls.add(url!);
      const diskPath = path.join(process.cwd(), 'apps', 'web', 'public', url!.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `portrait file missing for ${monsterId}: ${diskPath}`).toBe(true);
    }

    expect(uniqueMonsterUrls.size).toBe(22);
    // Fallback for unknown future monster ID still returns a valid default portrait
    expect(manifest.resolveMonsterPortrait('unknown_future_monster')).toBeTruthy();
  });
});
