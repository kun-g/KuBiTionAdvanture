import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'packages', 'content-classic', 'src', 'data');
const errors = [];

const loadJson = (name) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${name}.json`), 'utf8'));
const events = loadJson('events');
const items = loadJson('items');
const monsters = loadJson('monsters');
const places = loadJson('places');
const buildings = loadJson('buildings');

// 1. Original legacy/src/main.js eventMap 1:1 coverage & interactionType/forever parity
const legacyMain = fs.readFileSync(path.join(ROOT, 'legacy', 'src', 'main.js'), 'utf8');
const eventMapKeys = [...new Set([...[...legacyMain.matchAll(/this\.eventMap\.(\w+)\s*=/g)].map((m) => m[1]), 'tramp'])];
const legacyForeverKeys = [...new Set([...legacyMain.matchAll(/event\s*=\s*'(\w+)'\s+forever\s*=\s*'true'/g)].map((m) => m[1]))];
const VALID_TYPES = new Set(['quest', 'quest_repeatable', 'story_gift', 'tramp', 'boss', 'reincarnation', 'faction', 'thief', 'trainer']);

for (const key of eventMapKeys) {
  const ev = events[key];
  if (!ev) {
    errors.push(`eventMap key '${key}' is missing from events.json`);
    continue;
  }
  if (!ev.interactionType || !VALID_TYPES.has(ev.interactionType)) {
    errors.push(`events.json['${key}'] missing valid interactionType (got: ${ev.interactionType})`);
  }
}
for (const key of legacyForeverKeys) {
  const ev = events[key];
  if (!ev || ev.forever !== true || ev.interactionType !== 'quest_repeatable') {
    errors.push(`Repeatable event '${key}' must have forever: true and interactionType: 'quest_repeatable'`);
  }
}

// 2. Zero Dead Fields gate: verify key migrated JSON fields are consumed across domain/application/renderer-2d
function collectTsSource(dir) {
  let out = '';
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out += collectTsSource(full);
    else if (/\.(ts|tsx)$/.test(entry.name)) out += '\n' + fs.readFileSync(full, 'utf8');
  }
  return out;
}
const runtimeCode =
  collectTsSource(path.join(ROOT, 'packages', 'domain', 'src')) +
  collectTsSource(path.join(ROOT, 'packages', 'application', 'src')) +
  collectTsSource(path.join(ROOT, 'packages', 'plugins', 'renderer-2d', 'src'));

const REQUIRED_CONSUMED_FIELDS = ['d_1', 'd_2', 'want', 'giveDesc', 'get', 'chanceGet', 'place', 'mst', 'forever', 'action', 'timeNeed', 'event', 'upgrade'];
for (const field of REQUIRED_CONSUMED_FIELDS) {
  const pattern = new RegExp(`\\.${field}\\b`);
  if (!pattern.test(runtimeCode)) {
    errors.push(`Dead migrated field detected: '.${field}' is never consumed in domain/application/renderer-2d`);
  }
}

// 3. Manifest key cross-validation against packages/content-classic/src/data/*.json
const manifestSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'src', 'assets', 'classic-manifest.ts'), 'utf8');
function extractSectionKeys(sectionName) {
  const re = new RegExp(`${sectionName}:\\s*\\{([\\s\\S]*?)\\n\\s*\\},`);
  const match = manifestSrc.match(re);
  if (!match) return [];
  return [...match[1].matchAll(/^\s*(\w+)\s*:/gm)].map((m) => m[1]);
}

const VALID_NPC_ROLES = new Set(['tramp', 'elder', 'bountyHunter', 'merchant']);
for (const k of extractSectionKeys('buildings')) {
  if (!buildings[k]) errors.push(`classic-manifest.ts buildings key '${k}' does not exist in buildings.json`);
}
for (const k of extractSectionKeys('places')) {
  if (k !== 'home' && !places[k]) errors.push(`classic-manifest.ts places key '${k}' does not exist in places.json`);
}
const manifestMonsterKeys = new Set(extractSectionKeys('monsters'));
for (const k of manifestMonsterKeys) {
  if (!monsters[k]) errors.push(`classic-manifest.ts monsters key '${k}' does not exist in monsters.json`);
}
for (const k of Object.keys(monsters)) {
  if (!manifestMonsterKeys.has(k)) {
    errors.push(`monsters.json key '${k}' is missing a portrait mapping in classic-manifest.ts`);
  }
}
for (const k of extractSectionKeys('itemIcons')) {
  if (!items[k]) errors.push(`classic-manifest.ts itemIcons key '${k}' does not exist in items.json`);
}
for (const k of extractSectionKeys('npcPortraits')) {
  if (!VALID_NPC_ROLES.has(k)) errors.push(`classic-manifest.ts npcPortraits key '${k}' is not in approved NPC role whitelist`);
}

// 4. Forbid hardcoded generic placeholder event button copy in renderer-2d
const renderer2dSrc = collectTsSource(path.join(ROOT, 'packages', 'plugins', 'renderer-2d', 'src'));
if (renderer2dSrc.includes('收下并继续')) {
  errors.push(`renderer-2d must not contain hardcoded generic placeholder copy '收下并继续'`);
}
if (renderer2dSrc.includes('理智')) {
  errors.push(`renderer-2d must use unified i18n term '精神' instead of conflicting term '理智'`);
}
if (renderer2dSrc.includes('饱食')) {
  errors.push(`renderer-2d must use unified i18n term '满腹' instead of conflicting term '饱食'`);
}
if (/\?\?\s*ev\.reasonCode/.test(renderer2dSrc)) {
  errors.push(`renderer-2d must not fall back to raw uppercase ev.reasonCode; use translateErrorCode()`);
}
if (runtimeCode.includes('SLEEP_TIER_LABELS') || runtimeCode.includes('毛皮床') || runtimeCode.includes('羽绒床')) {
  errors.push(`Runtime code must not hardcode sleep tier names (SLEEP_TIER_LABELS/毛皮床/羽绒床); read from items.json via catalog`);
}
if (/\bb\.level\b/.test(renderer2dSrc)) {
  errors.push(`renderer-2d must use data-driven b.displayLabel / b.upgradeLevel instead of static b.level`);
}
if (/['"]town['"]/.test(renderer2dSrc) || /['"]tramp['"]/.test(renderer2dSrc)) {
  errors.push(`renderer-2d must not hardcode classic content IDs ('town' / 'tramp'); read from ViewModel metadata`);
}
if (renderer2dSrc.includes('SEASON_LABELS')) {
  errors.push(`renderer-2d must not redefine SEASON_LABELS; use getSeasonLabel() from @kubition/application`);
}
const domainAndAppNoI18n =
  collectTsSource(path.join(ROOT, 'packages', 'domain', 'src')) +
  fs.readdirSync(path.join(ROOT, 'packages', 'application', 'src'))
    .filter((f) => f.endsWith('.ts') && f !== 'i18n.ts')
    .map((f) => fs.readFileSync(path.join(ROOT, 'packages', 'application', 'src', f), 'utf8'))
    .join('\n');
if (/damage\s*\?\?\s*12\b/.test(domainAndAppNoI18n) || /range\s*\?\?\s*5\b/.test(domainAndAppNoI18n)) {
  errors.push(`domain/application must not use magic weapon fallbacks (damage ?? 12 / range ?? 5); read noWeapon / balance.json`);
}
if (/\[\s*['"][\u4e00-\u9fa5]+['"]\s*,\s*['"][\u4e00-\u9fa5]+['"]\s*,\s*['"][\u4e00-\u9fa5]+['"]/.test(domainAndAppNoI18n)) {
  errors.push(`domain/application (non-i18n) must not define hardcoded Chinese string literal arrays; move to packages/application/src/i18n.ts`);
}

// 5. Special-place non-empty-shell gate: every place without resources/things/mst/event/entry must have a dedicated UI handler
const classicIndexSrc = fs.readFileSync(path.join(ROOT, 'packages', 'content-classic', 'src', 'index.ts'), 'utf8');
for (const [placeId, pDef] of Object.entries(places)) {
  const hasWildInteraction =
    Object.keys(pDef.resource ?? {}).length > 0 ||
    Object.keys(pDef.things ?? {}).length > 0 ||
    Object.keys(pDef.mst ?? {}).length > 0 ||
    Object.keys(pDef.event ?? {}).length > 0 ||
    Boolean(pDef.entry);
  if (!hasWildInteraction) {
    const isAcademy = classicIndexSrc.includes(`academyPlaceId: '${placeId}'`) && renderer2dSrc.includes('vm.atAcademy');
    if (!isAcademy) {
      errors.push(`Special place '${placeId}' (${pDef.name}) has no wilderness interactions and no dedicated UI panel`);
    }
  }
}

if (errors.length > 0) {
  console.error('check-parity FAILED:\n' + errors.map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}
console.log(
  `check-parity OK: ${eventMapKeys.length}/${eventMapKeys.length} eventMap keys aligned, ${REQUIRED_CONSUMED_FIELDS.length}/${REQUIRED_CONSUMED_FIELDS.length} fields consumed, all manifest keys verified.`
);
