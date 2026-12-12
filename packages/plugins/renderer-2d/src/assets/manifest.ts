export interface BuildingVisual {
  readonly x: number;
  readonly y: number;
  readonly color: number;
  readonly shape: 'tent' | 'bench' | 'chest' | 'cauldron' | 'trap' | 'box';
  readonly spriteUrl?: string;
  readonly tierSprites?: Readonly<Record<number, string>>;
}

export interface PlaceVisual {
  readonly x: number;
  readonly y: number;
  readonly color: number;
}

export interface MonsterVisual {
  readonly spriteUrl?: string;
  readonly tint?: number;
}

export interface AssetManifestPort {
  readonly scenes: Readonly<{
    readonly campBackdrop?: string;
    readonly campBonfire?: string;
    readonly dungeonCorridor?: string;
    readonly worldMapBackdrop?: string;
    readonly defaultPlaceBackdrop?: string;
    readonly playerPortrait?: string;
    readonly placeBackdrops?: Readonly<Record<string, string>>;
  }>;
  hasBuildingSlot(buildingId: string): boolean;
  resolveBuilding(buildingId: string, index: number): BuildingVisual;
  resolveBuildingSprite(buildingId: string, upgradeLevel?: number): string | undefined;
  resolvePlace(placeId: string, index: number): PlaceVisual;
  resolveMonster(monsterId: string): MonsterVisual;
  resolveMonsterPortrait(monsterId: string): string | undefined;
  resolvePlaceBackdrop(placeId: string | null): string | undefined;
  resolveItemIcon(itemId: string): string | undefined;
  resolvePlayerPortrait(): string | undefined;
  resolveNpcPortrait(npcId: string | undefined): string | undefined;
  listReferencedNpcUrls(): readonly string[];
  listReferencedIconUrls(): readonly string[];
  listReferencedSpriteUrls(): readonly string[];
}

export interface AssetManifestConfig {
  readonly scenes?: AssetManifestPort['scenes'];
  readonly buildings?: Readonly<Record<string, BuildingVisual>>;
  readonly places?: Readonly<Record<string, PlaceVisual>>;
  readonly monsters?: Readonly<Record<string, MonsterVisual>>;
  readonly defaultMonsterSpriteUrl?: string;
  readonly itemIcons?: Readonly<Record<string, string>>;
  readonly npcPortraits?: Readonly<Record<string, string>>;
}

export function createAssetManifest(config: AssetManifestConfig = {}): AssetManifestPort {
  const scenes = config.scenes ?? {};
  const buildings = config.buildings ?? {};
  const places = config.places ?? {};
  const monsters = config.monsters ?? {};
  const defaultMonsterSpriteUrl = config.defaultMonsterSpriteUrl;
  const itemIcons = config.itemIcons ?? {};
  const npcPortraits = config.npcPortraits ?? {};

  return {
    scenes,
    hasBuildingSlot(buildingId: string): boolean {
      return Object.prototype.hasOwnProperty.call(buildings, buildingId);
    },
    resolveBuilding(buildingId: string, index: number): BuildingVisual {
      const hit = buildings[buildingId];
      if (hit) return hit;
      const col = index % 4;
      const row = Math.floor(index / 4);
      return { x: 150 + col * 155, y: 265 + row * 56, color: 0x78716c, shape: 'box' };
    },
    resolveBuildingSprite(buildingId: string, upgradeLevel = 0): string | undefined {
      const hit = buildings[buildingId];
      if (!hit) return undefined;
      if (hit.tierSprites) {
        const lvl = Math.max(0, Math.floor(upgradeLevel));
        const tiers = Object.keys(hit.tierSprites)
          .map((k) => Number(k))
          .filter((n) => Number.isFinite(n) && n <= lvl)
          .sort((a, b) => b - a);
        if (tiers.length > 0) {
          return hit.tierSprites[tiers[0]!];
        }
      }
      return hit.spriteUrl;
    },
    resolvePlace(placeId: string, index: number): PlaceVisual {
      const hit = places[placeId];
      if (hit) return hit;
      const col = index % 4;
      const row = Math.floor(index / 4) % 3;
      return {
        x: 240 + col * 140,
        y: 115 + row * 125,
        color: 0xa69c8e,
      };
    },
    resolveMonster(monsterId: string): MonsterVisual {
      return monsters[monsterId] ?? (defaultMonsterSpriteUrl ? { spriteUrl: defaultMonsterSpriteUrl } : {});
    },
    resolveMonsterPortrait(monsterId: string): string | undefined {
      return monsters[monsterId]?.spriteUrl ?? defaultMonsterSpriteUrl;
    },
    resolvePlaceBackdrop(placeId: string | null): string | undefined {
      if (placeId && scenes.placeBackdrops?.[placeId]) return scenes.placeBackdrops[placeId];
      return scenes.defaultPlaceBackdrop;
    },
    resolveItemIcon(itemId: string): string | undefined {
      if (itemIcons[itemId]) return itemIcons[itemId];
      const hashIdx = itemId.indexOf('#');
      if (hashIdx > 0) {
        return itemIcons[itemId.slice(0, hashIdx)];
      }
      return undefined;
    },
    listReferencedIconUrls(): readonly string[] {
      return [...new Set(Object.values(itemIcons).filter(Boolean))];
    },
    resolvePlayerPortrait(): string | undefined {
      return scenes.playerPortrait;
    },
    resolveNpcPortrait(npcId: string | undefined): string | undefined {
      if (!npcId) return undefined;
      return npcPortraits[npcId];
    },
    listReferencedNpcUrls(): readonly string[] {
      return [...new Set(Object.values(npcPortraits).filter(Boolean))];
    },
    listReferencedSpriteUrls(): readonly string[] {
      const urls = new Set<string>();
      if (scenes.campBackdrop) urls.add(scenes.campBackdrop);
      if (scenes.campBonfire) urls.add(scenes.campBonfire);
      if (scenes.dungeonCorridor) urls.add(scenes.dungeonCorridor);
      if (scenes.worldMapBackdrop) urls.add(scenes.worldMapBackdrop);
      if (scenes.defaultPlaceBackdrop) urls.add(scenes.defaultPlaceBackdrop);
      if (scenes.playerPortrait) urls.add(scenes.playerPortrait);
      for (const u of Object.values(scenes.placeBackdrops ?? {})) if (u) urls.add(u);
      for (const b of Object.values(buildings)) {
        if (b.spriteUrl) urls.add(b.spriteUrl);
        for (const u of Object.values(b.tierSprites ?? {})) if (u) urls.add(u);
      }
      for (const m of Object.values(monsters)) if (m.spriteUrl) urls.add(m.spriteUrl);
      if (defaultMonsterSpriteUrl) urls.add(defaultMonsterSpriteUrl);
      return [...urls];
    },
  };
}

export function createFallbackAssetManifest(): AssetManifestPort {
  return createAssetManifest({});
}
