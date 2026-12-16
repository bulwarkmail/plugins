// The assistant's answers in Markdown, drawn by the kit's Markdown (no
// HTML, links open through the app's link checks in a new tab). Before the
// kit draws an answer, two things the kit doesn't do are written into the
// text (prepareMarkdown):
// - a link whose text is not its own address, or whose address could
//   mislead, gets the host it leads to next to it, isolated left to right
//   so text around it can't turn it around;
// - a table becomes a list, one row per line with each cell named by its
//   column.

import { Markdown as KitMarkdown } from '@plugin-host/ui';

/** Blocks of a Markdown text: { kind, ... }. */
export function parseBlocks(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  const flushParagraph = (buf) => {
    if (buf.length) blocks.push({ kind: 'p', lines: buf.splice(0) });
  };
  const para = [];
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^\s*```(\w*)\s*$/.exec(line);
    if (fence) {
      flushParagraph(para);
      const code = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i++]);
      i++;
      blocks.push({ kind: 'code', text: code.join('\n'), lang: fence[1] });
      continue;
    }
    if (!line.trim()) { flushParagraph(para); i++; continue; }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) { flushParagraph(para); blocks.push({ kind: 'h', level: heading[1].length, text: heading[2] }); i++; continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flushParagraph(para); blocks.push({ kind: 'hr' }); i++; continue; }
    const bullet = /^\s{0,3}[-*•]\s+(.*)$/;
    const numbered = /^\s{0,3}\d{1,3}[.)]\s+(.*)$/;
    if (bullet.test(line) || numbered.test(line)) {
      flushParagraph(para);
      const ordered = numbered.test(line);
      const re = ordered ? numbered : bullet;
      const items = [];
      while (i < lines.length && re.test(lines[i])) {
        let item = re.exec(lines[i])[1];
        i++;
        // Continuation lines indented under the item.
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !re.test(lines[i]) && !bullet.test(lines[i]) && !numbered.test(lines[i])) item += `\n${lines[i++].trim()}`;
        items.push(item);
      }
      blocks.push({ kind: ordered ? 'ol' : 'ul', items });
      continue;
    }
    if (/^\s{0,3}>\s?/.test(line)) {
      flushParagraph(para);
      const quote = [];
      while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^\s{0,3}>\s?/, ''));
      blocks.push({ kind: 'quote', lines: quote });
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      flushParagraph(para);
      const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const columns = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      blocks.push({ kind: 'table', columns, rows });
      continue;
    }
    para.push(line);
    i++;
  }
  flushParagraph(para);
  return blocks;
}

const INLINE_RE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(\*[^*\n]+\*)|(\b_[^_\n]+_\b)|(~~[^~\n]+~~)|(\[[^\]\n]+\]\((https?:\/\/[^)\s]+)\))|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

/** Characters that change the direction text is shown in; a link's text drops them. */
const DIRECTION_CONTROLS = /[؜‎‏‪-‮⁦-⁩]/g;
/** Something in brackets that looks like a host ("(bank.example)"). */
const BRACKETED_HOST = String.raw`[(\[（［]\s*[^\s()\[\]（）［］]+\.[^\s()\[\]（）［］]+\s*[)\]）］]`;
const ENDS_IN_HOST = new RegExp(`${BRACKETED_HOST}\\s*$`);
const STARTS_WITH_HOST = new RegExp(`^\\s*${BRACKETED_HOST}`);

/**
 * The host a link leads to, for showing next to its text. '' when the text
 * is the link's own address (scheme, case and a closing slash aside), which
 * already says where it goes, unless that address could mislead: a user
 * part before the host ("https://bank.example@other.example/"), a host in
 * punycode or other than ASCII letters (shown as the browser reads it), or
 * bracketed text that looks like a host at the end of the link's text or
 * right after the link (`after`).
 */
export function linkHost(label, href, after = '') {
  let url;
  try {
    url = new URL(href);
  } catch {
    return String(href);
  }
  const host = url.host || String(href);
  const bare = (value) => String(value ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (bare(label) !== bare(href)) return host;
  const misleading = url.username !== '' || url.password !== ''
    || url.hostname.split('.').some((part) => part.startsWith('xn--'))
    || ENDS_IN_HOST.test(label) || STARTS_WITH_HOST.test(after);
  return misleading ? host : '';
}


/** Left-to-right isolate around a host, so text before it can't turn it around. */
const LRI = String.fromCharCode(0x2066);
const PDI = String.fromCharCode(0x2069);
const hostNote = (host) => ` ${LRI}(${host})${PDI}`;

/** One line of inline Markdown with the hosts written next to links that need them. */
function inlineWithHosts(line) {
  let out = '';
  let last = 0;
  for (const m of line.matchAll(INLINE_RE)) {
    const [whole, , , , , , , link, href, bare] = m;
    if (!link && !bare) continue;
    const after = line.slice(m.index + whole.length);
    out += line.slice(last, m.index);
    if (link) {
      const label = whole.slice(1, whole.indexOf('](')).replace(DIRECTION_CONTROLS, '');
      const host = linkHost(label, href, after);
      out += `[${label}](${href})${host ? hostNote(host) : ''}`;
    } else {
      const host = linkHost(bare, bare, after);
      out += `${bare}${host ? hostNote(host) : ''}`;
    }
    last = m.index + whole.length;
  }
  return out + line.slice(last);
}

/** The text as the kit draws it: hosts next to links, tables as lists. Code stays as it is. */
export function prepareMarkdown(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { fenced = !fenced; out.push(line); continue; }
    if (fenced) { out.push(line); continue; }
    // A table: | a | b | over |---|---|, then its rows.
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const columns = cells(line);
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        const row = cells(lines[i++]);
        out.push(`- ${columns.map((c, j) => (row[j] ? (c ? `${c}: ${row[j]}` : row[j]) : '')).filter(Boolean).map(inlineWithHosts).join('; ')}`);
      }
      i -= 1;
      continue;
    }
    out.push(inlineWithHosts(line));
  }
  return out.join('\n');
}

/** An answer as formatted text, drawn by the kit. */
export function Markdown({ text, streaming = false }) {
  return <KitMarkdown text={prepareMarkdown(text)} streaming={streaming} />;
}

/** The text without Markdown marks, for the clipboard and the message. */
export function stripMarkdown(text) {
  return parseBlocks(text).map((b) => {
    const plain = (s) => String(s).replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1').replace(/(^|\W)\*([^*]+)\*/g, '$1$2').replace(/~~([^~]+)~~/g, '$1').replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 ($2)');
    switch (b.kind) {
      case 'h': return plain(b.text);
      case 'ul': return b.items.map((it) => `- ${plain(it)}`).join('\n');
      case 'ol': return b.items.map((it, i) => `${i + 1}. ${plain(it)}`).join('\n');
      case 'quote': return b.lines.map((l) => `> ${plain(l)}`).join('\n');
      case 'code': return b.text;
      case 'hr': return '';
      case 'table': return [b.columns.join(' | '), ...b.rows.map((r) => r.join(' | '))].join('\n');
      default: return b.lines.map(plain).join('\n');
    }
  }).filter((s) => s !== '').join('\n\n');
}
