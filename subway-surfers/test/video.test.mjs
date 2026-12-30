// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { COUNT, loadPart, partUrl } from '../src/lib/parts.js';
import manifest from '../manifest.json' with { type: 'json' };

describe('the parts of the video', () => {
  beforeEach(() => { URL.createObjectURL = vi.fn(() => 'blob:x'); });
  afterEach(() => { delete URL.createObjectURL; });

  it('starts over after the last one, all from a site the manifest names', () => {
    expect(partUrl(0)).toMatch(/\/part-01\.mp4$/);
    expect(partUrl(COUNT)).toBe(partUrl(0));
    expect(manifest.httpOrigins).toContain(new URL(partUrl(COUNT - 1)).origin);
  });

  it('gives a part as a video, and fails when the site refuses it', async () => {
    const api = (answer) => fakeApi({ handlers: { 'http.fetch': async () => answer } });
    expect(await loadPart(api({ ok: true, status: 200, bodyBytes: new Uint8Array(3) }), 0)).toBe('blob:x');
    expect(URL.createObjectURL.mock.calls[0][0]).toMatchObject({ type: 'video/mp4', size: 3 });
    await expect(loadPart(api({ ok: false, status: 429 }), 0)).rejects.toThrow('429');
  });
});
