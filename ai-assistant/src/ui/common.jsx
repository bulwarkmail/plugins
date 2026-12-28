// Shared pieces of the assistant's UI, drawn with the app's UI kit.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { BarButton, Button, Icon, LinkButton, Markdown, Row, Stack, Text } from '@plugin-host/ui';
import { privacyLines, privacySummary, runTask } from '../lib/assistant.js';
import { AiError, messageFor } from '../lib/errors.js';
import { withStrings } from '../lib/i18n.js';
import { ACCOUNT_KEY } from '../lib/accounts.js';

export const host = () => require('@plugin-host');

/** The api a slot component works with: its `api` prop (tests), else the sandbox's; with the assistant's texts. */
export const useApi = (props) => withStrings(props?.api ?? host());

/**
 * A number that goes up when another account becomes the active one while
 * the frame stays open. As a component's `key` it starts it anew, with that
 * account's storage. Another tab on this account writes the same storage
 * key, so a note that names the account shown here is no switch.
 */
export function useAccountKey(api) {
  const [count, setCount] = useState(0);
  const shown = useRef(null);
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => api.user.getAccounts()).then((list) => {
      if (live && Array.isArray(list)) shown.current ??= list.find((a) => a?.isActive)?.id ?? null;
    }, () => {});
    const off = api.storage.onChange?.(ACCOUNT_KEY, ({ value }) => {
      if (!value?.accountId || value.accountId === shown.current) return;
      shown.current = value.accountId;
      setCount((n) => n + 1);
    });
    return () => { live = false; off?.(); };
  }, [api]);
  return count;
}

/**
 * Put text on the clipboard through the host, which shows the app's
 * "Copied" note (or why it couldn't). Only right after a click.
 */
export async function copyWithToast(api, text) {
  try {
    return (await api.ui.copyText(text)) !== false;
  } catch {
    api.toast.error(api.i18n.t('common.copy_failed'));
    return false;
  }
}

/**
 * Run tasks one at a time, with streaming text, Stop and errors.
 * status: idle | running | done | stopped | error; `cut` with done: the
 * answer ended at the length limit.
 *
 * `inlineConsent`: ask for the privacy notice in the plugin's own UI
 * (`consent` is set while it waits). Needed inside a plugin dialog, where
 * the host's confirm can't open; elsewhere the host's confirm asks.
 */
export function useTask(api, { inlineConsent = false } = {}) {
  const [state, setState] = useState({ status: 'idle', text: '', error: null, task: null });
  const [consent, setConsent] = useState(null);
  const current = useRef(null);

  const askConsent = useCallback((endpoint) => new Promise((resolve) => {
    setConsent({
      endpoint,
      answer: (ok) => { setConsent(null); resolve(ok); },
    });
  }), []);

  const run = useCallback(async (task, input) => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setState({ status: 'running', text: '', error: null, task });
    let cut = false;
    try {
      const text = await runTask(api, task, input, {
        signal: controller.signal,
        ...(inlineConsent ? { askConsent } : {}),
        onTruncated: () => { cut = true; },
        onText: (full) => { if (current.current === controller) setState((s) => ({ ...s, text: full })); },
      });
      if (current.current === controller) setState({ status: 'done', text, error: null, task, cut });
      return text;
    } catch (err) {
      if (current.current !== controller) return null;
      if (!(err instanceof AiError) || err.detail) api.log?.warn?.(`${task} failed`, err?.message ?? err);
      const error = err instanceof AiError ? err : new AiError('unreachable', { detail: err?.message });
      if (error.code === 'cancelled') setState((s) => ({ status: 'stopped', text: error.partial || s.text, error: null, task }));
      else if (error.code === 'declined') setState({ status: 'idle', text: '', error: null, task: null });
      else setState({ status: 'error', text: error.partial || '', error, task });
      return null;
    }
  }, [api, inlineConsent, askConsent]);

  const cancel = useCallback(() => current.current?.abort(), []);
  const reset = useCallback(() => {
    current.current?.abort();
    current.current = null;
    setState({ status: 'idle', text: '', error: null, task: null });
  }, []);

  useEffect(() => () => current.current?.abort(), []);
  const stopConsent = () => consent?.answer(false);
  return { ...state, consent, run, cancel: () => { stopConsent(); cancel(); }, reset: () => { stopConsent(); reset(); } };
}

