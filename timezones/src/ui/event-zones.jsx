// In the event form: the event's time for each participant with a known
// time zone and in the favourite zones, marked when it falls outside working
// hours, and a way to set a missing zone. The warning itself is the form's
// own (onCheckEventConflicts in index.js), so it isn't repeated here.

import { useState } from 'react';
import { LinkButton, Stack, Text } from '@plugin-host/ui';
import { t, locale } from '../host.js';
import { eventZones } from '../lib/event.js';
import { formatOffset, formatTime, offsetMinutes, zoneCity } from '../lib/zones.js';
import { ZoneField, useAddressZones, useSettings } from './common.jsx';

function range(row, loc) {
  const from = formatTime(row.start, row.zone, loc);
  if (row.end <= row.start) return from;
  return `${from}–${formatTime(row.end, row.zone, loc)}`;
}

/** "22:00–23:00, next day, outside working hours" */
function when(row, loc) {
  const parts = [range(row, loc)];
  if (row.dayShift !== 0) parts.push(t(row.dayShift > 0 ? 'event.nextDay' : 'event.prevDay'));
  if (row.outside) parts.push(t('event.outside'));
  return parts.join(', ');
}

/** "Tokyo, UTC+9" and the participants there, or "favourite". */
function who(row) {
  const place = `${zoneCity(row.zone)}, ${formatOffset(offsetMinutes(row.zone, row.start))}`;
  return row.emails.length ? `${place}: ${row.emails.join(', ')}` : `${place}: ${t('event.favourite')}`;
}

export function EventZones(props) {
  const eventData = props?.event ?? props?.eventData ?? null;
  const settings = useSettings();
  const { zones, save } = useAddressZones();
  const [editing, setEditing] = useState(null);
  const info = eventZones(eventData, settings, zones);
  if (!info || info.allDay) return null;
  if (info.rows.length === 0 && info.missing.length === 0) return null;
  const loc = locale();

  // Rows of type, wrapping on narrow forms instead of cutting the time off.
  return (
    <Stack gap={3}>
      <Text weight="medium">{t('event.heading')}</Text>
      {info.rows.map((row) => (
        <Stack key={row.zone} gap={0}>
          <Text>{when(row, loc)}</Text>
          <Text tone="muted" size="xs">{who(row)}</Text>
        </Stack>
      ))}
      {info.missing.map((address) => (
        editing === address ? (
          <ZoneField
            key={address}
            label={t('zone.labelFor', { address })}
            onCancel={() => setEditing(null)}
            onSubmit={async (zone) => { await save(address, zone); setEditing(null); }}
          />
        ) : (
          <Stack key={address} gap={0}>
            <Text tone="muted">{t('event.missing', { address })}</Text>
            <LinkButton onClick={() => setEditing(address)} aria-label={t('zone.labelFor', { address })}>
              {t('event.set')}
            </LinkButton>
          </Stack>
        )
      ))}
    </Stack>
  );
}
