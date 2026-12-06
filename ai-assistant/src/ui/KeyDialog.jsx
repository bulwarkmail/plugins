// "Change key": what the error card's button opens when the AI service
// refused the key (or none is set up). Up to two choices: a key of the
// user's own ("Only for me", when the administrator allows it) and the
// plugin's page in the admin area ("For everyone", when an admin session is
// open in this browser). The key itself is never typed here: the webmail
// asks for it in its own dialog and keeps it on the server, so the
// assistant never sees it. The dialog answers with what the user chose
// (onResult); the panel does it and asks the question again.

import { useState } from 'react';
import { Alert, Button, DialogButtons, Field, Input, Row, Section, Select, Stack, Text } from '@plugin-host/ui';
import { useApi } from './common.jsx';
import { PROVIDER_LABELS } from '../lib/assistant.js';
import { DEFAULT_MODELS, OFFICIAL_BASE_URLS, PROVIDERS, normalizeBaseUrl } from '../lib/config.js';
import { openAdminSettings } from '../lib/key-help.js';

/** The dialog's title: changing a key, or setting the first one up. */
export const keyDialogTitle = (t, choices) => t(choices?.setUp ? 'key.title_set_up' : 'key.title');

/**
 * props.keyDialog: what keyChoices() said ({ whose, own, everyone, ask }),
 * `defaults` for the fields of "Only for me" ({ provider, baseUrl, model })
 * and `canStop` (the user's own key is in use and the administrator has a
 * service to go back to).
 *
 * onResult: { action: 'own', own: { provider, baseUrl, model } } |
 *           { action: 'everyone', opened } | { action: 'stop' } | null
 */
export function KeyDialog(props) {
  const api = useApi(props);
  const t = api.i18n.t;
  const info = props.keyDialog ?? {};
  const start = info.defaults ?? {};
  const [provider, setProvider] = useState(PROVIDERS.includes(start.provider) ? start.provider : PROVIDERS[0]);
  const [url, setUrl] = useState(start.baseUrl || OFFICIAL_BASE_URLS[PROVIDERS.includes(start.provider) ? start.provider : PROVIDERS[0]]);
  const [model, setModel] = useState(start.model ?? '');
  const [problem, setProblem] = useState('');
  const [opening, setOpening] = useState(false);
  const done = (result) => props.onResult?.(result);

  const enterKey = () => {
    const baseUrl = normalizeBaseUrl(url);
    if (!baseUrl) {
      setProblem(t('settings.bad_url'));
      return;
    }
    done({ action: 'own', own: { provider, baseUrl, model: model.trim() } });
  };

  const onEnter = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    enterKey();
  };

  const openAdmin = async () => {
    setOpening(true);
    // From the click, so the browser lets the new tab open.
    const opened = await openAdminSettings(api);
    done({ action: 'everyone', opened });
  };

  // The refused key first: the user's own when that was it, else the administrator's.
  const ownFirst = info.whose === 'own' || !info.everyone;

  const own = info.own && (
    <div key="own" data-key-choice="own">
      <Section title={t('key.own.title')} description={t('settings.own_hint')}>
        {/* No <form>: the plugin's frame may not submit one. Enter in a field goes on. */}
        <Stack gap={3}>
          <Field label={t('settings.provider')}>
            <Select
              block
              value={provider}
              options={PROVIDERS.map((p) => ({ value: p, label: PROVIDER_LABELS[p] }))}
              onChange={(value) => {
                setProvider(value);
                setUrl(OFFICIAL_BASE_URLS[value]);
              }}
            />
          </Field>
          <Field label={t('settings.address')}>
            <Input value={url} inputMode="url" onChange={(e) => setUrl(e.target.value)} onKeyDown={onEnter} />
          </Field>
          <Field label={t('settings.model')}>
            <Input value={model} placeholder={DEFAULT_MODELS[provider]} onChange={(e) => setModel(e.target.value)} onKeyDown={onEnter} />
          </Field>
          {problem && <Alert tone="danger">{problem}</Alert>}
          <Text tone="muted" size="xs">{t('key.own.next')}</Text>
          <Row>
            <Button icon="key" autoFocus={ownFirst} data-key-enter onClick={enterKey}>{t('key.own.enter')}</Button>
            {info.canStop && <Button variant="secondary" data-key-stop onClick={() => done({ action: 'stop' })}>{t('settings.disconnect')}</Button>}
          </Row>
        </Stack>
      </Section>
    </div>
  );

  const everyone = info.everyone ? (
    <div key="everyone" data-key-choice="everyone">
      <Section title={t('key.all.title')} description={t('key.all.hint')}>
        <Row>
          <Button variant={info.own ? 'secondary' : 'primary'} icon="external-link" busy={opening} autoFocus={!ownFirst || !info.own} data-key-admin onClick={() => void openAdmin()}>{t('key.all.open')}</Button>
        </Row>
      </Section>
    </div>
  ) : info.ask ? (
    <div key="ask" data-key-choice="ask">
      <Text tone="muted">{t('key.ask_admin')}</Text>
    </div>
  ) : null;

  return (
    <>
      <Stack gap={6}>
        {ownFirst ? [own, everyone] : [everyone, own]}
      </Stack>
      <DialogButtons buttons={[{ id: 'cancel', label: t('common.cancel'), variant: 'secondary' }]} onClick={() => done(null)} />
    </>
  );
}
