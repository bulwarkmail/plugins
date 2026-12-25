// The user's own text in a draft: without the quoted message of a reply,
// the forwarded message and the signature. Only that part is offered to
// the assistant, so it doesn't send the quoted mail along.

const REPLY_HEADER_RE = /:\s*$/;
const FORWARD_RE = /^-{3,}.*-{3,}\s*$|^-{5,}\s*$/;
const SIGNATURE_RE = /^-- ?$/;

export function ownText(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (SIGNATURE_RE.test(line) || FORWARD_RE.test(line.trim())) { end = i; break; }
    if (/^\s*>/.test(line)) {
      // "On Tue, Alice wrote:" right above the quote belongs to it.
      let cut = i;
      while (cut > 0 && lines[cut - 1].trim() === '') cut--;
      if (cut > 0 && REPLY_HEADER_RE.test(lines[cut - 1])) cut--;
      end = cut;
      break;
    }
  }
  return lines.slice(0, end).join('\n').trim();
}

/** The answer with the spaces around the original kept, so a replaced word still has its neighbours' spacing. */
export function keepEdges(original, answer) {
  const lead = /^\s*/.exec(original)[0];
  const trail = /\s*$/.exec(original)[0];
  const core = String(answer ?? '').trim();
  return core ? lead + core + trail : '';
}

/** Whether two texts are the same but for white space, which the webmail's reads of the same text may place differently. */
export function sameText(a, b) {
  const bare = (text) => String(text ?? '').replace(/\s+/g, '');
  return bare(a) === bare(b);
}

/** The subject of the open draft as it is now; '' when it can't be read. */
export async function subjectOf(api, composerId) {
  try {
    const subject = (await api.composer.getSnapshot(composerId))?.subject;
    return typeof subject === 'string' ? subject : '';
  } catch {
    return '';
  }
}
