import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, 'apps', 'web', 'public');
const manifestSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'src', 'assets', 'classic-manifest.ts'), 'utf8');
const spriteUrls = [...new Set([...manifestSrc.matchAll(/['"](\/assets\/(?:sprites\/[^'"]+|[^/'"]+\.(?:png|jpg|jpeg|webp)))['"]/g)].map(m => m[1]))];
const iconUrls = [...new Set([...manifestSrc.matchAll(/['"](\/assets\/icons\/[^'"]+)['"]/g)].map(m => m[1]))];
const npcUrls = [...new Set([...manifestSrc.matchAll(/['"](\/assets\/npc\/[^'"]+)['"]/g)].map(m => m[1]))];
const audioUrls = [...new Set([...manifestSrc.matchAll(/['"](\/assets\/audio\/[^'"]+)['"]/g)].map(m => m[1]))];

const missing = [];
for (const url of [...spriteUrls, ...iconUrls, ...npcUrls, ...audioUrls]) {
  const diskPath = path.join(PUBLIC_DIR, url.replace(/^\//, ''));
  if (!fs.existsSync(diskPath)) missing.push(url);
}

if (missing.length > 0) {
  console.error('Asset pipeline check failed — missing asset files:\n' + missing.join('\n'));
  process.exit(1);
}
console.log(`check-assets OK: ${spriteUrls.length}/${spriteUrls.length} sprites + ${iconUrls.length}/${iconUrls.length} icons + ${npcUrls.length}/${npcUrls.length} npc + ${audioUrls.length}/${audioUrls.length} audio assets verified on disk.`);
