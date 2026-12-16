import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pluginsWithDependencies, staleDependencies } from '../plugin-deps.mjs';

let root;
afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }); });

function plugin(dir, { dependencies, lock = {}, installed = {} }) {
  mkdirSync(path.join(root, dir), { recursive: true });
  writeFileSync(path.join(root, dir, 'manifest.json'), '{}');
  writeFileSync(path.join(root, dir, 'package.json'), JSON.stringify({ name: dir, dependencies, devDependencies: { esbuild: '^0.24.0' } }));
  writeFileSync(path.join(root, dir, 'package-lock.json'), JSON.stringify({
    packages: {
      '': {},
      'node_modules/esbuild': { version: '0.24.2', dev: true },
      ...Object.fromEntries(Object.entries(lock).map(([name, version]) => [`node_modules/${name}`, { version }])),
    },
  }));
  for (const [name, version] of Object.entries(installed)) {
    mkdirSync(path.join(root, dir, 'node_modules', name), { recursive: true });
    writeFileSync(path.join(root, dir, 'node_modules', name, 'package.json'), JSON.stringify({ name, version }));
  }
}

describe('plugin dependencies', () => {
  it('finds the plugins with dependencies of their own', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'plugin-deps-'));
    plugin('smime', { dependencies: { pkijs: '^3.4.0' } });
    plugin('gravatar', { dependencies: {} });
    expect(pluginsWithDependencies(root)).toEqual(['smime']);
  });

  it('names packages that are missing or at another version than the lockfile, and nothing when they match', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'plugin-deps-'));
    plugin('smime', {
      dependencies: { pkijs: '^3.4.0' },
      lock: { pkijs: '3.4.0', elliptic: '6.6.1', '@noble/ciphers': '2.4.0' },
      installed: { pkijs: '3.4.0', elliptic: '6.5.0' },
    });
    expect(staleDependencies('smime', root)).toEqual([
      'elliptic 6.5.0 (lockfile: 6.6.1)',
      '@noble/ciphers missing (lockfile: 2.4.0)',
    ]);
    plugin('smime', {
      dependencies: { pkijs: '^3.4.0' },
      lock: { pkijs: '3.4.0' },
      installed: { pkijs: '3.4.0' },
    });
    // esbuild is a dev dependency: the build uses the root's.
    expect(staleDependencies('smime', root)).toEqual([]);
  });
});
