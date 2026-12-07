import { createAssetManifest, type AssetManifestPort } from '@kubition/plugin-renderer-2d';

function resolveAssetUrl(assetPath: string): string {
  const base = import.meta.env?.BASE_URL ?? '/';
  if (base === '/' || base === '') return assetPath;
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${assetPath.replace(/^\//, '')}`;
}

export function createClassicArtManifest(): AssetManifestPort {
  return createAssetManifest({
    scenes: {
      campBackdrop: resolveAssetUrl('/assets/sprites/camp_backdrop.jpg'),
      dungeonCorridor: resolveAssetUrl('/assets/sprites/dungeon_corridor.jpg'),
      worldMapBackdrop: resolveAssetUrl('/assets/sprites/world_map_backdrop.jpg'),
    },
    // 7 non-overlapping fixed perspective slots around the central stone firepit (380, 375)
    buildings: {
      sleepPlace: { x: 175, y: 298, color: 0x8c5a3c, shape: 'tent', spriteUrl: resolveAssetUrl('/assets/sprites/building_sleepPlace.png') },
      alchemyTable: { x: 108, y: 382, color: 0x0d9488, shape: 'cauldron', spriteUrl: resolveAssetUrl('/assets/sprites/building_alchemyTable.png') },
      trap: { x: 245, y: 392, color: 0x64748b, shape: 'trap', spriteUrl: resolveAssetUrl('/assets/sprites/building_trap.png') },
      scienceTable: { x: 380, y: 286, color: 0x4f46e5, shape: 'bench', spriteUrl: resolveAssetUrl('/assets/sprites/building_scienceTable.png') },
      makeTable: { x: 565, y: 298, color: 0xa16207, shape: 'bench', spriteUrl: resolveAssetUrl('/assets/sprites/building_makeTable.png') },
      magicTable: { x: 515, y: 392, color: 0x9333ea, shape: 'cauldron', spriteUrl: resolveAssetUrl('/assets/sprites/building_magicTable.png') },
      bigBox: { x: 652, y: 382, color: 0x7c2d12, shape: 'chest', spriteUrl: resolveAssetUrl('/assets/sprites/building_bigBox.png') },
      cooker: { x: 300, y: 332, color: 0xd97706, shape: 'cauldron', spriteUrl: resolveAssetUrl('/assets/sprites/building_cooker.png') },
      well: { x: 460, y: 332, color: 0x38bdf8, shape: 'box', spriteUrl: resolveAssetUrl('/assets/sprites/building_well.png') },
      farm: { x: 96, y: 242, color: 0x65a30d, shape: 'box', spriteUrl: resolveAssetUrl('/assets/sprites/building_farm.png') },
      alco: { x: 662, y: 242, color: 0xb45309, shape: 'chest', spriteUrl: resolveAssetUrl('/assets/sprites/building_alco.png') },
      toilet: { x: 282, y: 232, color: 0x78716c, shape: 'tent', spriteUrl: resolveAssetUrl('/assets/sprites/building_toilet.png') },
    },
    // Well-spaced cartographic coordinates matching dark parchment terrain features (760x475)
    places: {
      home: { x: 112, y: 242, color: 0x2dd4bf },
      forest: { x: 255, y: 318, color: 0xd95d24 },
      river: { x: 405, y: 345, color: 0x38bdf8 },
      town: { x: 268, y: 158, color: 0xeab308 },
      upgradePlace: { x: 192, y: 102, color: 0xa78bfa },
      robberPlace: { x: 428, y: 142, color: 0xf97316 },
      den: { x: 542, y: 176, color: 0xa8a29e },
      mine: { x: 472, y: 84, color: 0x94a3b8 },
      mountain: { x: 590, y: 92, color: 0xbae6fd },
      spiderPlace: { x: 350, y: 232, color: 0xc084fc },
      blackForest: { x: 642, y: 278, color: 0x65a30d },
      iceberg: { x: 356, y: 74, color: 0x7dd3fc },
      swamp: { x: 538, y: 278, color: 0x4ade80 },
      goblinTown: { x: 652, y: 196, color: 0xfbbf24 },
      grave: { x: 486, y: 398, color: 0x9ca3af },
      ice: { x: 676, y: 114, color: 0x67e8f9 },
      fire: { x: 674, y: 358, color: 0xf87171 },
      ruins: { x: 318, y: 402, color: 0xd6d3d1 },
      dragon: { x: 610, y: 416, color: 0xef4444 },
      gulf: { x: 176, y: 396, color: 0x22d3ee },
      dunguen: { x: 662, y: 242, color: 0xef4444 },
    },
    monsters: {
      robber_1: { spriteUrl: resolveAssetUrl('/assets/sprites/monster_robber_1.jpg') },
      robber_2: { spriteUrl: resolveAssetUrl('/assets/sprites/monster_robber_1.jpg'), tint: 0xfca5a5 },
      skeleton: { spriteUrl: resolveAssetUrl('/assets/sprites/monster_skeleton.jpg') },
      skeletonShooter: { spriteUrl: resolveAssetUrl('/assets/sprites/monster_skeleton.jpg'), tint: 0x93c5fd },
      creeper: { spriteUrl: resolveAssetUrl('/assets/sprites/monster_creeper.jpg') },
      woodMan: { spriteUrl: resolveAssetUrl('/assets/sprites/monster_creeper.jpg'), tint: 0xfcd34d },
    },
  });
}
