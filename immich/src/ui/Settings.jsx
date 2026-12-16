import { Button, SettingRow, Stack, Text } from '@plugin-host/ui';
import { t } from './host.js';
import { keyHint, useConnect, useConnection } from './common.jsx';
import { errorText } from '../lib/errors.js';

/**
 * The plugin's row in Settings while no account is connected: where the key
 * comes from, and Connect. Once connected the app lists the account with its
 * own Disconnect, and the background stops offering this frame.
 */
export function Settings() {
  const { connection, refresh } = useConnection();
  const { busy, error, connect } = useConnect(connection, () => refresh());
  if (connection?.state === 'connected') return null;
  return (
    <Stack gap={2}>
      <SettingRow label={t('settings.account')} description={keyHint(connection)}>
        <Button busy={busy} onClick={connect}>{t('connect.button')}</Button>
      </SettingRow>
      {error && <div role="alert"><Text tone="danger">{errorText(t, error)}</Text></div>}
    </Stack>
  );
}
