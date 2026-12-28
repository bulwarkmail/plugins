import { topLevelDomains } from './top-level-domains.js';

// Only bare hosts need a domain check. Explicit links and addresses
// keep their spelling, including the scheme and any port or path.
const explicit = /(?:(?:[a-z][a-z0-9+.-]{0,31}:)?\/\/|mailto:|tel:|sms:|www\.)[^\s<>"'`]+/;
const address = /(?<![\p{L}\p{N}])[\p{L}\p{M}\p{N}._%+-]{1,64}@[\p{L}\p{M}\p{N}.-]+\.[\p{L}\p{M}\p{N}-]+/u;
const host = /(?<![\p{L}\p{M}\p{N}.@-])((?:[\p{L}\p{M}\p{N}-]+\.)+(?:xn--[a-z0-9-]+|[\p{L}\p{M}]{2,})|(?:\d{1,3}\.){3}\d{1,3})(?![\p{L}\p{M}\p{N}@-])(?::\d+)?(?:[/?#][^\s<>"'`]*)?/u;
const LINK_IN_TEXT = new RegExp(`${explicit.source}|${address.source}|${host.source}`, 'giu');
const ambiguous = new Set(['md', 'sh', 'py', 'rs', 'pl', 'ps', 'java', 'zip', 'mov', 'so', 'is']);

function isBareLink(name, suffix) {
  const portOrPath = suffix.startsWith(':') || suffix.startsWith('/');
  if (/^[\d.]+$/.test(name)) return portOrPath;

  let tld = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  if (/[^a-z0-9-]/.test(tld)) {
    // Compare international names with the ASCII spelling in the root zone.
    try { tld = new URL('https://x.' + tld).hostname.slice(2); } catch { return false; }
  }
  if (!topLevelDomains.has(tld)) return false;
  if (portOrPath || suffix.startsWith('?')) return true;
  // Common extensions and short abbreviations such as Co.KG and M.Sc.
  return !ambiguous.has(tld) && !/^[a-z]{1,2}\.(kg|sc)$/i.test(name);
}

function linksIn(value) {
  const text = String(value ?? '');
  const links = [];
  for (const match of text.matchAll(LINK_IN_TEXT)) {
    let end = match[0].length;
    while (end && '.,;:!?)]'.includes(match[0][end - 1])) end--;
    let link = match[0].slice(0, end);
    // Markdown emphasis belongs to the surrounding text.
    for (const mark of ['__', '**', '~~', '_', '*']) {
      if (link.endsWith(mark) && text.endsWith(mark, match.index)) {
        link = link.slice(0, -mark.length);
        break;
      }
    }
    const name = match[1];
    if (!name || isBareLink(name, link.slice(name.length))) links.push(link);
  }
  return links;
}

/** Links to show for confirmation, keeping the spelling from the action. */
export function untypedLinks(ctx, ...values) {
  const typed = new Set(linksIn(ctx?.userTyped));
  return [...new Set(values.flatMap(linksIn).filter((link) => !typed.has(link)))];
}

export const hasUntypedLink = (ctx, ...values) => untypedLinks(ctx, ...values).length > 0;
