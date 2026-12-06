// Area "tasks": what it adds to the panel (shapes in src/lib/areas/README.md).
//
// Whether the user's task list can be used here (the admin's switch, the
// webmail's tasks) goes to the cards (toolsCtx.todo: the Add to tasks
// button), to the lookup and the actions (the same toolsCtx.todo) and to
// the model (a prompt block: how a to-do reaches the list). The privacy
// notice names the tasks when the assistant may look at them.

import { useEffect, useMemo, useState } from 'react';
import { effectiveActionMode } from '../../../lib/actions.js';
import { taskCaps, tasksAllowed, tasksRule, tasksUsable } from '../../../lib/areas/tasks.js';
import { NOTHING } from './nothing.js';

/** Called on every render of the panel, in a fixed order with the other areas. */
export function useArea(chat) {
  const api = chat?.api;
  const config = chat?.setup?.config ?? {};
  const prefs = chat?.prefs ?? {};
  const allowed = !!chat?.setup?.endpoint && tasksAllowed(config);
  const caps = useMemo(() => taskCaps(api), [api]);
  const [usable, setUsable] = useState(false);

  useEffect(() => {
    if (!allowed || !caps.add) { setUsable(false); return undefined; }
    let live = true;
    void tasksUsable(api).then((value) => { if (live) setUsable(value); });
    return () => { live = false; };
  }, [api, allowed, caps.add]);

  const mode = effectiveActionMode(config, prefs);
  const canRead = caps.read && prefs.lookups !== false && prefs.tasksRead !== false;
  const canAct = mode !== 'off' && prefs.tasksWrite !== false;
  return useMemo(() => {
    if (!allowed || !usable) return NOTHING;
    return {
      toolsCtx: { todo: { usable: true, caps } },
      promptBlocks: [tasksRule({ canAct, canRead })],
      privacyParts: canRead ? ['todo.privacy'] : [],
    };
  }, [allowed, usable, caps, canAct, canRead]);
}
