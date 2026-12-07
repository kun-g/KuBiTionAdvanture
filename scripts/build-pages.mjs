import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const WEB_DIR = path.join(ROOT, 'apps', 'web');
const WEB_DIST_DIR = path.join(WEB_DIR, 'dist');
const LEGACY_DIR = path.join(ROOT, 'legacy');
const OUT_DIR = path.join(ROOT, 'dist-pages');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function normalizeBasePath(raw) {
  if (!raw || raw === '/') return '/';
  const withLeading = raw.startsWith('/') ? raw : `/${raw}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

function detectGitSha() {
  if (process.env.VITE_GIT_SHA) return process.env.VITE_GIT_SHA;
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'local';
  }
}

const basePath = normalizeBasePath(process.env.VITE_BASE_PATH ?? '/KuBiTionAdvanture/');
const gitSha = detectGitSha();
const shortSha = gitSha === 'local' ? 'local' : gitSha.slice(0, 7);
const builtAt = process.env.VITE_BUILD_TIME ?? new Date().toISOString();
const refName = process.env.GITHUB_REF_NAME ?? 'local';

console.log(`Building GitHub Pages bundle: base=${basePath}, version=${pkg.version}, sha=${shortSha}`);

const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
execFileSync(npxCmd, ['vite', 'build', 'apps/web'], {
  cwd: ROOT,
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_BASE_PATH: basePath,
    VITE_APP_VERSION: pkg.version,
    VITE_GIT_SHA: shortSha,
    VITE_BUILD_TIME: builtAt,
  },
});

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.cpSync(WEB_DIST_DIR, OUT_DIR, { recursive: true });

if (fs.existsSync(LEGACY_DIR)) {
  fs.cpSync(LEGACY_DIR, path.join(OUT_DIR, 'legacy'), { recursive: true });
}

fs.writeFileSync(path.join(OUT_DIR, '.nojekyll'), '', 'utf8');
fs.writeFileSync(
  path.join(OUT_DIR, 'version.json'),
  JSON.stringify(
    {
      name: pkg.name,
      version: pkg.version,
      sha: gitSha,
      shortSha,
      ref: refName,
      basePath,
      builtAt,
    },
    null,
    2
  ) + '\n',
  'utf8'
);

// Verify staged Pages bundle integrity (including every sprite declared in classic-manifest.ts)
const manifestSrc = fs.readFileSync(path.join(WEB_DIR, 'src', 'assets', 'classic-manifest.ts'), 'utf8');
const manifestSprites = [
  ...new Set([...manifestSrc.matchAll(/['"](\/assets\/sprites\/[^'"]+)['"]/g)].map((m) => m[1].replace(/^\//, ''))),
];

const requiredFiles = [
  'index.html',
  '.nojekyll',
  'version.json',
  'legacy/index.html',
  ...manifestSprites,
];

const missing = requiredFiles.filter((rel) => !fs.existsSync(path.join(OUT_DIR, rel)));
if (missing.length > 0) {
  console.error('Pages bundle verification failed — missing files:\n' + missing.join('\n'));
  process.exit(1);
}

const indexHtml = fs.readFileSync(path.join(OUT_DIR, 'index.html'), 'utf8');
if (basePath !== '/' && !indexHtml.includes(basePath)) {
  console.error(`Pages bundle verification failed — index.html does not reference expected base path "${basePath}".`);
  process.exit(1);
}

console.log(`build-pages OK: staged ${OUT_DIR} (${requiredFiles.length} key artifacts verified).`);
