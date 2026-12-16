#!/usr/bin/env node
// Plugins with dependencies of their own (smime: pkijs, asn1js, @noble/ciphers
// and friends) keep them in <plugin>/node_modules, installed from
// <plugin>/package-lock.json. The repository's own install doesn't reach
// them, so this installs them, and the build checks them.
//
//   node scripts/plugin-deps.mjs            install (npm ci) where missing or out of date
//   node scripts/plugin-deps.mjs --check    only say which are missing or out of date
//
// Runs as the repository's postinstall, so `npm ci && npm run build` in a
// fresh checkout builds every plugin.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Plugin folders whose package.json lists dependencies (devDependencies don't count: the root has esbuild). */
export function pluginsWithDependencies(root = ROOT) {
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(path.join(root, d.name, 'manifest.json')) && existsSync(path.join(root, d.name, 'package.json')))
    .map((d) => d.name)
    .filter((dir) => Object.keys(JSON.parse(readFileSync(path.join(root, dir, 'package.json'), 'utf8')).dependencies ?? {}).length > 0);
}

/**
 * Packages whose installed version differs from the plugin's lockfile, or
 * that aren't installed: [] when node_modules matches. Production packages
 * only; the build uses the root's esbuild.
 */
export function staleDependencies(dir, root = ROOT) {
  const lock = JSON.parse(readFileSync(path.join(root, dir, 'package-lock.json'), 'utf8'));
  const out = [];
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    if (!key.startsWith('node_modules/') || entry.dev || entry.optional) continue;
    const pkg = path.join(root, dir, key, 'package.json');
    const installed = existsSync(pkg) ? JSON.parse(readFileSync(pkg, 'utf8')).version : null;
    if (installed !== entry.version) out.push(`${key.slice('node_modules/'.length)} ${installed ?? 'missing'} (lockfile: ${entry.version})`);
  }
  return out;
}

function main() {
  const check = process.argv.includes('--check');
  let failed = 0;
  for (const dir of pluginsWithDependencies()) {
    const stale = staleDependencies(dir);
    if (!stale.length) continue;
    if (check) {
      console.error(`${dir}/node_modules is out of date: ${stale.join(', ')}. Run: npm ci --prefix ${dir}`);
      failed++;
      continue;
    }
    console.log(`installing ${dir}/node_modules from ${dir}/package-lock.json`);
    const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--prefix', dir, '--ignore-scripts', '--no-audit', '--no-fund'],
      { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
    if (r.status !== 0) failed++;
  }
  if (failed) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
