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

const REPEATABLE_EVENTS = new Set([
  'drinker_end', 'farmer_end', 'minerFood', 'goblin_end', 'iceTownEvent_end', 'fireTownEvent_end',
]);
const DEDICATED_HANDLERS = {
  tramp: 'tramp',
  boss: 'boss',
  reincarnation: 'reincarnation',
  iceTownEvent: 'faction',
  fireTownEvent: 'faction',
  thief_2: 'thief',
  meleeUpgrade: 'trainer',
  shootUpgrade: 'trainer',
  magicUpgrade: 'trainer',
  agileUpgrade: 'trainer',
  defUpgrade: 'trainer',
  farmUpgrade: 'trainer',
  alcoUpgrade: 'trainer',
};
const STORY_GIFT_META = {
  miner: {
    place: '矿洞',
    get: { pickaxe: 1 },
    d_2: ['我们的矿洞有大量的矿石资源。', '你也要加入我们吗？', '采矿小分队标出了【矿洞】的位置，并赠予你一把铁镐。'],
  },
  trade: {
    place: '集市',
    get: { security: 2 },
    d_2: ['你好，我们正准备在这个偏僻的小镇设置集市。', '希望能方便大家交换物品。', '商队标出了【集市】的位置，并赠予你 2 张抵价券。'],
  },
  giveScroll: {
    get: { scroll: 1 },
    d_2: ['你好勇士，前方就是地牢了。', '地牢坑爹的设定是，你不能随时回去。', '别担心，我送你一个回城卷轴，祝你玩得愉快...'],
  },
  santa: {
    get: { security: 10, boilEgg: 2 },
    d_2: ['嗨，圣诞快乐！', '拿好你的礼物不要掉了！'],
  },
  huntIntro: {
    get: { meat: 1 },
    d_2: ['这里有很多小兔子，但要小心那些老鹰。', '对付它们最好带上一把猎枪。', '这些是我今天的猎物，很乐意与你分享。'],
  },
  robberQuestGet: {
    place: '贼窝',
    d_2: ['几个星期前，一个村民离开家去远处采草药，被盗贼袭击了，小镇因此人心惶惶。', '你能帮我去贼窝解决掉一些贼吗？贼窝里的赃物都归你了。', '村长标记出了【贼窝】的位置。'],
  },
  spiderQuestGet: {
    place: '蜘蛛巢穴',
    d_2: ['村子的侦察兵报告说周边地区充斥着可怕的蜘蛛，并且已经建立了自己的巢穴。', '你能帮我去蜘蛛巢穴解决掉蛛魔的首领吗？', '村长标记出了【蜘蛛巢穴】的位置。'],
  },
  dragonQuestGet: {
    place: '龙之峡谷',
    d_2: ['我们接到越来越多的报告，邪恶的龙群正在滋扰附近的地区。', '我给那些畜牲挂了悬赏，但我相信只有你能阻止它们。', '村长标记出了【龙之峡谷】的位置。'],
  },
};
function inferNpcPortrait(id, ev) {
  if (id === 'tramp') return 'tramp';
  if (id.startsWith('map_') || id.endsWith('QuestGet') || id.endsWith('Quest') || ev.name === '长者' || ev.name === '村长') return 'elder';
  if (id === 'huntIntro' || id.startsWith('traces_') || id.startsWith('police_') || ev.name === '赏金猎人' || ev.name === '年迈的猎人') return 'bountyHunter';
  if (id === 'trade' || id.startsWith('farmer_') || id.startsWith('drinker_') || ev.name === '商队') return 'merchant';
  return undefined;
}
for (const [id, ev] of Object.entries(tables.events)) {
  if (DEDICATED_HANDLERS[id]) {
    ev.interactionType = DEDICATED_HANDLERS[id];
  } else if (STORY_GIFT_META[id]) {
    ev.interactionType = 'story_gift';
    Object.assign(ev, STORY_GIFT_META[id]);
  } else if (REPEATABLE_EVENTS.has(id)) {
    ev.interactionType = 'quest_repeatable';
    ev.forever = true;
  } else {
    ev.interactionType = 'quest';
  }
  const portrait = inferNpcPortrait(id, ev);
  if (portrait) ev.npcPortraitId = portrait;
}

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
