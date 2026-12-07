import { z } from 'zod';

const NumberMap = z.record(z.string(), z.number());

export const ItemSchema = z.object({
  name: z.string().min(1),
  type: z.string().min(1),
  desc: z.string().optional(),
  canUse: z.boolean().optional(),
  isDrink: z.boolean().optional(),
  damage: z.number().optional(),
  durable: z.number().optional(),
  equipType: z.string().optional(),
  weaponType: z.string().optional(),
  range: z.number().optional(),
  bullet: z.string().optional(),
  require: NumberMap.optional(),
  tempDownMul: z.number().optional(),
  tempUpMul: z.number().optional(),
  tempBuff: z.number().optional(),
  value: z.number().optional(),
  effect: NumberMap.optional(),
  upgrade: z.string().optional(),
}).passthrough();

export const RecipeSchema = z.object({
  timeNeed: z.number().optional(),
  amount: z.number().optional(),
  require: NumberMap.optional(),
  science: z.string().optional(),
  building: z.string().optional(),
  event: z.string().optional(),
}).passthrough();

export const PlaceResourceSchema = z.object({
  name: z.string().min(1),
  things: NumberMap,
  timeNeed: z.number(),
  action: z.string().optional(),
  circle: z.number().optional(),
  require: NumberMap.optional(),
  initAmount: z.number().optional(),
}).passthrough();

export const PlaceSchema = z.object({
  name: z.string().min(1),
  timeNeed: z.number().optional(),
  requireEvent: z.string().optional(),
  science: z.string().optional(),
  season: z.enum(['spring', 'summer', 'autumn', 'winter']).optional(),
  entry: z.string().optional(),
  event: z.record(z.string(), z.union([z.boolean(), z.number()])).optional(),
  things: NumberMap.optional(),
  mst: z.record(z.string(), z.unknown()).optional(),
  resource: z.record(z.string(), PlaceResourceSchema).optional(),
}).passthrough();

export const BuildingSchema = z.object({
  name: z.string().min(1),
  desc: z.string().optional(),
  require: NumberMap.optional(),
  timeNeed: z.number().optional(),
  building: z.string().optional(),
  science: z.string().optional(),
}).passthrough();

export const BuildingUpgradeDefSchema = z.object({
  timeNeed: z.number().optional(),
  require: NumberMap.optional(),
  science: z.string().optional(),
}).passthrough();

export const CropSchema = z.object({
  desc: z.string().optional(),
  timeMax: z.number().positive(),
  timeNeed: z.number().optional(),
  require: NumberMap.optional(),
  itemGet: z.string().min(1),
  itemAmount: z.number().positive(),
}).passthrough();

export const TrapSchema = z.object({
  desc: z.string().optional(),
  require: NumberMap.optional(),
  itemGet: NumberMap,
  chance: z.number().nonnegative(),
  science: z.string().optional(),
}).passthrough();

export const AlcoSchema = z.object({
  desc: z.string().optional(),
  timeMax: z.number().positive(),
  timeNeed: z.number().optional(),
  require: NumberMap.optional(),
  itemGet: z.string().min(1),
  itemAmount: z.number().positive(),
}).passthrough();

export const TradeSchema = z.object({
  name: z.string().min(1),
  give: z.string().min(1),
  max: z.number().positive(),
  time: z.number().positive().default(48),
  day: z.number().optional(),
  season: z.enum(['spring', 'summer', 'autumn', 'winter']).optional(),
}).passthrough();

export const SkillSchema = z.object({
  name: z.string().min(1),
  desc: z.string().optional(),
  buff: z.number().optional(),
  isTalent: z.boolean().optional(),
  cost: z.number().optional(),
  costInc: z.number().optional(),
  one: z.boolean().optional(),
}).passthrough();

export const MonsterSchema = z.object({
  name: z.string().min(1),
  maxHp: z.number().positive(),
  damage: z.number().nonnegative(),
  range: z.number().optional(),
  chaseChance: z.number().optional(),
  hpMul: z.number().optional(),
  reward: NumberMap.optional(),
  chanceGet: NumberMap.optional(),
}).passthrough();

export const PrefixSchema = z.object({
  name: z.string().min(1),
  buff: z.number().optional(),
}).passthrough();

export const CookSchema = z.object({
  name: z.string().min(1),
  require: z.array(z.string().min(1)),
}).passthrough();

export const DungeonFloorSchema = z.object({
  mst: NumberMap,
  reward: z.array(z.object({ things: NumberMap, chance: z.number() }).passthrough()).default([]),
}).passthrough();

export const EventSchema = z.object({
  name: z.string().min(1),
  desc: z.string().optional(),
  place: z.string().optional(),
  want: NumberMap.optional(),
  reward: NumberMap.optional(),
  event: z.string().optional(),
  d_1: z.union([z.array(z.string()), z.string()]).transform((v) => (Array.isArray(v) ? v : [v])).optional(),
  d_2: z.union([z.array(z.string()), z.string()]).transform((v) => (Array.isArray(v) ? v : [v])).optional(),
  interactionType: z.enum(['quest', 'quest_repeatable', 'story_gift', 'tramp', 'boss', 'reincarnation', 'faction', 'thief', 'trainer']).optional(),
  forever: z.boolean().optional(),
  giveDesc: z.string().optional(),
  get: NumberMap.optional(),
  chanceGet: NumberMap.optional(),
  mst: z.string().optional(),
  npcPortraitId: z.string().optional(),
}).passthrough();

