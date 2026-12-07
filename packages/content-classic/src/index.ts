import type { ContentCatalogPort } from '@kubition/application';
import alchemyJson from './data/alchemy.json' with { type: 'json' };
import alcoJson from './data/alco.json' with { type: 'json' };
import balanceJson from './data/balance.json' with { type: 'json' };
import buildingUpgradesJson from './data/buildingUpgrades.json' with { type: 'json' };
import buildingsJson from './data/buildings.json' with { type: 'json' };
import cookJson from './data/cook.json' with { type: 'json' };
import cropsJson from './data/crops.json' with { type: 'json' };
import dungeonsJson from './data/dungeons.json' with { type: 'json' };
import eventsJson from './data/events.json' with { type: 'json' };
import itemsJson from './data/items.json' with { type: 'json' };
import magicJson from './data/magic.json' with { type: 'json' };
import makeJson from './data/make.json' with { type: 'json' };
import monstersJson from './data/monsters.json' with { type: 'json' };
import placesJson from './data/places.json' with { type: 'json' };
import prefixesJson from './data/prefixes.json' with { type: 'json' };
import scienceJson from './data/science.json' with { type: 'json' };
import skillsJson from './data/skills.json' with { type: 'json' };
import tradesJson from './data/trades.json' with { type: 'json' };
import trapsJson from './data/traps.json' with { type: 'json' };
import { validateClassicBundle, type ClassicBundle } from './schema.js';
import { CLASSIC_STORY_EVENTS } from './story-events.js';

export { validateClassicBundle, type ClassicBundle };