/**
 * The privacy notice before the first request to a service, in the panel
 * and in a dialog body. Folded, it says where the request goes and in one
 * sentence what goes along; "Read more" unfolds every sentence of the
 * notice, one list item per thing that can be sent.
 */
export function ConsentNotice({ api, consent }) {
  const [open, setOpen] = useState(false);
  const textId = useId();
  if (!consent) return null;
  const t = api.i18n.t;
  const lines = open ? privacyLines(t, consent.endpoint, consent.scope) : [];
  return (
    <div role="status" data-consent="">
      <Stack gap={1}>
        <Row gap={1} wrap={false}>
          <Icon name="shield" size="sm" />
          <Text weight="medium">{t('privacy.title')}</Text>
        </Row>
        <div id={textId} data-privacy-notice={open ? 'full' : 'short'}>
          {open ? (
            <Stack gap={1}>
              <Text>{lines[0]}</Text>
              <Markdown text={lines.slice(1, -1).map((line) => `- ${line}`).join('\n')} />
              <Text>{lines[lines.length - 1]}</Text>
            </Stack>
          ) : (
            <Text>{privacySummary(t, consent.endpoint, consent.scope).join(' ')}</Text>
          )}
        </div>
        <Row>
          <LinkButton icon={open ? 'chevron-up' : 'chevron-down'} aria-expanded={open} aria-controls={textId} onClick={() => setOpen((was) => !was)}>
            {t(open ? 'privacy.less' : 'privacy.more')}
          </LinkButton>
        </Row>
      </Stack>
    </div>
  );
}

/** Counts down a rate limit's wait. */
function useWait(error) {
  const [wait, setWait] = useState(error?.retryAfter ?? 0);
  useEffect(() => { setWait(error?.retryAfter ?? 0); }, [error]);
  useEffect(() => {
    if (wait <= 0) return undefined;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);
  return wait;
}

/**
 * The error in plain words, with a retry button that waits out a rate
 * limit. `bar`: for a reader info bar (text and a BarButton) instead of
 * the dialog's Alert.
 *
 * `keyHelp` (the chat panel, for an error another key fixes; see
 * lib/key-help.js): { whose, named, ask, setUp, onChange }. The card then
 * says whose key it was, and has a "Change key" button next to the retry
 * (onChange), or the line to ask the administrator where the user can
 * change nothing themselves.
 */
export function ErrorMessage({ api, error, onRetry, bar = false, keyHelp = null }) {
  const wait = useWait(error);
  if (!error) return null;
  const t = api.i18n.t;
  const shown = error.code === 'rate_limit' && error.retryAfter
    ? (wait > 0 ? t('error.rate_limit_wait', { seconds: wait }) : t('error.rate_limit_now'))
    : messageFor(t, error);
  if (bar) {
    return (
      <Stack gap={2}>
        <Text tone="danger">{shown}</Text>
        {onRetry && (
          <Row>
            <BarButton icon="refresh" onClick={onRetry} disabled={wait > 0}>{t('common.retry')}</BarButton>
          </Row>
        )}
      </Stack>
    );
  }
  const retry = onRetry ? <Button variant="secondary" size="sm" icon="refresh" onClick={onRetry} disabled={wait > 0}>{t('common.retry')}</Button> : null;
  if (!keyHelp) {
    return (
      <div role="alert" data-error="">
        <Stack gap={2}>
          <Text tone="danger">{shown}</Text>
          {retry && <Row>{retry}</Row>}
        </Stack>
      </div>
    );
  }
  const lines = [
    shown,
    keyHelp.named ? t(`key.whose.${keyHelp.whose === 'own' ? 'own' : 'admin'}`) : '',
    // "Not set up" says to ask the administrator already.
    keyHelp.ask && !keyHelp.onChange && !keyHelp.setUp ? t('key.ask_admin') : '',
  ].filter(Boolean);
  return (
    <div data-key-error={keyHelp.whose} role="alert">
      {/* The buttons under the text: two of them beside it leave no room for it in the panel. */}
      <Stack gap={2}>
        <Text tone="danger">{lines.join(' ')}</Text>
        {(keyHelp.onChange || retry) && (
          <Row gap={1}>
            {keyHelp.onChange && <Button variant="secondary" size="sm" icon="key" data-change-key onClick={keyHelp.onChange}>{t(keyHelp.setUp ? 'key.set_up' : 'key.change')}</Button>}
            {retry}
          </Row>
        )}
      </Stack>
    </div>
  );
}

