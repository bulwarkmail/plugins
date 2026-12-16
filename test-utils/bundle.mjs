// Load a plugin the way the webmail's sandbox does: bundled to CommonJS with
// React, the host api and the UI kit left out, then evaluated with a
// `require` that hands in React, the given api and the kit stand-in.
//
//   const plugin = await loadPlugin('plugin-template', fakeApi());
//   await plugin.activate(api);
//
// Each call evaluates the bundle afresh, so module state starts clean.

import { build } from 'esbuild';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as kit from './ui-kit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const bundles = new Map();

async function bundle(dir) {
  if (!bundles.has(dir)) {
    const entry = ['src/index.js', 'src/index.jsx'].map((f) => path.join(ROOT, dir, f));
    const { existsSync } = await import('node:fs');
    const out = await build({
      entryPoints: [entry.find(existsSync)],
      bundle: true, format: 'cjs', platform: 'browser', target: 'es2020', write: false, logLevel: 'silent',
      jsx: 'automatic',
      external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', '@plugin-host', '@plugin-host/ui'],
    });
    bundles.set(dir, out.outputFiles[0].text);
  }
  return bundles.get(dir);
}

/** The plugin's exports (`activate`, `hooks`, `slots`), evaluated against `api`. */
export async function loadPlugin(dir, api) {
  const code = await bundle(dir);
  const mod = { exports: {} };
  const req = (name) => {
    if (name === '@plugin-host') return api;
    if (name === '@plugin-host/ui') return kit;
    if (name === 'react' || name === 'react/jsx-runtime' || name === 'react-dom' || name === 'react-dom/client') return require(name);
    throw new Error(`module ${name} is not available`);
  };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, req);
  const exp = mod.exports;
  return exp.default && !exp.activate && !exp.hooks ? exp.default : exp;
}
