// In the message details: what the sender's clock said when they wrote the
// message, under "Recipients & routing" next to Sent, with a way to set the
// sender's time zone. The line above the message is a reader notice the host
// draws (onReaderNotices in index.js).

import { useState } from 'react';
import { DetailList, DetailRow, LinkButton, Stack, Text } from '@plugin-host/ui';
import { getApi, t, locale } from '../host.js';
import { senderNotice, senderTime } from '../lib/sender.js';
import { zoneCity } from '../lib/zones.js';
import { ZoneField, useAddressZones, useSettings } from './common.jsx';

/** email-details-section, under "Recipients & routing" (next to Sent). */
export function SenderDetails({ email }) {
  const settings = useSettings();
  const { zones, save } = useAddressZones();
  const [editing, setEditing] = useState(false);
  const info = senderTime(email, { home: settings.home, addressZones: zones, locale: locale() });
  if (!info) return null;
  return (
    // The details' label and value columns, so the row lines up with Sent
    // and Received above it.
    <DetailList>
      <DetailRow label={t('reader.label')}>
        <Stack gap={1}>
          <Text>{`${info.sent} (${info.offset})`}</Text>
          {info.nowThere && <Text tone="muted">{t('reader.nowThere', { time: info.nowThere, city: zoneCity(info.savedZone) })}</Text>}
          {info.address && !editing && (
            <LinkButton onClick={() => setEditing(true)}>
              {t(info.savedZone ? 'reader.change' : 'reader.setFor')}
            </LinkButton>
          )}
          {editing && (
            <ZoneField
              label={t('zone.labelFor', { address: info.address })}
              onCancel={() => setEditing(false)}
              onSubmit={async (zone) => {
                const map = await save(info.address, zone);
                setEditing(false);
                // The line above the message names the time there now: update it in place.
                const next = senderTime(email, { home: settings.home, addressZones: map, locale: locale() });
                const notice = senderNotice(next, settings.home, t, zoneCity);
                await getApi()?.ui.setReaderNotices({ id: email.id, accountId: email.accountId }, notice ? [notice] : []);
              }}
            />
          )}
        </Stack>
      </DetailRow>
    </DetailList>
  );
}
