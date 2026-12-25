// The reader: a summary of a whole conversation above it (thread-summary),
// and the parts the panel uses for an answer about a message (to-dos and
// dates, reply ideas). Nothing is sent until a button is clicked. The
// privacy notice before the first request is the host's confirm. The quick
// actions on a phone are a reader notice of the background
// (lib/background.js); their answers open in the panel.

import { useEffect, useRef, useState } from 'react';
import { BarButton, InfoBar, Markdown, Row, Spinner, Stack, Text } from '@plugin-host/ui';
import { ErrorMessage, copyWithToast, useApi, useTask } from './common.jsx';
import { formatActionItems, parseActionItems, parseReplies } from '../lib/parse.js';
import { ownText } from '../lib/draft.js';
import { userZone, whenIn } from '../lib/clock.js';
import { TodoList } from './TaskWidgets.jsx';

/** The fields of a message the prompts use; its date in the user's time zone. */
export function emailForPrompt(email, zone) {
  return {
    from: email.from?.[0] ?? null,
    date: email.receivedAt ? whenIn(zone ?? userZone(null), email.receivedAt) : '',
    subject: email.subject ?? '',
    text: email.text ?? '',
  };
}

export const READER_TASKS = ['summary', 'actions', 'replies'];

/** `todo`: how the to-dos reach the user's task list (TaskWidgets.jsx), where they can. */
export function ActionItems({ api, answer, todo }) {
  const t = api.i18n.t;
  const items = parseActionItems(answer);
  if (!items.tasks.length && !items.dates.length) {
    return <Text tone="muted">{t('reader.nothing_to_do')}</Text>;
  }
  const locale = api.i18n.getLocale?.() ?? 'en';
  const copy = () => copyWithToast(api, formatActionItems(items, { tasksTitle: t('reader.todos'), datesTitle: t('reader.dates') }));
  return (
    <Stack gap={3}>
      {items.tasks.length > 0 && todo?.on && (
        <TodoList api={api} name="todos" title={t('reader.todos')} items={items.tasks.map((item) => ({ ...item, mail: todo.openMail ?? undefined }))} todo={{ ...todo, zone: userZone(api) }} />
      )}
      {items.tasks.length > 0 && !todo?.on && (
        <Stack gap={1}>
          <Text weight="medium">{t('reader.todos')}</Text>
          <Markdown text={items.tasks.map((item) => `- ${item.text}${item.due ? `, ${formatDate(locale, item.due)}` : ''}`).join('\n')} />
        </Stack>
      )}
      {items.dates.length > 0 && (
        <Stack gap={1}>
          <Text weight="medium">{t('reader.dates')}</Text>
          <Markdown text={items.dates.map((item) => `- ${item.date ? `${formatDate(locale, item.date, item.time)}: ` : ''}${item.text}`).join('\n')} />
        </Stack>
      )}
      <Stack gap={1}>
        <Row><BarButton icon="copy" onClick={() => void copy()}>{t('reader.copy_list')}</BarButton></Row>
        {!todo?.on && <Text tone="muted" size="xs">{t('reader.tasks_hint')}</Text>}
      </Stack>
    </Stack>
  );
}

export function formatDate(locale, date, time) {
  try {
    const value = new Date(`${date}T${time ?? '12:00'}:00`);
    return new Intl.DateTimeFormat(locale, time
      ? { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
      : { weekday: 'short', day: 'numeric', month: 'short' }).format(value);
  } catch {
    return [date, time].filter(Boolean).join(' ');
  }
}

/** Reply ideas: each opens a reply that already says it. */
/** `onReply(text)`: how a reply opens (the panel replies to the message the answer was about). */
export function Replies({ api, answer, email, onReply }) {
  const t = api.i18n.t;
  const replies = parseReplies(answer);
  const [opening, setOpening] = useState(-1);
  if (!replies.length) return <Text tone="muted">{t('reader.no_replies')}</Text>;
  const reply = async (text, i) => {
    setOpening(i);
    try {
      if (onReply) await onReply(text);
      else await api.compose.reply(email.id, { text });
    } catch (err) {
      api.log?.warn?.('reply failed', err?.message ?? err);
      api.toast.error(t('reader.reply_failed'));
    } finally {
      setOpening(-1);
    }
  };
  return (
    <Stack gap={2}>
      {replies.map((text, i) => (
        <Row key={i} align="start" wrap={false} gap={3}>
          <BarButton icon="arrow-back-up" busy={opening === i} onClick={() => void reply(text, i)}>{t('reader.reply')}</BarButton>
          <Text preLine>{text.trim()}</Text>
        </Row>
      ))}
    </Stack>
  );
}

/** Most recent messages first are cut when a conversation is very long. */
const MAX_THREAD_MESSAGES = 20;

export function ThreadSummary(props) {
  const { emailIds } = props;
  const api = useApi(props);
  const t = api.i18n.t;
  const task = useTask(api);
  const [loading, setLoading] = useState(false);
  const key = (emailIds ?? []).join(',');
  const shown = useRef(key);
  shown.current = key;
  useEffect(() => { task.reset(); setLoading(false); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [key]);
  if (!Array.isArray(emailIds) || emailIds.length < 2) return null;

  const run = async () => {
    setLoading(true);
    try {
      const ids = emailIds.slice(-MAX_THREAD_MESSAGES);
      const emails = (await Promise.all(ids.map((id) => api.email.get(id).catch(() => null)))).filter(Boolean);
      // Another conversation was opened while this one was read.
      if (shown.current !== key) return;
      const zone = userZone(api);
      const input = emails.map((e) => ({ ...emailForPrompt(e, zone), text: ownText(e.text ?? '') || e.preview || '' }));
      await task.run('thread', { emails: input });
    } finally {
      if (shown.current === key) setLoading(false);
    }
  };
  const running = task.status === 'running' || loading;

  if (task.status === 'idle') {
    return (
      <InfoBar compact icon="sparkles" tone="primary">
        <BarButton icon="messages" busy={running} onClick={() => void run()}>{t('thread.summarize', { count: emailIds.length })}</BarButton>
      </InfoBar>
    );
  }
  return (
    <InfoBar icon="sparkles" tone="primary" title={t('thread.title', { count: emailIds.length })}>
      <Stack gap={3}>
        {running && !task.text && <Spinner label={t('common.thinking')} />}
        {task.text && <Markdown text={task.text} streaming={task.status === 'running'} />}
        {task.status === 'done' && task.cut && <Text tone="muted">{t('panel.cut')}</Text>}
        {task.status === 'stopped' && <Text tone="muted">{t('common.stopped')}</Text>}
        {task.status === 'error' && <ErrorMessage api={api} error={task.error} onRetry={() => void run()} bar />}
        <Row>
          {task.status === 'running' && <BarButton icon="player-stop" onClick={task.cancel}>{t('common.stop')}</BarButton>}
          {task.status === 'done' && <BarButton icon="copy" onClick={() => void copyWithToast(api, task.text.trim())}>{t('common.copy')}</BarButton>}
          {task.status !== 'running' && <BarButton icon="x" onClick={task.reset}>{t('common.close')}</BarButton>}
        </Row>
      </Stack>
    </InfoBar>
  );
}
