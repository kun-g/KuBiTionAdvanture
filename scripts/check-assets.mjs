import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, 'apps', 'web', 'public');
const manifestSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'src', 'assets', 'classic-manifest.ts'), 'utf8');
const urls = [...new Set([...manifestSrc.matchAll(/['"](\/assets\/sprites\/[^'"]+)['"]/g)].map(m => m[1]))];

const missing = [];
for (const url of urls) {
  const diskPath = path.join(PUBLIC_DIR, url.replace(/^\//, ''));
  if (!fs.existsSync(diskPath)) missing.push(url);
}

if (missing.length > 0) {
  console.error('Asset pipeline check failed — missing sprite files:\n' + missing.join('\n'));
  process.exit(1);
}
console.log(`check-assets OK: ${urls.length}/${urls.length} manifest sprite assets verified on disk.`);
