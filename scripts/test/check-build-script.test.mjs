import { describe, expect, it } from 'vitest';
import { bundlesHost } from '../check.mjs';

const BASE = 'esbuild src/index.js --bundle --format=cjs --platform=neutral --outfile=dist/index.js --external:react --external:react-dom --external:react-dom/client --external:react/jsx-runtime';

describe('a plugin build script', () => {
  it('is refused when it would bundle the host', () => {
    // category-tabs and hello-world before the fix: the directory's build failed on them.
    expect(bundlesHost(BASE)).toBe(true);
    expect(bundlesHost(`${BASE} --external:@plugin-host/ui`)).toBe(true);
  });

  it('passes with the host kept external', () => {
    expect(bundlesHost(`${BASE} --external:@plugin-host`)).toBe(false);
    expect(bundlesHost(`${BASE} --external:@plugin-host --external:@plugin-host/ui`)).toBe(false);
    expect(bundlesHost(`${BASE} --external:@plugin-host && node -e "copy()"`)).toBe(false);
  });

  it('leaves scripts that don\'t call esbuild alone', () => {
    expect(bundlesHost('node ../scripts/build.mjs')).toBe(false);
  });
});
