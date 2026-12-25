// Saving mail to Nextcloud: one attachment, or the whole message as .eml.

import { uploadFile } from './chunked.js';
import { joinPath, sanitizeFileName, uniqueName } from './paths.js';

export const SAVE_FOLDER_KEY = 'saveFolder';

/** Where an upload goes: the folder (made if missing) and a free name in it. */
export async function planUpload(client, folder, name) {
  await client.mkdirp(folder);
  const taken = await client.names(folder);
  return joinPath(folder, uniqueName(sanitizeFileName(name), taken));
}

/**
 * Upload into `folder` under a free name, or to `path` when an upload goes
 * on. A name another file took meanwhile is passed over. `onPath` hears
 * where the file goes. Resolves to that path.
 */
export async function uploadInto(api, client, file, folder, name, { path, onPath, ...opts } = {}) {
  const plan = async () => {
    const planned = await planUpload(client, folder, name);
    onPath?.(planned);
    return planned;
  };
  const done = await uploadFile(api, client, file, path ?? await plan(), { ...opts, nextPath: plan });
  return done.path;
}

/** A file name for a message: its subject, or "message", plus .eml. */
export function emlName(subject) {
  const short = [...String(subject ?? '').replace(/\s+/g, ' ').trim()].slice(0, 120).join('');
  return sanitizeFileName(`${sanitizeFileName(short, 'message')}.eml`);
}

/** A message in a team or shared mailbox is read from that account. */
const account = (accountId) => (accountId ? [accountId] : []);

/** Save one attachment of a message. Resolves to the path in Nextcloud. */
export async function saveAttachment(api, client, { emailId, accountId, blobId, name }, folder, { onProgress, signal } = {}) {
  const data = await api.email.getAttachment(emailId, blobId, ...account(accountId));
  const blob = new Blob([data.data], { type: data.type || 'application/octet-stream' });
  return uploadInto(api, client, Object.assign(blob, { name: data.name }), folder, name || data.name || 'attachment', { onProgress, signal });
}

/** Save the message's source as an .eml file. Resolves to the path in Nextcloud. */
export async function saveMessage(api, client, { emailId, accountId, name }, folder, { onProgress, signal } = {}) {
  const raw = await api.email.getRaw(emailId, ...account(accountId));
  const blob = new Blob([raw], { type: 'message/rfc822' });
  return uploadInto(api, client, blob, folder, name || 'message.eml', { onProgress, signal });
}
