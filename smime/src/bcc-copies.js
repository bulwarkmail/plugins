/**
 * An encrypted message with Bcc recipients goes out as separate copies. Everyone who gets a
 * message can read the issuer and serial number of every certificate it is encrypted to, so
 * the To and Cc recipients share one copy, and each Bcc recipient gets one of their own.
 */

/**
 * Who shares the first copy, the one that is kept in Sent, and who gets one of their own.
 * Everybody once, in the order To, Cc, Bcc. The sender's `own` addresses go with the first
 * copy also from Bcc: the sender's certificate is in every copy. With Bcc recipients only,
 * the first of them gets the copy that is kept.
 */
export function planCopies({ to, cc, bcc }, own) {
  const seen = new Set();
  const once = (list) => list.filter((email) => !seen.has(email) && !!seen.add(email));
  const shared = once([...to, ...cc]);
  const blind = once(bcc);
  const main = [...shared, ...blind.filter((email) => own.has(email))];
  const separate = blind.filter((email) => !own.has(email));
  if (main.length === 0 && separate.length > 0) main.push(separate.shift());
  return { main, separate };
}

/**
 * How far a send is. `main` is 'open', 'sent', or 'unknown' when its answer was lost; `sent`
 * and `unknown` hold the Bcc recipients in the same way, and `ids` the Message-ID of each
 * one's copy.
 */
export function newProgress(messageId) {
  return { messageId, main: 'open', sent: new Set(), unknown: new Set(), ids: new Map() };
}

export const nothingSent = (progress) => progress.main === 'open' && progress.sent.size === 0 && progress.unknown.size === 0;

/** The Bcc recipients whose copy certainly hasn't gone. */
export const stillOpen = (progress, separate) => separate.filter((email) => !progress.sent.has(email) && !progress.unknown.has(email));

/**
 * Send what `progress` says hasn't gone. Returns the copies the server refused as
 * [email, error]. Throws when the first copy doesn't go, as then nobody gets one, and when
 * an answer was lost (`isUnconfirmed`): the webmail lets nothing more out in that send. A
 * copy that may have gone is never sent again. The first copy is, as the webmail looks it up
 * in Sent before; the Bcc copies go ahead of it then, because it stops the send when the
 * message did arrive.
 */
export async function sendCopies(progress, separate, { sendMain, sendCopy, isUnconfirmed }) {
  const first = async () => {
    if (progress.main === 'sent') return;
    try {
      await sendMain();
      progress.main = 'sent';
    } catch (err) {
      progress.main = isUnconfirmed(err) ? 'unknown' : 'open';
      throw err;
    }
  };
  const others = async () => {
    const refused = [];
    for (const email of stillOpen(progress, separate)) {
      try {
        await sendCopy(email);
        progress.sent.add(email);
      } catch (err) {
        if (isUnconfirmed(err)) {
          progress.unknown.add(email);
          throw err;
        }
        refused.push([email, err]);
      }
    }
    return refused;
  };
  if (progress.main !== 'unknown') {
    await first();
    return others();
  }
  const refused = await others();
  await first();
  return refused;
}
