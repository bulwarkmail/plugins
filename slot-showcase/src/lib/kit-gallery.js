// The kit gallery: every part of `@plugin-host/ui` in its states, on the
// showcase's "Kit" page. For checking the kit against the app's own controls
// by eye, at every width, theme, density and text size, and for the docs.

import * as React from 'react';
import {
  Alert, Badge, BarButton, Button, ChatInput, Checkbox, Chip, ColorDot, ColorSwatchPicker, Combobox, DateField,
  DetailHeading, DetailList, Divider, FileIcon, DetailRow, DiffView, EmptyState, ErrorState, Field, FileButton, Heading, InfoBar, Input, Link,
  LinkButton, List, ListRow, Loading, Markdown, Menu, Page, PageHeader, ProgressBar, Row, RowAction, SearchInput,
  Section, SectionHeader, Segmented, Select, SettingRow, SidebarEmpty, SidebarRow, Skeleton, Spinner, Stack, Switch,
  Table, Tabs, TagInput, Text, Textarea, TimeField, Tooltip,
} from '@plugin-host/ui';

const h = React.createElement;
const { useState } = React;

const ANSWER = [
  'Here is a **short summary** of the thread:',
  '',
  '1. Anna wants the report by *Friday*.',
  '2. Ben asks about the `Q3` numbers.',
  '',
  'See [the project page](https://example.org/project) for details.',
].join('\n');

const MENU_ITEMS = [
  { kind: 'header', label: 'Sort' },
  { id: 'newest', kind: 'radio', label: 'Newest first', checked: true },
  { id: 'oldest', kind: 'radio', label: 'Oldest first' },
  { kind: 'separator' },
  { id: 'compact', kind: 'check', label: 'Compact rows', checked: true },
  { id: 'rename', label: 'Rename', icon: 'pencil', shortcut: 'F2' },
  { id: 'archive', label: 'Archive', icon: 'archive', disabled: true, hint: 'Nothing to archive' },
  { id: 'delete', label: 'Delete', icon: 'trash', danger: true },
];

/** One group of the gallery: a heading line and its parts. */
function Group({ title, children }) {
  return h(SectionHeader, { title, foldable: true }, h(Stack, { gap: 4 }, children));
}

function Buttons() {
  return h(Group, { title: 'Buttons and menus' },
    h(Row, { gap: 2 },
      h(Button, null, 'Primary'),
      h(Button, { variant: 'secondary' }, 'Secondary'),
      h(Button, { variant: 'ghost' }, 'Ghost'),
      h(Button, { variant: 'destructive', icon: 'trash' }, 'Delete'),
      h(Button, { busy: true }, 'Saving'),
      h(Button, { disabled: true }, 'Disabled'),
      h(Button, { size: 'sm', variant: 'secondary' }, 'Small'),
      h(Tooltip, { text: 'Refresh the list' }, h(Button, { size: 'icon', variant: 'ghost', icon: 'refresh', 'aria-label': 'Refresh' }))),
    h(Row, { gap: 4 },
      h(LinkButton, { icon: 'plus' }, 'Add condition'),
      h(Link, { href: 'https://example.org' }, 'An external link')),
    h(Row, { gap: 2 },
      h(Menu, { label: 'List options', items: MENU_ITEMS }),
      h(Menu, { label: 'Sort', text: 'Sort', icon: 'list', variant: 'button', align: 'start', items: MENU_ITEMS }),
      h(Menu, { label: 'Disabled menu', items: MENU_ITEMS, disabled: true })));
}

