// Examples of the host-drawn data surfaces (Bulwark 1.24): the plugin hands
// the host plain data and the host draws it with its own components, no
// frame. Every call checks that the host has the method, so the showcase
// still runs on an older webmail (there the frame slots in surfaces.js show).
//
// - reader notices: onReaderNotices answers per message; a click on
//   "Translate here" shows the in-place update through ui.setReaderNotices
// - sidebar rows: ui.setSidebarSection (takes the place of the
//   sidebar-section frame; "Slot showcase: sidebar section as a frame" swaps back)
// - detail rows: onEmailDetailRows, under the server's checks and at the bottom
// - keyword badges: ui.setKeywordBadges for starred mail
// - event form buttons: setActions on calendar-event-actions, the click
//   answers { virtualLocation }
// - ui.setOfferedSlots: a command takes the sidebar widget away and back

/** Command palette entries for the commands below. */
export const DATA_COMMANDS = [
  { id: 'data-frame-section', label: 'Slot showcase: sidebar section as a frame / as rows', icon: 'layout-sidebar' },
  { id: 'data-toggle-widget', label: 'Slot showcase: hide or show the sidebar widget', icon: 'eye-off' },
];

let rowsShown = true;
let widgetOffered = true;

/** The rows of the showcase's sidebar section. */
function section() {
  return {
    title: 'Showcase rows',
    rows: [
      { id: 'row-plain', icon: 'flask-2', label: 'Plain row', detail: 'Detail' },
      { id: 'row-count', icon: 'inbox', label: 'Row with a count', badge: 12 },
      { id: 'row-success', icon: 'circle-check', label: 'Delivered', detail: 'Today', tone: 'success' },
      { id: 'row-warning', icon: 'alert-triangle', label: 'Needs a look', detail: 'Tomorrow', tone: 'warning', title: 'A tooltip with more text than the row has room for' },
    ],
    actions: [
      { id: 'rows-refresh', label: 'Refresh', icon: 'refresh' },
      { id: 'rows-add', label: 'Add a row', icon: 'plus' },
    ],
    empty: 'No rows yet',
  };
}

/** Declares everything at start. */
export async function activateDataSurfaces(api) {
  const ui = api.ui;
  if (typeof ui.setSidebarSection === 'function') await ui.setSidebarSection(section());
  if (typeof ui.setKeywordBadges === 'function') {
    await ui.setKeywordBadges([
      { keyword: '$flagged', label: 'Showcase', icon: 'flask-2', tone: 'info', title: 'A keyword badge from the slot showcase' },
    ]);
  }
  if (typeof ui.setOfferedSlots === 'function') await ui.setOfferedSlots(null);
  try {
    await ui.setActions('calendar-event-actions', [{ id: 'event-meet', label: 'Add showcase meeting', icon: 'video' }]);
  } catch (err) {
    // A webmail before 1.24 has the frame slot only.
    api.log.info(`event form buttons as data not supported: ${err.message}`);
  }
}

/** onReaderNotices: one notice per message, a warning for a message with failed checks. */
export function readerNotices(email) {
  const notices = [{
    id: 'showcase',
    tone: 'info',
    icon: 'flask-2',
    title: 'Showcase notice',
    text: `Drawn by the host for "${email.subject || 'this message'}".`,
    actions: [
      { id: 'notice-translate', label: 'Translate here', icon: 'language', primary: true },
      { id: 'notice-later', label: 'Later' },
    ],
    dismissible: true,
  }];
  if (/account is limited|verify your account/i.test(email.subject ?? '')) {
    notices.push({ id: 'showcase-warning', tone: 'warning', title: 'Showcase warning', text: 'Warnings and dangers come first.' });
  }
  return notices;
}

/** onEmailDetailRows: a row under the server's checks and a group of its own. */
export function detailRows(email) {
  return [
    { id: 'checks', category: 'authentication_security', rows: [{ label: 'Showcase verdict', value: 'Clean', tone: 'success' }] },
    {
      id: 'own',
      title: 'Showcase details',
      rows: [
        { label: 'Attachments', value: String(email.attachments?.length ?? 0) },
        { label: 'Message id', value: email.id, mono: true },
        { label: 'Docs', value: 'Plugin docs', link: 'https://bulwarkmail.org/docs/plugins' },
      ],
    },
  ];
}

/**
 * Clicks on the data surfaces and the commands above: { handled, answer? },
 * `answer` being what onAction returns to the host (the event form takes a
 * meeting link). `slotNames`: the slots the showcase declares.
 */
export async function dataAction(api, { surface, actionId, context }, slotNames) {
  const ui = api.ui;
  if (surface === 'reader-notices' && actionId === 'notice-translate') {
    // Update in place: a busy line, then the result.
    const email = { id: context.emailId, accountId: context.accountId };
    await ui.setReaderNotices(email, [{ id: 'showcase', tone: 'info', busy: true, text: 'Translating…' }]);
    setTimeout(() => {
      void ui.setReaderNotices(email, [{
        id: 'showcase', tone: 'success', icon: 'language', title: 'Translated from German',
        text: 'Hello Alice,\nthe meeting moves to Thursday.', actions: [{ id: 'notice-original', label: 'Show original' }], dismissible: true,
      }]);
    }, 1500);
    return { handled: true };
  }
  if (surface === 'reader-notices') {
    api.toast.info(`reader-notices (${actionId}) on ${context.noticeId}`);
    return { handled: true };
  }
  if (surface === 'sidebar-rows') {
    if (actionId === 'rows-add') {
      const next = section();
      next.rows.push({ id: `row-${Date.now()}`, icon: 'plus', label: 'Added row' });
      await ui.setSidebarSection(next);
    } else {
      api.toast.info(`sidebar-rows (${actionId}) from the ${context.place}`);
    }
    return { handled: true };
  }
  if (surface === 'calendar-event-actions' && actionId === 'event-meet') {
    const room = Math.random().toString(36).slice(2, 8);
    return { handled: true, answer: { virtualLocation: `https://meet.example.com/showcase-${room}` } };
  }
  if (actionId === 'data-frame-section') {
    rowsShown = !rowsShown;
    await ui.setSidebarSection(rowsShown ? section() : null);
    return { handled: true };
  }
  if (actionId === 'data-toggle-widget') {
    widgetOffered = !widgetOffered;
    if (typeof ui.setOfferedSlots !== 'function') return { handled: true };
    // Every declared slot but the widget, or all again.
    await ui.setOfferedSlots(widgetOffered ? null : slotNames.filter((s) => s !== 'sidebar-widget'));
    api.toast.info(widgetOffered ? 'Sidebar widget offered again' : 'Sidebar widget taken down, no reload');
    return { handled: true };
  }
  return { handled: false };
}