export function createCatalogFromBundle(bundle: unknown, id = 'classic-v0.32'): ContentCatalogPort {
  const valid = validateClassicBundle(bundle);
  return {
    id,
    version: '0.32.0',
    balance: valid.balance,
    initialLoadout: {
      starterBagItems: { axe: 1, water: 2, bread: 2 },
      bagCapacity: valid.balance.BAG_BASE_SIZE ?? 12,
      bigBoxCapacity: valid.balance.BIG_BOX_BASE_SIZE ?? 16,
      starterHandEquip: 'axe',
      starterDurable: { axe: 30 },
      starterOwnedBuildings: ['build'],
      starterVisitedPlaces: [],
      defaultPatrolMonsterId: 'robber_1',
      defaultExplorePlaceId: null,
      robberClueItemId: 'traces',
      campTrapBuildingId: 'trap',
      bigBoxBuildingId: 'bigBox',
      farmBuildingId: 'farm',
      alcoBuildingId: 'alco',
      wellBuildingId: 'well',
      wellWaterItemId: 'water',
      toiletBuildingId: 'toilet',
      toiletOutputItemId: 'shit',
      tradePlaceId: 'town',
      tradeEventId: 'trade',
      tradeCurrencyItemId: 'gold',
      tradeCouponItemId: 'security',
      trampEventId: 'tramp',
      academyPlaceId: 'upgradePlace',
      skillCurrencyItemId: 'gold',
      bossMonsterId: 'maou',
      reincarnationKeepLimit: 3,
      securityBoxScienceId: 'securityBox',
      heatedBedScienceId: 'heatedBed',
      fuelItemId: 'wood',
      elitePrefixId: 'upper',
      factions: [
        {
          id: 'ice',
          name: '雪域营地',
          placeId: 'ice',
          oppositeId: 'fire',
          oppositeEventId: 'fireTownEvent',
          skillId: 'blood',
          skillName: '嗜血',
          desc: '擅长格斗与近战冲锋，加入后习得「嗜血」并获赠雪域战争给养（将与烈焰教派彻底敌对）。',
          supplyItems: { healPotion: 4, psPotion: 4, iceBumb: 20 },
        },
        {
          id: 'fire',
          name: '烈焰教派',
          placeId: 'fire',
          oppositeId: 'ice',
          oppositeEventId: 'iceTownEvent',
          skillId: 'absorb',
          skillName: '吸收',
          desc: '擅长元素与魔法攻击，加入后习得「吸收」并获赠烈焰战争给养（将与雪域营地彻底敌对）。',
          supplyItems: { smallSanPotion: 4, bighpPotion: 2, fireBumb: 2 },
        },
      ],
      thiefConfig: {
        placeId: 'town',
        requiredItemId: 'evilBook',
        guardMonsterId: 'robber_2',
        baseSuccessChance: 0.65,
        cooldownHours: 12,
        lootPool: [
          { itemId: 'gold', count: 15 },
          { itemId: 'gem', count: 1 },
          { itemId: 'healPotion', count: 2 },
        ],
      },
    },
    getItem: (k) => {
      const item = valid.items[k];
      if (!item) return undefined;
      if (k === 'water' || k === 'iceWater') {
        return { ...item, canUse: true, effect: { moist: 35, ...(item.effect ?? {}) } };
      }
      if (k === 'fastShoe') {
        return { ...item, travelTimeMul: 0.5 };
      }
      if (k === 'bread') {
        return { ...item, canUse: true, effect: { full: 25, ...(item.effect ?? {}) } };
      }
      return item;
    },
    getPlace: (k) => valid.places[k],
    getBuilding: (k) => valid.buildings[k],
    getBuildingUpgradeChain: (chainId) => valid.buildingUpgrades[chainId],
    listBuildingUpgradeChains: () => Object.keys(valid.buildingUpgrades),
    getCrop: (k) => valid.crops[k],
    listCropIds: () => Object.keys(valid.crops),
    getTrap: (k) => valid.traps[k],
    listTrapIds: () => Object.keys(valid.traps),
    getAlcoRecipe: (k) => valid.alco[k],
    listAlcoRecipeIds: () => Object.keys(valid.alco),
    getTrade: (k) => valid.trades[k],
    listTradeIds: () => Object.keys(valid.trades),
    getSkill: (k) => valid.skills[k],
    listSkillIds: () => Object.keys(valid.skills),
    getRecipe: (station, k) => valid[station][k],
    getScience: (k) => valid.science[k],
    getCookRecipes: () => valid.cook,
    getMonster: (k) => valid.monsters[k],
    getPrefix: (k) => valid.prefixes[k],
    getDungeonFloor: (floor) => valid.dungeons[floor],
    getEvent: (k) => {
      const base = valid.events[k];
      if (!base) return undefined;
      const ov = CLASSIC_STORY_EVENTS[k];
      if (!ov) return base;
      return {
        ...base,
        ...(ov.handlerType ? { handlerType: ov.handlerType } : {}),
        ...(ov.place ? { place: ov.place } : {}),
        ...(ov.giftItems ? { giftItems: ov.giftItems } : {}),
        ...(ov.d_2 ? { d_2: ov.d_2 } : {}),
      };
    },
    listBuildingIds: () => Object.keys(valid.buildings),
    listPlaceIds: () => Object.keys(valid.places),
    listPrefixIds: () => Object.keys(valid.prefixes),
    listDungeonFloors: () => Object.keys(valid.dungeons),
    listEventIds: () => Object.keys(valid.events),
    listRecipeIds: (station) => Object.keys(valid[station]),
    listItemIds: () => Object.keys(valid.items),
    listMonsterIds: () => Object.keys(valid.monsters),
    listMakeIds: () => Object.keys(valid.make),
    listScienceIds: () => Object.keys(valid.science),
  };
}

export function createClassicCatalog(): ContentCatalogPort {
  return createCatalogFromBundle({
    items: itemsJson,
    make: makeJson,
    alchemy: alchemyJson,
    science: scienceJson,
    magic: magicJson,
    places: placesJson,
    buildings: buildingsJson,
    buildingUpgrades: buildingUpgradesJson,
    crops: cropsJson,
    traps: trapsJson,
    alco: alcoJson,
    trades: tradesJson,
    skills: skillsJson,
    monsters: monstersJson,
    prefixes: prefixesJson,
    dungeons: dungeonsJson,
    events: eventsJson,
    cook: cookJson,
    balance: balanceJson,
  });
}