function Fields() {
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [choice, setChoice] = useState('week');
  const [fruit, setFruit] = useState('apple');
  const [tags, setTags] = useState(['work']);
  const [query, setQuery] = useState('');
  const [date, setDate] = useState('2026-12-24');
  const [time, setTime] = useState('14:30');
  const [domains, setDomains] = useState(['example.org', 'bulwarkmail.org']);
  const [color, setColor] = useState('blue');
  const [baseColor, setBaseColor] = useState('green');
  const [files, setFiles] = useState([]);
  const options = [{ value: 'apple', label: 'Apple' }, { value: 'banana', label: 'Banana' }, { value: 'cherry', label: 'Cherry' }];
  return h(Group, { title: 'Fields' },
    h(Row, { fill: true },
      h(Field, { label: 'Name', hint: 'Shown to the people you share with' }, h(Input, { value: text, placeholder: 'Anna Example', onChange: (e) => setText(e.target.value) })),
      h(Field, { label: 'Address', error: 'Enter an address like anna@example.org', required: true }, h(Input, { defaultValue: 'anna@', placeholder: 'anna@example.org' }))),
    h(Field, { label: 'Note' }, h(Textarea, { rows: 3, value: note, placeholder: 'A few lines', onChange: (e) => setNote(e.target.value) })),
    h(Row, { fill: true },
      h(Field, { label: 'Repeat' }, h(Select, { block: true, value: choice, onChange: setChoice, options: [{ value: 'day', label: 'Every day' }, { value: 'week', label: 'Every week' }] })),
      h(Field, { label: 'Fruit' }, h(Combobox, { block: true, options, value: fruit, onChange: setFruit, placeholder: 'Pick a fruit' })),
      h(Field, { label: 'Tags' }, h(Combobox, { block: true, multiple: true, options: [{ value: 'work', label: 'Work' }, { value: 'home', label: 'Home' }], value: tags, onChange: setTags, placeholder: 'Add tags' }))),
    h(SearchInput, { value: query, onChange: setQuery, placeholder: 'Search boards' }),
    h(Row, { fill: true },
      h(Field, { label: 'Due' }, h(DateField, { value: date, onChange: setDate })),
      h(Field, { label: 'Starts at' }, h(TimeField, { value: time, onChange: setTime }))),
    h(Field, { label: 'Trusted domains', hint: 'Enter, a comma or pasting a list adds them' },
      h(TagInput, { value: domains, onChange: setDomains, placeholder: 'example.org', normalize: (v) => v.toLowerCase(), validate: (v) => (v.includes('.') ? null : 'Enter a domain like example.org') })),
    h(Row, { gap: 3 },
      h(FileButton, { accept: '.pdf', multiple: true, onFiles: (f) => setFiles(f.map((x) => x.name)) }),
      h(Text, { tone: 'muted' }, files.length ? files.join(', ') : 'No file picked')),
    h(Field, { label: 'Colour' }, h(ColorSwatchPicker, { value: color, onChange: setColor, label: 'Colour' })),
    h(Field, { label: 'Colour, base row' }, h(ColorSwatchPicker, { rows: 'base', value: baseColor, onChange: setBaseColor, label: 'Colour, base row' })));
}

function Choices() {
  const [a, setA] = useState(true);
  const [b, setB] = useState(false);
  const [on, setOn] = useState(true);
  const [view, setView] = useState('list');
  const [tab, setTab] = useState('open');
  return h(Group, { title: 'Choices' },
    h(Checkbox, { checked: a, onChange: setA, label: 'Send as a link', hint: 'For files over 10 MB' }),
    h(Checkbox, { checked: b, onChange: setB, label: 'Remember this choice' }),
    h(Checkbox, { checked: true, disabled: true, label: 'Disabled and on' }),
    h(SettingRow, { label: 'Notifications', description: 'A switch in a setting row' }, h(Switch, { checked: on, onChange: setOn, label: 'Notifications' })),
    h(SettingRow, { label: 'Disabled', description: 'A switch that can’t be changed' }, h(Switch, { checked: false, disabled: true, label: 'Disabled' })),
    h(Segmented, { value: view, onChange: setView, label: 'View', options: [{ value: 'list', label: 'List' }, { value: 'board', label: 'Board' }, { value: 'calendar', label: 'Calendar' }] }),
    h(Tabs, { value: tab, onChange: setTab, label: 'Cards', tabs: [{ id: 'open', label: 'Open', count: 4 }, { id: 'done', label: 'Done', icon: 'check' }, { id: 'all', label: 'All' }] }));
}

