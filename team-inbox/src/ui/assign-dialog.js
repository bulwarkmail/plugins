// "Assign to…": the plugin-dialog slot, opened by the background with the
// people it knows (the user, recent assignees, the team mailbox's members
// from the shared names). Typing narrows the list and searches the server's
// directory where the administrator allows it; an address that isn't listed
// can be typed out and is looked up when the dialog closes.
//
// Built from kit parts (a search field and a list): the kit's Combobox only
// filters options it is given, so it can't ask the directory as the user
// types, show an address under a name, or take an address nobody listed.

import { DialogButtons, Icon, Input, List, ListRow, Stack, Text } from '@plugin-host/ui';
import { looksLikeAddress } from '../lib/names.js';

const SEARCH_DELAY_MS = 400;
/** Bulwark answers directory searches from 3 characters. */
const MIN_SEARCH = 3;

export function makeAssignDialog(React, api) {
  const { createElement: h, useEffect, useState } = React;
  const t = (key, vars) => api.i18n.t(key, vars);

  return function AssignDialog(props) {
    const choices = Array.isArray(props.choices) ? props.choices : [];
    const [text, setText] = useState('');
    const [found, setFound] = useState([]);
    const [directoryOff, setDirectoryOff] = useState(false);
    const [picked, setPicked] = useState(null);
    const query = text.trim().toLowerCase();

    useEffect(() => {
      if (query.length < MIN_SEARCH || typeof api.user?.findPeople !== 'function') {
        setFound([]);
        return undefined;
      }
      let live = true;
      const timer = setTimeout(() => {
        api.user.findPeople({ text: query, ...(props.accountId ? { accountId: props.accountId } : {}) }).then((result) => {
          if (!live) return;
          setDirectoryOff(result?.complete === false);
          setFound((result?.people ?? []).filter((p) => p.type !== 'group'));
        }).catch(() => { if (live) setFound([]); });
      }, SEARCH_DELAY_MS);
      return () => { live = false; clearTimeout(timer); };
    }, [query, props.accountId]);

    const close = (value) => props.onResult?.(value);
    const listed = choices.filter((c) => !query || c.name.toLowerCase().includes(query) || c.email.includes(query));
    for (const p of found) {
      if (!listed.some((c) => c.id === p.id)) listed.push({ id: p.id, name: p.name, email: p.email, kind: 'directory' });
    }
    const typed = looksLikeAddress(query) && !listed.some((c) => c.email === query) ? query : null;
    // A pick the narrowed list no longer shows doesn't count.
    const choice = picked && listed.some((c) => c.id === picked.id) ? picked : null;
    // An unknown member's placeholder name isn't handed back as a name.
    const resultOf = (c) => (c.note ? { id: c.id } : { id: c.id, name: c.name, email: c.email });
    const assign = () => {
      if (choice) close(resultOf(choice));
      else if (typed) close({ address: typed });
    };
    const ready = !!choice || !!typed;

    const subtitle = (c) => (c.kind === 'me' ? t('dialog.you') : c.email || c.note || undefined);
    return h(Stack, { gap: 3 },
      h(Input, {
        value: text,
        autoFocus: true,
        'aria-label': t('dialog.search'),
        placeholder: t('dialog.placeholder'),
        onChange: (e) => setText(e.target.value),
        onKeyDown: (e) => {
          if (e.key !== 'Enter') return;
          if (ready) assign();
          else if (listed.length === 1) close(resultOf(listed[0]));
        },
      }),
      directoryOff ? h(Text, { tone: 'muted', size: 'xs' }, t('dialog.no_directory')) : null,
      listed.length > 0
        ? h(List, { label: t('dialog.people') },
          ...listed.map((c) => h(ListRow, {
            key: c.id,
            icon: h(Icon, { name: c.kind === 'me' ? 'user-check' : 'user' }),
            title: c.name,
            subtitle: subtitle(c),
            selected: choice?.id === c.id,
            onClick: () => setPicked(c),
            onDoubleClick: () => close(resultOf(c)),
          })))
        : h(Text, { tone: 'muted' }, t('dialog.empty')),
      ready ? null : h(Text, { tone: 'muted', size: 'xs' }, t('dialog.pick_hint')),
      h(DialogButtons, {
        buttons: [
          { id: 'cancel', label: t('dialog.cancel'), variant: 'secondary' },
          {
            id: 'assign',
            label: !choice && typed ? t('dialog.assign_address', { address: typed }) : t('dialog.assign'),
            variant: 'primary',
            disabled: !ready,
          },
        ],
        onClick: (id) => (id === 'assign' ? assign() : close(null)),
      }));
  };
}
