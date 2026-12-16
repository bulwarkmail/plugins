// Text helpers of the translator: language codes and names, and cutting a
// long message into pieces the translation service takes.

/** The most the host's api.translate.text takes in one call. */
export const MAX_CHUNK = 5000;
/** The most of one message that is translated (four calls). */
export const MAX_TOTAL = 20000;

/** "pt-BR" -> "pt"; Norwegian Bokmål and Nynorsk count as "no", as the detector names them. */
export function baseLanguage(code) {
  const base = String(code || '').trim().toLowerCase().split(/[-_]/)[0];
  return base === 'nb' || base === 'nn' ? 'no' : base;
}

/** Whether two language codes name the same language. */
export function sameLanguage(a, b) {
  return !!a && !!b && baseLanguage(a) === baseLanguage(b);
}

/** The name of a language in the user's language ("Swedish", "schwedisch"), or the code. */
export function languageName(code, locale) {
  if (!code) return '';
  try {
    const name = new Intl.DisplayNames([locale || 'en'], { type: 'language' }).of(code);
    if (name && name !== code) return name;
  } catch {
    // An unknown code or an old engine: the code is better than nothing.
  }
  return String(code);
}

/**
 * Cut `text` into pieces of at most `size` characters, at paragraph breaks
 * where it can, else at line breaks, else at spaces. Stops at `total`
 * characters; `truncated` says whether text was left out.
 */
export function chunkText(text, size = MAX_CHUNK, total = MAX_TOTAL) {
  const clean = String(text || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const kept = clean.length > total ? clean.slice(0, total) : clean;
  const chunks = [];
  let rest = kept;
  while (rest.length > size) {
    const window = rest.slice(0, size);
    let cut = window.lastIndexOf('\n\n');
    if (cut < size / 2) cut = window.lastIndexOf('\n');
    if (cut < size / 2) cut = window.lastIndexOf(' ');
    if (cut < size / 2) cut = size;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return { chunks: chunks.filter(Boolean), truncated: clean.length > total };
}

/** Joins translated pieces back with the paragraph break they were cut at. */
export function joinChunks(parts) {
  return parts.map((p) => String(p || '').trim()).filter(Boolean).join('\n\n');
}