function Rows() {
  const [checked, setChecked] = useState(true);
  return h(Group, { title: 'Rows' },
    h(List, { label: 'Files', columns: [{ label: 'Name' }, { label: 'Size', align: 'end' }, { label: 'Modified', align: 'end', hideNarrow: true }] },
      h(ListRow, { folder: true, title: 'Invoices', meta: ['—', 'Today'] }),
      h(ListRow, { fileName: 'report.pdf', title: 'report.pdf', meta: ['1.2 MB', 'Yesterday'], onClick: () => {}, actions: h(React.Fragment, null, h(RowAction, { icon: 'download', label: 'Download report.pdf' }), h(Menu, { variant: 'row', label: 'More for report.pdf', items: MENU_ITEMS.slice(5) })) }),
      h(ListRow, { fileName: 'notes.txt', title: 'notes.txt', subtitle: 'Shared with Anna', meta: ['4 KB', 'Oct 1'], selected: true, actions: h(RowAction, { icon: 'trash', label: 'Delete notes.txt', danger: true }) }),
      h(ListRow, { fileName: 'photo.jpg', title: 'photo.jpg', checked, onCheck: setChecked, meta: ['2 MB', 'Sep 30'] }),
      h(ListRow, { fileName: 'old.zip', title: 'old.zip', disabled: true, meta: ['9 MB', 'Jan 2'] })),
    // A string icon is an icon name; files take fileName.
    h(List, { label: 'Events' },
      h(ListRow, { icon: 'calendar', title: 'Team standup', subtitle: 'Today, 09:00', onClick: () => {} }),
      h(ListRow, { icon: 'video', title: 'Design review', subtitle: 'Tomorrow, 14:00' })),
    h(Stack, { gap: 0 },
      h(SidebarRow, { icon: 'bookmark', label: 'A sidebar row', detail: '3', onClick: () => {} }),
      h(SidebarRow, { leading: h(ColorDot, { color: '#22c55e' }), label: 'With a colour dot', detail: '12' }),
      h(SidebarEmpty, null, 'Nothing here yet')),
    h(SectionHeader, { title: 'A group with actions', detail: '2', foldable: true, actions: h(RowAction, { icon: 'plus', label: 'Add a card' }) },
      h(Text, null, 'The group’s content folds away with the heading.')));
}

function Status() {
  return h(Group, { title: 'Status' },
    h(Row, { gap: 4 },
      h(Badge, null, 'Draft'),
      h(Badge, { tone: 'primary' }, 'Default'),
      h(Badge, { tone: 'info' }, 'Synced'),
      h(Badge, { tone: 'success' }, 'Sent'),
      h(Badge, { tone: 'warning' }, 'Due soon'),
      h(Badge, { tone: 'danger', icon: 'alert-triangle' }, 'Overdue')),
    h(Row, { gap: 2 },
      h(Chip, { icon: 'file-text', label: 'contract.pdf', detail: '240 KB' }),
      h(Chip, { icon: 'link', label: 'Open the board', onClick: () => {} }),
      h(Chip, { leading: h(ColorDot, { color: '#3b82f6' }), label: 'Work', onRemove: () => {} })),
    h(InfoBar, { tone: 'info', icon: 'calendar', title: 'Invitation: Team sync, Friday 10:00' },
      h(Row, { gap: 2 }, h(BarButton, { icon: 'check', active: true }, 'Accept'), h(BarButton, { icon: 'x' }, 'Decline'), h(BarButton, { busy: true }, 'Maybe'))),
    h(InfoBar, { compact: true, tone: 'warning', icon: 'alert-triangle', title: 'This message is from outside your organisation' }),
    h(InfoBar, { compact: true, tone: 'neutral', icon: 'receipt', eyebrow: 'Invoice', title: 'ACME GmbH, 120.00 €' }),
    h(Alert, { tone: 'info', icon: 'info-circle' }, 'An info alert'),
    h(Alert, { tone: 'success', icon: 'check' }, 'Saved'),
    h(Alert, { tone: 'warning', icon: 'alert-triangle' }, 'The token expires in 3 days'),
    h(Alert, { tone: 'danger', icon: 'alert-circle', action: h(Button, { size: 'sm', variant: 'secondary' }, 'Retry') }, 'Upload failed'),
    h(ProgressBar, { value: 0.4, label: 'Uploading' }),
    h(ProgressBar, { value: null, label: 'Working' }),
    h(Row, { gap: 4 }, h(Spinner, { size: 'sm' }), h(Spinner, { label: 'Loading boards' })),
    h(Skeleton, { lines: 3 }),
    h(Row, { gap: 3, wrap: false }, h(Skeleton, { shape: 'circle', width: '2.5rem' }), h(Stack, { gap: 2, className: 'flex-1' }, h(Skeleton, { lines: 2 }))),
    h(Skeleton, { shape: 'block', height: '5rem' }));
}

