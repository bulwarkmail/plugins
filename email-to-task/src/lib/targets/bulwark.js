// The webmail's own tasks (api.tasks): tasks in the user's calendars on the
// mail server, over JMAP. Not every server has them, so this target is only
// offered after a probe succeeded.

import { TaskError, toTaskError } from '../errors.js';
import { priorityFor } from '../priority.js';

/** The id of the link to the message a task was made from, in the task's `links`. */
export const MAIL_LINK_ID = 'mail';

/** A task's `links` with the message it came from: { mail: { href, rel, title } }, or null without a link. */
export function mailLink(task) {
  if (!task?.link || !/^https?:\/\//.test(task.link)) return null;
  const title = String(task.subject || task.title || '').slice(0, 500);
  return { [MAIL_LINK_ID]: { href: task.link, rel: 'describedby', ...(title ? { title } : {}) } };
}

export const bulwark = {
  id: 'bulwark',
  credentialId: null,
  name: 'Bulwark',

  /**
   * Whether the server keeps tasks. api.tasks.list throws when the server or
   * the account has no calendars; a server without a calendar to put a
   * task in fails on create, which `create` reports as no_task_list.
   */
  async available(api) {
    try {
      const list = await api.tasks.list({ includeCompleted: false });
      return Array.isArray(list);
    } catch {
      return false;
    }
  },

  async containers() {
    return [];
  },

  async create(ctx, task) {
    const input = {
      title: task.title.slice(0, 500),
      description: task.description.slice(0, 10000),
      ...(task.due ? { due: task.due } : {}),
      priority: priorityFor('bulwark', task.priority),
    };
    // The message the task came from, as a link of the task itself (the AI
    // assistant writes the same one): Bulwark's task editor shows it, and
    // other plugins can tell which message has a task.
    const links = mailLink(task);
    let created;
    try {
      try {
        created = await ctx.api.tasks.create(links ? { ...input, links } : input);
      } catch (err) {
        // A Bulwark before 1.20 takes no links: the description still carries the link.
        if (!links || !/unknown property "links"/.test(String(err?.message ?? err))) throw err;
        created = await ctx.api.tasks.create(input);
      }
    } catch (err) {
      throw toTaskError(err);
    }
    // null: another plugin stopped it.
    if (!created) throw new TaskError('stopped');
    return { taskId: created.id, url: null };
  },

  async exists(ctx, ref) {
    try {
      return !!(await ctx.api.tasks.get(ref.taskId));
    } catch {
      return null;
    }
  },
};
