// Area "tasks": its part of the plugin's settings (see src/lib/areas/README.md).
//
// Two switches: whether the assistant may look at the user's tasks (a
// lookup, prefs.tasksRead) and whether it may add, change, tick off and
// delete them (actions, prefs.tasksWrite, by the mode chosen under
// Actions). The Add to tasks button on a to-do is the user's own click and
// has no switch. Shown where the webmail has tasks and the admin left them on.

import { useMemo } from 'react';
import { Section, SettingRow, Stack, Switch } from '@plugin-host/ui';
import { effectiveActionMode } from '../../lib/actions.js';
import { taskCaps, tasksAllowed } from '../../lib/areas/tasks.js';

/** Shown after the standing instructions; null shows nothing. Props: { api, setup, prefs, savePrefs }. */
export function TasksSection({ api, setup, prefs = {}, savePrefs }) {
  const t = api.i18n.t;
  const config = setup?.config ?? {};
  const caps = useMemo(() => taskCaps(api), [api]);
  if (!tasksAllowed(config) || !caps.add) return null;
  const actionsOff = effectiveActionMode(config, prefs) === 'off';
  const lookupsOff = prefs.lookups === false;
  return (
    <Section title={t('todo.settings.title')}>
      <Stack gap={0}>
        {caps.read && (
          <SettingRow label={t('todo.settings.read')} description={t('todo.settings.read_hint')} htmlFor="ai-tasks-read">
            <Switch id="ai-tasks-read" label={t('todo.settings.read')} checked={!lookupsOff && prefs.tasksRead !== false} disabled={lookupsOff} onChange={(on) => void savePrefs({ tasksRead: on })} />
          </SettingRow>
        )}
        <SettingRow label={t('todo.settings.write')} description={t('todo.settings.write_hint')} htmlFor="ai-tasks-write">
          <Switch id="ai-tasks-write" label={t('todo.settings.write')} checked={!actionsOff && prefs.tasksWrite !== false} disabled={actionsOff} onChange={(on) => void savePrefs({ tasksWrite: on })} />
        </SettingRow>
      </Stack>
    </Section>
  );
}
