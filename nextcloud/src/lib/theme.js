// How the user's Nextcloud looks: the name, colours and logo its
// administrator set (the theming app), for the block of files in a message.
// Anything that can't be read falls back to Nextcloud's own look.

import { ncRequest, ocs } from './client.js';
import { NEXTCLOUD_LOGO } from './pictures.js';

export const NEXTCLOUD = { name: 'Nextcloud', color: '#00679e', textColor: '#ffffff', accent: '#00679e', logo: NEXTCLOUD_LOGO };

const LOGO_HEIGHT = 24;
const MAX_LOGO_WIDTH = 160;
const DEFAULT_LOGO = /\/core\/img\/logo\/logo\.(?:svg|png)$/;
const hex = (value) => (/^#[0-9a-f]{6}$/i.test(value ?? '') ? value : '');

/** A picture as a PNG three times the size it is shown at, 24px high; `black` as Nextcloud turns its white logo on a light colour. */
export async function drawLogo(src, { black = false } = {}) {
  const image = new Image();
  image.src = src;
  await image.decode();
  // An SVG without a size of its own has none here; Nextcloud's is 2:1.
  const ratio = image.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : 2;
  const width = Math.max(1, Math.min(MAX_LOGO_WIDTH, Math.round(LOGO_HEIGHT * ratio)));
  const height = Math.min(LOGO_HEIGHT, width / ratio);
  const canvas = document.createElement('canvas');
  canvas.width = width * 3;
  canvas.height = LOGO_HEIGHT * 3;
  const pen = canvas.getContext('2d');
  pen.drawImage(image, 0, ((LOGO_HEIGHT - height) / 2) * 3, width * 3, height * 3);
  if (black) {
    pen.globalCompositeOperation = 'source-in';
    pen.fillRect(0, 0, canvas.width, canvas.height);
  }
  return { src: canvas.toDataURL('image/png'), width };
}

function dataUrl(bytes, type) {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return `data:${type};base64,${btoa(binary)}`;
}

async function logoOf(api, conn, theming, textColor, draw) {
  // The address is the one Nextcloud knows itself by; the connection may use another.
  const { pathname, search } = new URL(theming.logo, conn.origin);
  if (DEFAULT_LOGO.test(pathname)) {
    return textColor.toLowerCase() === '#ffffff' ? NEXTCLOUD_LOGO : draw(NEXTCLOUD_LOGO.src, { black: true });
  }
  const res = await ncRequest(api, `${conn.origin}${pathname}${search}`, { method: 'GET', responseType: 'arraybuffer' });
  const type = /^image\/[\w.+-]+/.exec(res.headers?.['content-type'] ?? '')?.[0];
  if (!type) throw new Error('not a picture');
  return draw(dataUrl(res.body, type));
}

async function readTheme(api, conn, draw) {
  const theming = (await ocs(api, conn.origin, '/ocs/v2.php/cloud/capabilities'))?.capabilities?.theming;
  const color = hex(theming?.color);
  if (!color) return NEXTCLOUD;
  const textColor = hex(theming['color-text']) || '#ffffff';
  const logo = theming.logo ? await logoOf(api, conn, theming, textColor, draw).catch(() => null) : null;
  return {
    name: String(theming.name || NEXTCLOUD.name),
    color,
    textColor,
    // The same colour, unless it is too light for a button or a link.
    accent: hex(theming['color-element']) || color,
    // Without one the bar shows the name.
    ...(logo ? { logo } : {}),
  };
}

const themes = new Map();

/** Read once per server while the app is open. Never fails: a missing theme is no reason to lose a link. */
export async function themeOf(api, conn, draw = drawLogo) {
  if (!themes.has(conn.origin)) themes.set(conn.origin, readTheme(api, conn, draw));
  try {
    return await themes.get(conn.origin);
  } catch {
    themes.delete(conn.origin);
    return NEXTCLOUD;
  }
}

/** Test helper. */
export function forgetThemes() {
  themes.clear();
}
