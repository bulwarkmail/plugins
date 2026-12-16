import { useEffect, useState } from 'react';
import { Button, Select, SettingRow, Stack, Text } from '@plugin-host/ui';
import { getApi, t } from './host.js';
import { keyHint, useConnect, useConnection } from './common.jsx';
import {
  ORGANIZATIONS_KEY, chooseOrganization, rememberOrganization, rememberedOrganizations, storedOrganization,
} from '../lib/connection.js';
import { errorText } from '../lib/errors.js';

/**
 * The plugin's rows in Settings. Not connected: where the key comes from,
 * and Connect. Connected to several organizations: the one Save to Papra
 * uses. The connected account itself the app lists, with its Disconnect;
 * with nothing to set here the background stops offering this frame.
 */
export function Settings() {
  const { connection, refresh } = useConnection();
  const { busy, error, connect } = useConnect(connection, () => refresh());
  const [organizations, setOrganizations] = useState([]);
  const [organizationId, setOrganizationId] = useState('');
  const api = getApi();

  useEffect(() => {
    let live = true;
    const load = async () => {
      const list = await rememberedOrganizations(api);
      if (!live) return;
      setOrganizations(list);
      setOrganizationId(chooseOrganization(list, await storedOrganization(api)));
    };
    void load();
    const off = api.storage.onChange?.(ORGANIZATIONS_KEY, () => { void load(); });
    return () => { live = false; if (typeof off === 'function') off(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (id) => {
    setOrganizationId(id);
    void rememberOrganization(api, id);
  };

  if (connection?.state === 'connected') {
    if (organizations.length < 2) return null;
    return (
      <SettingRow label={t('settings.organization')} description={t('settings.organization_hint')}>
        <Select value={organizationId} onChange={pick} options={organizations.map((o) => ({ value: o.id, label: o.name }))} aria-label={t('settings.organization')} />
      </SettingRow>
    );
  }
  return (
    <Stack gap={2}>
      <SettingRow label={t('settings.account')} description={keyHint(connection)}>
        <Button busy={busy} onClick={connect}>{t('connect.button')}</Button>
      </SettingRow>
      {error && <div role="alert"><Text tone="danger">{errorText(t, error)}</Text></div>}
    </Stack>
  );
}