function States() {
  return h(Group, { title: 'Empty, loading and error' },
    h(EmptyState, { icon: 'inbox', title: 'No boards yet', description: 'Boards you create in Trello show up here.', actions: h(Button, { size: 'sm' }, 'Connect Trello') }),
    h(ErrorState, { title: 'Boards could not load', description: 'Trello did not answer. Check the address in Settings, then try again.', onRetry: () => {}, actions: h(Button, { size: 'sm', variant: 'secondary' }, 'Open settings') }),
    h(EmptyState, { compact: true, icon: 'search', title: 'No results', description: 'Try other words.' }),
    h(Loading, { label: 'Loading boards' }));
}

function TextAndData() {
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState([]);
  // A pretend answer that takes a while: Send turns into Stop meanwhile.
  const [thinking, setThinking] = useState(false);
  return h(Group, { title: 'Text and data' },
    h(Heading, { level: 2 }, 'Heading 2'),
    h(Heading, { level: 3 }, 'Heading 3'),
    h(Heading, { level: 4 }, 'Heading 4'),
    h(Text, null, 'Body text in the app’s size.'),
    h(Text, { tone: 'muted', size: 'xs' }, 'Muted small text'),
    h(Text, { preLine: true }, 'Anna Example\nExample Street 1\n12345 Example Town'),
    h(Text, { tone: 'warning' }, 'Outside working hours in Tokyo'),
    h(Text, null, 'Sent at ', h(Text, { inline: true, weight: 'medium' }, '23:40'), ' their time, ', h(Text, { inline: true, tone: 'muted' }, '06:40 yours')),
    h(Row, { gap: 2 }, h(FileIcon, { name: 'report.pdf' }), h(FileIcon, { name: 'photo.jpg' }), h(FileIcon, { folder: true })),
    h(Divider),
    h(DetailHeading, null, 'Details'),
    h(DetailList, null, h(DetailRow, { label: 'From' }, 'anna@example.org'), h(DetailRow, { label: 'Size' }, '24 KB'), h(DetailRow, { label: 'Message-ID', mono: true }, '<abc@example.org>')),
    h(Table, {
      label: 'Items',
      columns: [{ key: 'item', label: 'Item' }, { key: 'qty', label: 'Qty', align: 'end', hideNarrow: true }, { key: 'net', label: 'Net', align: 'end' }],
      rows: [{ key: 'a', item: 'Consulting', qty: '8 h', net: '800.00' }, { key: 'b', item: 'Travel', qty: '1', net: '120.50' }],
      summary: [{ label: 'VAT 19 %', value: '174.80' }, { label: 'Total', value: '1,095.30', strong: true }],
    }),
    h(DiffView, { parts: [{ type: 'same', text: 'Hi ' }, { type: 'del', text: 'Bob' }, { type: 'add', text: 'Robert' }, { type: 'same', text: ', thanks for the notes.' }] }),
    h(Markdown, null, ANSWER),
    ...sent.map((m, i) => h(Text, { key: i, preLine: true }, m)),
    h(ChatInput, {
      value: message, onChange: setMessage, placeholder: 'Ask about this message', label: 'Ask the assistant',
      onSend: (v) => { setSent([...sent, v]); setMessage(''); setThinking(true); setTimeout(() => setThinking(false), 3000); },
      busy: thinking, onStop: () => setThinking(false),
      // Keys reach the plugin first; a prevented Enter doesn't send (here: Escape clears the box).
      onKeyDown: (e) => { if (e.key === 'Escape' && message) { e.preventDefault(); setMessage(''); } },
      fieldProps: { title: 'Enter sends, Shift+Enter starts a new line' },
    }));
}

const GROUPS = { buttons: Buttons, fields: Fields, choices: Choices, rows: Rows, status: Status, states: States, text: TextAndData };

/**
 * The gallery, as the showcase's Kit page: every group, or the one its path
 * names (/apps/slot-showcase/kit/fields), since a page frame is at most
 * 2000 px high before it scrolls inside.
 */
export function KitGallery({ group } = {}) {
  const only = group && GROUPS[group] ? [GROUPS[group]] : Object.values(GROUPS);
  return h(Page, null,
    h(PageHeader, { icon: 'color-swatch', title: 'Kit gallery' }),
    h(Section, null, ...only.map((G, i) => h(G, { key: i }))));
}
