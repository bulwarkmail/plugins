// schema.org ParcelDelivery in a message's HTML: JSON-LD
// (<script type="application/ld+json">) and microdata (itemtype=".../ParcelDelivery").
// Shops that send these mark up the tracking number and carrier
// themselves, so no guessing is needed.

// This runs on every message, so the HTML is read front to back once, and
// only as much of it as a shipping mail needs.
const MAX_HTML = 200_000;
const MAX_BLOCKS = 50;

const decodeEntities = (s) => s
  .replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'")
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&nbsp;/g, ' ')
  .replace(/&#(\d+);/g, (ref, n) => (Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : ref))
  .replace(/&amp;/g, '&');

const isType = (node, type) => {
  const t = node?.['@type'];
  const match = (v) => typeof v === 'string' && v.replace(/^https?:\/\/schema\.org\//, '') === type;
  return Array.isArray(t) ? t.some(match) : match(t);
};

const nameOf = (v) => {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') return typeof v.name === 'string' ? v.name : (typeof v.legalName === 'string' ? v.legalName : '');
  return '';
};

const cleanNumber = (v) => (typeof v === 'string' || typeof v === 'number')
  ? String(v).replace(/\s+/g, '').toUpperCase()
  : '';

const httpUrl = (v) => (typeof v === 'string' && /^https?:\/\//i.test(v.trim()) ? v.trim() : '');

function collectJsonLd(node, out, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 12) return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLd(item, out, depth + 1);
    return;
  }
  if (isType(node, 'ParcelDelivery') || (node.trackingNumber && (node.carrier || node.provider || node.trackingUrl))) {
    const number = cleanNumber(node.trackingNumber);
    if (number) {
      out.push({
        number,
        carrierName: nameOf(node.carrier) || nameOf(node.provider),
        trackingUrl: httpUrl(node.trackingUrl),
      });
    }
  }
  for (const value of Object.values(node)) {
    if (value && typeof value === 'object') collectJsonLd(value, out, depth + 1);
  }
}

function fromJsonLd(html, out) {
  const open = /<script\b/gi;
  const close = /<\/script>/gi;
  let blocks = 0;
  let m;
  while (blocks < MAX_BLOCKS && (m = open.exec(html))) {
    const tagEnd = html.indexOf('>', m.index);
    if (tagEnd < 0) break;
    open.lastIndex = tagEnd + 1;
    if (!/type\s*=\s*["']?application\/ld\+json/i.test(html.slice(m.index, tagEnd))) continue;
    close.lastIndex = tagEnd + 1;
    const end = close.exec(html);
    if (!end) break;
    open.lastIndex = close.lastIndex;
    blocks++;
    const json = html.slice(tagEnd + 1, end.index).trim();
    let data;
    try {
      data = JSON.parse(json.replace(/^<!--|-->$/g, ''));
    } catch {
      try { data = JSON.parse(decodeEntities(json)); } catch { continue; }
    }
    collectJsonLd(data, out);
  }
}

/**
 * The elements of `fragment` that carry an itemprop, in order, as
 * { prop, value, content }: `value` is the content/href attribute or the
 * text, `content` the content attribute alone.
 */
function itemprops(fragment) {
  const found = [];
  const open = /<[a-z0-9]/gi;
  let m;
  while ((m = open.exec(fragment))) {
    const tagEnd = fragment.indexOf('>', m.index);
    if (tagEnd < 0) break;
    open.lastIndex = tagEnd + 1;
    const attrs = fragment.slice(m.index + 1, tagEnd);
    const prop = /\bitemprop\s*=\s*["']?([a-z]+)/i.exec(attrs)?.[1].toLowerCase();
    if (!prop) continue;
    const attr = /\b(?:content|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const next = fragment.indexOf('<', tagEnd + 1);
    const raw = attr ? (attr[1] ?? attr[2]) : fragment.slice(tagEnd + 1, next < 0 ? undefined : next);
    found.push({
      prop,
      value: decodeEntities(raw).trim(),
      content: content ? decodeEntities(content[1] ?? content[2]) : '',
    });
  }
  return found;
}

function fromMicrodata(html, out) {
  const re = /itemtype\s*=\s*["']?https?:\/\/schema\.org\/ParcelDelivery/gi;
  const starts = [];
  let m;
  while (starts.length <= MAX_BLOCKS && (m = re.exec(html))) starts.push(m.index);
  for (const [i, start] of starts.slice(0, MAX_BLOCKS).entries()) {
    // The ParcelDelivery's own properties follow its itemtype attribute,
    // up to the next ParcelDelivery (or a sane length).
    const props = itemprops(html.slice(start, starts[i + 1] ?? start + 20_000));
    const numbers = props.filter((p) => p.prop === 'trackingnumber').map((p) => cleanNumber(p.value)).filter(Boolean);
    if (!numbers.length) continue;
    const isCarrier = (p) => p.prop === 'carrier' || p.prop === 'provider';
    const carrierAt = props.findIndex(isCarrier);
    const carrierName = carrierAt < 0 ? ''
      : (props.find((p) => isCarrier(p) && p.content)?.content
        ?? props.slice(carrierAt).find((p) => p.prop === 'name')?.value ?? '');
    const trackingUrl = httpUrl(props.find((p) => p.prop === 'trackingurl')?.value);
    for (const number of numbers) out.push({ number, carrierName, trackingUrl });
  }
}

/**
 * Tracking numbers a message's HTML declares with schema.org, as
 * [{ number, carrierName, trackingUrl }], without duplicates.
 */
export function structuredParcels(html) {
  if (typeof html !== 'string' || !html) return [];
  const doc = html.length > MAX_HTML ? html.slice(0, MAX_HTML) : html;
  const out = [];
  if (/application\/ld\+json/i.test(doc)) fromJsonLd(doc, out);
  if (/schema\.org\/ParcelDelivery/i.test(doc)) fromMicrodata(doc, out);
  const seen = new Set();
  return out.filter((p) => p.number.length >= 6 && p.number.length <= 40 && /^[0-9A-Z-]+$/.test(p.number)
    && !seen.has(p.number) && seen.add(p.number));
}

/**
 * The HTML part of a message from the plugin view's `source` (the "View
 * source" text: headers, metadata, then the bodies). Empty when the message
 * has no HTML body.
 */
export function htmlFromSource(source) {
  if (typeof source !== 'string') return '';
  const marker = '--- HTML Version ---';
  const at = source.indexOf(marker);
  return at < 0 ? '' : source.slice(at + marker.length);
}
