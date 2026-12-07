import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx|mts)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const PACKAGES = [
  { name: '@kubition/domain', dir: 'packages/domain/src' },
  { name: '@kubition/application', dir: 'packages/application/src' },
  { name: '@kubition/content-classic', dir: 'packages/content-classic/src' },
  { name: '@kubition/plugin-renderer-text', dir: 'packages/plugins/renderer-text/src' },
  { name: '@kubition/plugin-renderer-2d', dir: 'packages/plugins/renderer-2d/src' },
  { name: '@kubition/plugin-audio', dir: 'packages/plugins/audio/src' },
  { name: '@kubition/plugin-agent-autopilot', dir: 'packages/plugins/agent-autopilot/src' },
  { name: '@kubition/plugin-ai-narrator', dir: 'packages/plugins/ai-narrator/src' },
  { name: '@kubition/web', dir: 'apps/web/src' },
];

const violations = [];
const edges = new Map(PACKAGES.map((p) => [p.name, new Set()]));

function extractImports(src) {
  return [...src.matchAll(/(?:import|export)\s+(?:type\s+)?[\s\S]*?from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
}

// Build workspace dependency graph + check forbidden patterns
for (const pkg of PACKAGES) {
  for (const file of walk(path.join(ROOT, pkg.dir))) {
    const rel = path.relative(ROOT, file);
    const src = fs.readFileSync(file, 'utf8');
    for (const imp of extractImports(src)) {
      if (imp.startsWith('@kubition/')) {
        edges.get(pkg.name).add(imp);
      }
      if (pkg.name === '@kubition/domain' && (/^@kubition\//.test(imp) || /^(react|react-dom|pixi\.js|zod|vite)/.test(imp))) {
        violations.push(`${rel}: domain must have zero dependencies (found "${imp}")`);
      }
      if (pkg.name === '@kubition/application' && (/^@kubition\/(content-|plugin-|web|desktop)/.test(imp) || /^(react|react-dom|pixi\.js)/.test(imp))) {
        violations.push(`${rel}: application must not depend on outer/UI packages (found "${imp}")`);
      }
      if (pkg.name.startsWith('@kubition/plugin-') && (/^@kubition\/(domain|content-)/.test(imp))) {
        violations.push(`${rel}: plugin must depend only on @kubition/application contracts (found "${imp}")`);
      }
    }
    if (pkg.name === '@kubition/domain') {
      if (/\bMath\.random\s*\(/.test(src)) violations.push(`${rel}: domain must use injected RandomPort`);
      if (/\bDate\.now\s*\(/.test(src)) violations.push(`${rel}: domain must not call Date.now()`);
      if (/\b(window|document|localStorage|indexedDB)\b/.test(src)) violations.push(`${rel}: domain must not touch browser globals`);
      if (/['"](bread|water|iceWater|robber_1|makeTable)['"]/.test(src)) {
        violations.push(`${rel}: domain must not hardcode volatile content-pack entity IDs`);
      }
    }
    if (pkg.name === '@kubition/plugin-renderer-2d' || pkg.name === '@kubition/plugin-agent-autopilot') {
      if (/['"](bread|water|iceWater|robber_1|makeTable)['"]/.test(src)) {
        violations.push(`${rel}: stable plugin must not hardcode volatile content-pack entity IDs`);
      }
    }
  }
}

// Compute Stable Dependencies Principle (SDP): I = Ce / (Ca + Ce)
// Rule: For every workspace edge A -> B, I(A) must be >= I(B) (volatile depends on stable!)
const Ca = new Map(PACKAGES.map((p) => [p.name, 0]));
const Ce = new Map(PACKAGES.map((p) => [p.name, edges.get(p.name).size]));
for (const [, deps] of edges) {
  for (const d of deps) Ca.set(d, (Ca.get(d) ?? 0) + 1);
}
const instability = new Map();
for (const pkg of PACKAGES) {
  const ca = Ca.get(pkg.name) ?? 0;
  const ce = Ce.get(pkg.name) ?? 0;
  instability.set(pkg.name, ca + ce === 0 ? 0 : Number((ce / (ca + ce)).toFixed(2)));
}

for (const [from, deps] of edges) {
  const iFrom = instability.get(from);
  for (const to of deps) {
    const iTo = instability.get(to);
    if (iFrom < iTo) {
      violations.push(`SDP VIOLATION: ${from} (I=${iFrom}) depends on more volatile ${to} (I=${iTo})`);
    }
  }
}

if (violations.length > 0) {
  console.error('Architectural / SDP violations detected:\n' + violations.map((v) => '  - ' + v).join('\n'));
  process.exit(1);
}

console.log('dep-check OK: 0 boundary & SDP violations. Package Instability I = Ce/(Ca+Ce):');
for (const pkg of PACKAGES) {
  console.log(`  ${pkg.name.padEnd(34)} Ca=${Ca.get(pkg.name)} Ce=${Ce.get(pkg.name)} I=${instability.get(pkg.name).toFixed(2)}`);
}
