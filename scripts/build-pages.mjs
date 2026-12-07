import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const WEB_DIR = path.join(ROOT, 'apps', 'web');
const WEB_DIST_DIR = path.join(WEB_DIR, 'dist');
const LEGACY_DIR = path.join(ROOT, 'legacy');
const OUT_DIR = path.join(ROOT, 'dist-pages');
const SYNC_HISTORY_PATH = path.join(ROOT, 'docs', 'SYNC_HISTORY.json');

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

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderSyncLogHtml(history, meta) {
  const rows = (history.entries ?? [])
    .map((entry) => {
      const prLink = entry.prUrl
        ? `<a href="${escapeHtml(entry.prUrl)}" target="_blank" rel="noreferrer">${escapeHtml(entry.prUrl.replace(/^https:\/\/github\.com\/[^/]+\/[^/]+\//, ''))} ↗</a>`
        : '-';
      return `<tr>
        <td><span class="badge">${escapeHtml(entry.version)}</span></td>
        <td><code>${escapeHtml(entry.release)}</code></td>
        <td>${escapeHtml(entry.syncedAt)}</td>
        <td>${prLink}</td>
        <td>${escapeHtml(entry.notes ?? '')}</td>
      </tr>`;
    })
    .join('\n');

  const liveLogBtn = history.driveLiveLogUrl
    ? `<a class="btn primary" href="${escapeHtml(history.driveLiveLogUrl)}" target="_blank" rel="noreferrer">查看 Google Drive 实时守护进程日志 ↗</a>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>同步与版本发布日志 · 超苦逼冒险者</title>
  <link rel="shortcut icon" type="image/x-icon" href="./favicon.ico" />
  <style>
    body { margin: 0; background: #151412; color: #F2EDE4; font-family: system-ui, -apple-system, sans-serif; line-height: 1.5; }
    .wrap { max-width: 1020px; margin: 0 auto; padding: 24px 16px 48px; }
    h1 { margin: 0 0 6px; font-size: 20px; }
    .sub { color: #A69C8E; font-size: 13px; margin-bottom: 18px; }
    .bar { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 20px; }
    .btn { display: inline-block; padding: 7px 12px; border-radius: 7px; font-size: 13px; font-weight: 600; text-decoration: none; border: 1px solid #36312B; background: #24201C; color: #F2EDE4; }
    .btn.primary { background: #D95D24; border-color: #D95D24; color: #fff; }
    .card { background: #1C1916; border: 1px solid #36312B; border-radius: 10px; overflow: hidden; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #2A2520; vertical-align: top; }
    th { background: #221E1A; color: #A69C8E; font-weight: 600; font-size: 12px; }
    tr:last-child td { border-bottom: none; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #26201B; border: 1px solid #574636; color: #FDE68A; font-family: monospace; font-size: 12px; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #93C5FD; }
    a { color: #2DD4BF; }
    .meta { margin-top: 14px; font-size: 12px; color: #8C8275; font-family: monospace; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>超苦逼冒险者 · 版本同步日志</h1>
    <div class="sub">当前线上部署版本：<strong>v${escapeHtml(meta.version)}</strong>（<code>${escapeHtml(meta.shortSha)}</code>） · 构建时间：${escapeHtml(meta.builtAt)}</div>
    <div class="bar">
      <a class="btn" href="./">← 返回游戏</a>
      ${liveLogBtn}
      <a class="btn" href="https://github.com/kun-g/KuBiTionAdvanture/actions" target="_blank" rel="noreferrer">GitHub Actions 部署记录 ↗</a>
      <a class="btn" href="./version.json" target="_blank" rel="noreferrer">version.json ↗</a>
    </div>
    <div class="card">
      <table>
        <thead>
          <tr><th>版本</th><th>Drive 归档</th><th>同步时间 (UTC)</th><th>PR</th><th>说明</th></tr>
        </thead>
        <tbody>
          ${rows}
        </tbody>
      </table>
    </div>
    <div class="meta">提示：若想查看守护进程是否在线、最近一次心跳时间或任何同步失败详情，请点击上方「Google Drive 实时守护进程日志」。</div>
  </div>
</body>
</html>
`;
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

const versionMeta = {
  name: pkg.name,
  version: pkg.version,
  sha: gitSha,
  shortSha,
  ref: refName,
  basePath,
  builtAt,
};

fs.writeFileSync(path.join(OUT_DIR, '.nojekyll'), '', 'utf8');
fs.writeFileSync(path.join(OUT_DIR, 'version.json'), JSON.stringify(versionMeta, null, 2) + '\n', 'utf8');

const syncHistory = fs.existsSync(SYNC_HISTORY_PATH)
  ? JSON.parse(fs.readFileSync(SYNC_HISTORY_PATH, 'utf8'))
  : { entries: [] };
fs.writeFileSync(path.join(OUT_DIR, 'sync-history.json'), JSON.stringify(syncHistory, null, 2) + '\n', 'utf8');
fs.writeFileSync(path.join(OUT_DIR, 'sync-log.html'), renderSyncLogHtml(syncHistory, versionMeta), 'utf8');

// Verify staged Pages bundle integrity (including every sprite & audio asset declared in classic-manifest.ts)
const manifestSrc = fs.readFileSync(path.join(WEB_DIR, 'src', 'assets', 'classic-manifest.ts'), 'utf8');
const manifestAssets = [
  ...new Set([...manifestSrc.matchAll(/['"](\/assets\/(?:sprites|audio)\/[^'"]+)['"]/g)].map((m) => m[1].replace(/^\//, ''))),
];

const requiredFiles = [
  'index.html',
  '.nojekyll',
  'version.json',
  'sync-log.html',
  'sync-history.json',
  'legacy/index.html',
  ...manifestAssets,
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
