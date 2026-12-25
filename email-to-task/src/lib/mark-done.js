// What happens to the message once its task exists.

/** The keyword added to a message that has a task. Other mail apps can filter on it. */
export const TASK_KEYWORD = '$task';

/** The choices the dialog offers, in order. */
export const AFTER_CHOICES = ['keyword', 'read', 'both', 'none'];

/**
 * Mark messages (`{ emailId, accountId }`): 'keyword', 'read', 'both' or
 * 'none', each in its own account (a team or shared mailbox). One change per message, through the list as
 * the app's own actions go, so the row shows the Task badge at once.
 * Resolves to the ids that failed.
 */
export async function markMessages(api, messages, after) {
  const failed = [];
  if (!after || after === 'none') return failed;
  const changes = {
    ...(after === 'keyword' || after === 'both' ? { [TASK_KEYWORD]: true } : {}),
    ...(after === 'read' || after === 'both' ? { $seen: true } : {}),
  };
  for (const { emailId: id, accountId } of messages) {
    try {
      if ((await api.email.updateKeywords(id, changes, accountId)) === false) failed.push(id);
    } catch {
      failed.push(id);
    }
  }
  return failed;
}
