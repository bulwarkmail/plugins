// Match explicit links first so the card keeps the scheme. A bare host
// may also have a port, path, query or fragment. Leave email addresses
// to the separate recipient check.
const explicit = /(?:(?:[a-z][a-z0-9+.-]{0,31}:)?\/\/|mailto:|tel:|sms:|www\.)[^\s<>"'`]+/;
const host = /(?<![\p{L}\p{M}\p{N}.@-])(?:(?:[\p{L}\p{M}\p{N}-]+\.)+(?:xn--[a-z0-9-]+|[\p{L}\p{M}]{2,})|(?:\d{1,3}\.){3}\d{1,3})(?![\p{L}\p{M}\p{N}@-])(?::\d+)?(?:[/?#][^\s<>"'`]*)?/u;
const LINK_IN_TEXT = new RegExp(`${explicit.source}|${host.source}`, 'giu');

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
    links.push(link);
  }
  return links;
}

/** Links to show for confirmation, keeping the spelling from the action. */
export function untypedLinks(ctx, ...values) {
  const typed = new Set(linksIn(ctx?.userTyped));
  return [...new Set(values.flatMap(linksIn).filter((link) => !typed.has(link)))];
}

export const hasUntypedLink = (ctx, ...values) => untypedLinks(ctx, ...values).length > 0;
