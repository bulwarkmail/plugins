import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, proxyResponse } from '../../test-utils/fake-api.mjs';
import { NEXTCLOUD_LOGO } from '../src/lib/pictures.js';
import { NEXTCLOUD, forgetThemes, themeOf } from '../src/lib/theme.js';

const conn = { origin: 'https://cloud.example', userId: 'alice' };

function apiWith(theming, logo = () => proxyResponse(new Uint8Array([1, 2]).buffer, { headers: { 'content-type': 'image/svg+xml' } })) {
  return fakeApi({ handlers: {
    'proxy.fetch': async (_id, url) => (url.includes('/capabilities')
      ? proxyResponse(JSON.stringify({ ocs: { data: { capabilities: { theming } } } }))
      : logo(url)),
  } });
}
const drawn = { src: 'data:image/png;base64,AAAA', width: 90 };
const acme = { name: 'ACME Cloud', color: '#ffcc00', 'color-text': '#000000', 'color-element': '#8a6d00', logo: 'http://10.0.0.5/apps/theming/image/logo?v=3' };

describe("the server's theme", () => {
  beforeEach(forgetThemes);

  it('takes its name, colours and logo, fetched from the address the user connected to', async () => {
    const api = apiWith(acme);
    const draw = vi.fn(async () => drawn);
    expect(await themeOf(api, conn, draw)).toEqual({ name: 'ACME Cloud', color: '#ffcc00', textColor: '#000000', accent: '#8a6d00', logo: drawn });
    expect(api.calls('proxy.fetch')[1].args[1]).toBe('https://cloud.example/apps/theming/image/logo?v=3');
    expect(draw).toHaveBeenCalledWith('data:image/svg+xml;base64,AQI=');
    await themeOf(api, conn, draw);
    expect(api.calls('proxy.fetch')).toHaveLength(2);
  });

  it("keeps Nextcloud's logo as it is, and black on a light colour", async () => {
    const own = { ...acme, name: 'Nextcloud', logo: 'https://cloud.example/core/img/logo/logo.svg?v=0' };
    const draw = vi.fn(async () => drawn);
    expect((await themeOf(apiWith({ ...own, color: '#00679e', 'color-text': '#ffffff' }), conn, draw)).logo).toBe(NEXTCLOUD_LOGO);
    forgetThemes();
    expect((await themeOf(apiWith(own), conn, draw)).logo).toBe(drawn);
    expect(draw).toHaveBeenCalledExactlyOnceWith(NEXTCLOUD_LOGO.src, { black: true });
  });

  it('shows the name when the logo cannot be read, and the default look when nothing can', async () => {
    const theme = await themeOf(apiWith(acme, () => proxyResponse('', { status: 404 })), conn, async () => drawn);
    expect(theme).toMatchObject({ name: 'ACME Cloud', color: '#ffcc00' });
    expect(theme).not.toHaveProperty('logo');
    forgetThemes();
    const down = fakeApi({ handlers: { 'proxy.fetch': async () => { throw new Error('offline'); } } });
    expect(await themeOf(down, conn)).toBe(NEXTCLOUD);
  });
});
