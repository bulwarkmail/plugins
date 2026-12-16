// On the plugin's page in Settings, under the fields the host draws from the
// settings schema: the zones set for people, with a way to add and remove
// them, and a line when a zone typed in the fields above isn't known.

import { useState } from 'react';
import { Button, Field, Input, List, ListRow, Row, RowAction, Section, Stack, Text } from '@plugin-host/ui';
import { t } from '../host.js';
import { normaliseAddress } from '../lib/address-zones.js';
import { formatOffset, offsetMinutes, zoneCity } from '../lib/zones.js';
import { ZoneField, useAddressZones, useSettings } from './common.jsx';

export function SettingsSection() {
  const settings = useSettings();
  const { zones, save } = useAddressZones();
  const [address, setAddress] = useState('');
  const [addressError, setAddressError] = useState('');
  const [adding, setAdding] = useState(false);
  const now = Date.now();
  const people = Object.entries(zones);
  const unknown = [...(settings.homeUnknown ? [settings.homeUnknown] : []), ...settings.unknown];

  return (
    <Stack gap={4}>
      {unknown.length > 0 && <Text tone="danger">{`${t('settings.unknown', { entries: unknown.join(', ') })} ${t('settings.unknownHint')}`}</Text>}
      <Section title={t('settings.people')}>
        {people.length === 0 ? (
          <Text tone="muted">{t('settings.noPeople')}</Text>
        ) : (
          <List label={t('settings.people')}>
            {people.map(([a, z]) => (
              <ListRow
                key={a}
                title={a}
                subtitle={`${zoneCity(z)}, ${formatOffset(offsetMinutes(z, now))}`}
                actions={<RowAction icon="trash" label={`${t('remove')}: ${a}`} onClick={() => void save(a, null)} />}
              />
            ))}
          </List>
        )}
        {!adding ? (
          <Row>
            <Button variant="secondary" icon="plus" onClick={() => setAdding(true)}>{t('settings.addPerson')}</Button>
          </Row>
        ) : (
          <Stack gap={4}>
            <Field label={t('settings.address')} error={addressError || undefined}>
              <Input
                type="email"
                value={address}
                autoFocus
                placeholder={t('settings.addressPlaceholder')}
                onChange={(e) => { setAddress(e.target.value); setAddressError(''); }}
              />
            </Field>
            <ZoneField
              label={t('zone.label')}
              onCancel={() => { setAdding(false); setAddress(''); setAddressError(''); }}
              onSubmit={async (zone) => {
                const a = normaliseAddress(address);
                if (!a) { setAddressError(t('settings.invalidAddress')); return; }
                await save(a, zone);
                setAdding(false);
                setAddress('');
              }}
            />
          </Stack>
        )}
      </Section>
    </Stack>
  );
}
