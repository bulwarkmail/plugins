// Shared bits of the frames: the settings, the per-person zone store and the
// zone picker. Everything is drawn with the app's UI kit.

import { useCallback, useEffect, useState } from 'react';
import { Button, Combobox, Field, Row, Stack } from '@plugin-host/ui';
import { getApi, t, userZone } from '../host.js';
import { STORAGE_KEY, SWITCHED_KEY, loadAddressZones, setAddressZone } from '../lib/address-zones.js';
import { readSettings } from '../lib/settings.js';
import { knownZones, zoneCity } from '../lib/zones.js';

/** The user's settings; a frame starts with the current ones and re-renders on a change. */
export function useSettings() {
  const api = getApi();
  const [, bump] = useState(0);
  useEffect(() => {
    const off = api?.plugin?.onSettingsChange?.(() => bump((n) => n + 1));
    return () => { if (typeof off === 'function') off(); };
  }, [api]);
  return readSettings(api?.plugin?.settings ?? {}, userZone());
}

/**
 * The zones set for people, with a setter that saves them. Follows changes
 * made in the plugin's other frames and tabs, and a switch to another mail
 * account (api.storage.onChange).
 */
export function useAddressZones() {
  const [zones, setZones] = useState({});
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    const api = getApi();
    if (!api) { setLoaded(true); return undefined; }
    const load = () => loadAddressZones(api.storage).then((map) => {
      if (live) { setZones(map); setLoaded(true); }
    });
    void load();
    const off = api.storage.onChange?.(({ key }) => { if (key === STORAGE_KEY || key === SWITCHED_KEY) void load(); });
    return () => { live = false; if (typeof off === 'function') off(); };
  }, []);
  const save = useCallback(async (address, zone) => {
    const map = await setAddressZone(getApi().storage, address, zone);
    setZones(map);
    return map;
  }, []);
  return { zones, loaded, save };
}

let zoneOptions = null;
/** Every zone as a choice: "Chicago (America/Chicago)", so a city or a zone id finds it. */
export function zoneChoices() {
  if (!zoneOptions) {
    zoneOptions = knownZones()
      .map((z) => ({ value: z, label: `${zoneCity(z)} (${z.replace(/_/g, ' ')})` }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }
  return zoneOptions;
}

/** Pick a time zone from the list; calls onSubmit(zone) with its IANA id. */
export function ZoneField({ label, onSubmit, onCancel, submitLabel }) {
  const [zone, setZone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!zone) return;
    setError('');
    setBusy(true);
    try {
      await onSubmit(zone);
    } catch {
      setError(t('zone.saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap={2}>
      <Field label={label} error={error || undefined}>
        <Combobox
          options={zoneChoices()}
          value={zone}
          onChange={(value) => { setZone(value || ''); setError(''); }}
          placeholder={t('zone.placeholder')}
          ariaLabel={label}
          block
        />
      </Field>
      <Row gap={2}>
        <Button busy={busy} disabled={!zone} onClick={() => void submit()}>{submitLabel ?? t('zone.save')}</Button>
        {onCancel && <Button variant="secondary" onClick={onCancel}>{t('zone.cancel')}</Button>}
      </Row>
    </Stack>
  );
}
