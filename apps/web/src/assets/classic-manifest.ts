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
    },
    buildings: {
      sleepPlace: { x: 185, y: 318, color: 0x8c5a3c, shape: 'tent', spriteUrl: resolveAssetUrl('/assets/sprites/building_sleepPlace.jpg') },
      makeTable: { x: 520, y: 315, color: 0xa16207, shape: 'bench', spriteUrl: resolveAssetUrl('/assets/sprites/building_makeTable.jpg') },
      bigBox: { x: 645, y: 325, color: 0x7c2d12, shape: 'chest', spriteUrl: resolveAssetUrl('/assets/sprites/building_bigBox.jpg') },
      alchemyTable: { x: 295, y: 335, color: 0x0d9488, shape: 'cauldron', spriteUrl: resolveAssetUrl('/assets/sprites/building_alchemyTable.jpg') },
      scienceTable: { x: 445, y: 280, color: 0x4f46e5, shape: 'bench', spriteUrl: resolveAssetUrl('/assets/sprites/building_scienceTable.jpg') },
      magicTable: { x: 575, y: 278, color: 0x9333ea, shape: 'cauldron', spriteUrl: resolveAssetUrl('/assets/sprites/building_magicTable.jpg') },
      trap: { x: 115, y: 348, color: 0x64748b, shape: 'trap', spriteUrl: resolveAssetUrl('/assets/sprites/building_trap.jpg') },
    },
    places: {
      home: { x: 130, y: 240, color: 0x2dd4bf },
      town: { x: 270, y: 145, color: 0xeab308 },
      forest: { x: 290, y: 330, color: 0xd95d24 },
      mine: { x: 455, y: 155, color: 0x94a3b8 },
      river: { x: 465, y: 315, color: 0x38bdf8 },
      dungeon: { x: 620, y: 240, color: 0xef4444 },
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