export const BalanceSchema = z.object({
  MAX_STATE: z.number().positive(),
  FULL_DESC_PER_HOUR: z.number().nonnegative(),
  MOIST_DESC_PER_HOUR: z.number().nonnegative(),
  SAN_DESC_PER_HOUR: z.number().nonnegative(),
  NIGHT_BEGIN: z.number(),
  NIGHT_END: z.number(),
  SEASON_CIRCLE: z.number().positive(),
  COOK_TIME_NEED: z.number().positive(),
  ROBBER_DAY: z.number().positive().optional(),
  STOLE: z.number().nonnegative().optional(),
  MAKE_SPEED_MUL: z.number().positive().optional(),
  COOK_SPEED_MUL: z.number().positive().optional(),
  BAG_BASE_SIZE: z.number().positive().optional(),
  BIG_BOX_BASE_SIZE: z.number().positive().optional(),
  TRADE_MUL: z.number().positive().optional(),
  DEFAULT_BUILD_TIME: z.number().positive().optional(),
  DEFAULT_CRAFT_TIME: z.number().positive().optional(),
  DEFAULT_SCIENCE_TIME: z.number().positive().optional(),
  DEFAULT_TRAVEL_TIME: z.number().positive().optional(),
  DEFAULT_EQUIP_DURABLE: z.number().positive().optional(),
  DEFAULT_TRAP_CHANCE: z.number().nonnegative().optional(),
  FLEE_CHASE_CAP: z.number().min(0).max(1).optional(),
  DEFAULT_MONSTER_RANGE: z.number().nonnegative().optional(),
  DEFAULT_THROW_DAMAGE: z.number().positive().optional(),
  DEFAULT_UNARMED_DAMAGE: z.number().nonnegative().optional(),
  DEFAULT_UNARMED_RANGE: z.number().nonnegative().optional(),
}).passthrough();

export const ClassicBundleSchema = z.object({
  items: z.record(z.string(), ItemSchema),
  make: z.record(z.string(), RecipeSchema),
  alchemy: z.record(z.string(), RecipeSchema),
  science: z.record(z.string(), RecipeSchema),
  magic: z.record(z.string(), RecipeSchema),
  places: z.record(z.string(), PlaceSchema),
  buildings: z.record(z.string(), BuildingSchema),
  buildingUpgrades: z.record(z.string(), z.record(z.string(), BuildingUpgradeDefSchema)).default({}),
  crops: z.record(z.string(), CropSchema).default({}),
  traps: z.record(z.string(), TrapSchema).default({}),
  alco: z.record(z.string(), AlcoSchema).default({}),
  trades: z.record(z.string(), TradeSchema).default({}),
  skills: z.record(z.string(), SkillSchema).default({}),
  monsters: z.record(z.string(), MonsterSchema),
  prefixes: z.record(z.string(), PrefixSchema),
  dungeons: z.record(z.string(), DungeonFloorSchema).default({}),
  events: z.record(z.string(), EventSchema).default({}),
  cook: z.array(CookSchema),
  balance: BalanceSchema,
});

export type ClassicBundle = z.infer<typeof ClassicBundleSchema>;

export function validateClassicBundle(raw: unknown): ClassicBundle {
  const bundle = ClassicBundleSchema.parse(raw);
  const itemIds = new Set(Object.keys(bundle.items));
  const mstIds = new Set(Object.keys(bundle.monsters));
  const scienceIds = new Set(Object.keys(bundle.science));

  for (const [station, recipes] of [
    ['make', bundle.make],
    ['alchemy', bundle.alchemy],
    ['science', bundle.science],
    ['magic', bundle.magic],
  ] as const) {
    for (const [id, def] of Object.entries(recipes)) {
      if ((station === 'make' || station === 'alchemy') && !itemIds.has(id)) {
        throw new Error(`INVALID_CATALOG_REF: ${station}.${id} output missing in items`);
      }
      for (const reqId of Object.keys(def.require ?? {})) {
        if (!itemIds.has(reqId)) {
          throw new Error(`INVALID_CATALOG_REF: ${station}.${id}.require.${reqId} missing in items`);
        }
      }
      if (def.science && !scienceIds.has(def.science)) {
        throw new Error(`INVALID_CATALOG_REF: ${station}.${id}.science=${def.science} missing in science`);
      }
    }
  }

  for (const [floor, def] of Object.entries(bundle.dungeons)) {
    for (const mId of Object.keys(def.mst)) {
      if (!mstIds.has(mId)) throw new Error(`INVALID_CATALOG_REF: dungeons.${floor}.mst.${mId} missing in monsters`);
    }
    for (const r of def.reward) {
      for (const tId of Object.keys(r.things)) {
        if (!itemIds.has(tId)) throw new Error(`INVALID_CATALOG_REF: dungeons.${floor}.reward.${tId} missing in items`);
      }
    }
  }

  return bundle;
}
