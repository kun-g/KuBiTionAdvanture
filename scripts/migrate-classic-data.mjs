import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();
const LEGACY_SRC = path.join(ROOT, 'legacy', 'src');
const OUT_DIR = path.join(ROOT, 'packages', 'content-classic', 'src', 'data');
fs.mkdirSync(OUT_DIR, { recursive: true });

const dummyEl = { setAttribute() {}, appendChild() {} };
const ctx = {
  window: {},
  document: { createElement: () => dummyEl, getElementsByTagName: () => [dummyEl] },
  console,
  Math,
  Date,
  setTimeout,
  clearTimeout,
};
vm.createContext(ctx);

const loadOrder = [
  'lib.js',
  'data_item.js',
  'data_studio.js',
  'data_event.js',
  'data_place.js',
  'data_mst.js',
  'data_dungeon.js',
  'data.js',
];

for (const file of loadOrder) {
  const code = fs.readFileSync(path.join(LEGACY_SRC, file), 'utf8');
  vm.runInContext(code, ctx, { filename: file });
}

const tables = {
  items: ctx.ITEM_DATA,
  make: ctx.MAKE_DATA,
  alchemy: ctx.ALCHEMY_DATA,
  science: ctx.SCIENCE_DATA,
  magic: ctx.MAGIC_DATA,
  events: ctx.EVENT_DATA,
  places: ctx.PLACE_DATA,
  monsters: ctx.MST_DATA,
  prefixes: ctx.PREFIX_DATA,
  dungeons: ctx.DUNGEON_DATA,
  buildings: ctx.BUILDING_DATA,
  buildingUpgrades: ctx.BUILDING_UPDATE_DATA,
  traps: ctx.TRAP_DATA,
  crops: ctx.CROP_DATA,
  alco: ctx.ALCO_DATA,
  cook: ctx.COOK_DATA,
  trades: ctx.TRADE_DATA,
  skills: ctx.SKILL_DATA,
  robbers: ctx.ROBBER_DATA,
  itemTypes: ctx.TYPE_DATA,
  balance: {
    STOLE: ctx.STOLE,
    STOLE_CHANCE: ctx.STOLE_CHANCE,
    ROBBER_DAY: ctx.ROBBER_DAY,
    MAX_STATE: ctx.MAX_STATE,
    COOK_TIME_NEED: ctx.COOK_TIME_NEED,
    MAKE_SPEED_MUL: ctx.MAKE_SPEED_MUL,
    COOK_SPEED_MUL: ctx.COOK_SPEED_MUL,
    BIG_BOX_BASE_SIZE: ctx.BIG_BOX_BASE_SIZE,
    BAG_BASE_SIZE: ctx.BAG_BASE_SIZE,
    FULL_DESC_PER_HOUR: ctx.FULL_DESC_PER_HOUR,
    MOIST_DESC_PER_HOUR: ctx.MOIST_DESC_PER_HOUR,
    SAN_DESC_PER_HOUR: ctx.SAN_DESC_PER_HOUR,
    PICK_TIME: ctx.PICK_TIME,
    NIGHT_BEGIN: ctx.NIGHT_BEGIN,
    NIGHT_END: ctx.NIGHT_END,
    SEASON_CIRCLE: ctx.SEASON_CIRCLE,
    TRADE_MUL: ctx.TRADE_MUL,
    UPPER_CHANCE: ctx.UPPER_CHANCE,
  },
  initialState: {
    buildingInit: ctx.BUILDING_INIT,
    boxInit: ctx.BOX_INIT,
    playerStateInit: ctx.PLAYER_STATE_INIT,
    durableInit: ctx.DURABLE_INIT,
    tradeInit: ctx.TRADE_INIT,
    coolDownInit: ctx.COOL_DOWN_INIT,
    eventInit: ctx.EVENT_INIT,
    placeInit: ctx.PLACE_INIT,
    robberInit: ctx.ROBBER_INIT,
  },
};

// Strip undefined / validate JSON-serializability
for (const [name, data] of Object.entries(tables)) {
  const json = JSON.stringify(data, null, 2);
  fs.writeFileSync(path.join(OUT_DIR, `${name}.json`), json + '\n', 'utf8');
}

// Referential integrity gate
const itemIds = new Set(Object.keys(tables.items));
const mstIds = new Set(Object.keys(tables.monsters));
const scienceIds = new Set(Object.keys(tables.science));
const broken = [];

for (const [groupName, group] of [['make', tables.make], ['alchemy', tables.alchemy], ['science', tables.science], ['magic', tables.magic]]) {
  for (const [id, def] of Object.entries(group)) {
    if ((groupName === 'make' || groupName === 'alchemy') && !itemIds.has(id)) {
      broken.push(`${groupName}.${id} output missing from items`);
    }
    for (const reqId of Object.keys(def.require || {})) {
      if (!itemIds.has(reqId)) broken.push(`${groupName}.${id}.require.${reqId} missing from items`);
    }
    if (def.science && !scienceIds.has(def.science)) {
      broken.push(`${groupName}.${id}.science=${def.science} missing from science`);
    }
  }
}

for (const [floor, def] of Object.entries(tables.dungeons)) {
  for (const mId of Object.keys(def.mst || {})) {
    if (!mstIds.has(mId)) broken.push(`dungeons.${floor}.mst.${mId} missing from monsters`);
  }
  for (const r of def.reward || []) {
    for (const tId of Object.keys(r.things || {})) {
      if (!itemIds.has(tId)) broken.push(`dungeons.${floor}.reward.${tId} missing from items`);
    }
  }
}

if (broken.length > 0) {
  console.error('Migration referential integrity failed:\n' + broken.join('\n'));
  process.exit(1);
}

console.log(`Migrated ${Object.keys(tables).length} JSON tables cleanly (items=${itemIds.size}, monsters=${mstIds.size}, science=${scienceIds.size}, brokenRefs=0).`);
