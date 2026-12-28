// The tab editor under the plugin's page in Settings. Every change is saved
// a moment later to plugin storage; the background picks it up there and
// updates the tabs and the Sieve section. Drawn with the host kit only.

import {
  Button, ColorSwatchPicker, Field, Icon, Input, LinkButton, List, ListRow, Menu, RowAction, Section, SectionHeader,
  Select, SettingRow, Stack, Switch, TagInput, Text,
} from '@plugin-host/ui';
import { BUILT_IN, ICONS, defaultConfig, normalizeConfig, tabLabel } from '../lib/rules.js';
import { ACCOUNT_KEY, accountId, loadOverrides, read, save as store, watch } from '../lib/store.js';

/** Wait after the last change before saving, so typing a name saves once. */
export const SAVE_DELAY_MS = 500;

function slugify(label) {
  return String(label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'tab';
}

export function makeSettings(React, api) {
  const { createElement: h, useEffect, useRef, useState } = React;
  const t = (key, vars) => api.i18n.t(key, vars);

  function IconPicker({ value, onChange, label }) {
    return h(Menu, {
      variant: 'button',
      align: 'start',
      icon: value,
      text: t(`icon.${value}`),
      label,
      items: ICONS.map((name) => ({
        id: name, kind: 'radio', icon: name, label: t(`icon.${name}`), checked: name === value, onSelect: () => onChange(name),
      })),
    });
  }

  function TabEditor({ tab, mode, onChange }) {
    const set = (patch) => onChange({ ...tab, ...patch });
    const fallbackName = BUILT_IN.includes(tab.id) ? t(`tab.${tab.id}`) : t('tab.new_name');
    return h(Stack, { gap: 4 },
      h(Field, { label: t('tab.name') },
        h(Input, {
          value: tab.label,
          maxLength: 40,
          placeholder: fallbackName,
          onChange: (e) => set({ label: e.target.value }),
        })),
      h(Field, { label: t('tab.icon') },
        h('div', null, h(IconPicker, { value: tab.icon, label: t('tab.icon'), onChange: (icon) => set({ icon }) }))),
      h(Field, { label: t('tab.colour') },
        h('div', null,
          h(ColorSwatchPicker, { rows: 'base', value: tab.color || undefined, onChange: (color) => set({ color }), label: t('tab.colour') }),
          tab.color ? h(Button, { variant: 'ghost', size: 'sm', onClick: () => set({ color: '' }) }, t('tab.colour_default')) : null)),
      tab.isDefault
        ? h(Text, { tone: 'muted' }, t('tab.everything_else'))
        : h(React.Fragment, null,
          h(Field, { label: t('tab.senders'), hint: t('tab.senders_hint') },
            h(TagInput, {
              value: tab.senders,
              placeholder: t('tab.senders_placeholder'),
              normalize: (v) => v.trim().toLowerCase(),
              onChange: (senders) => set({ senders }),
            })),
          h(Field, { label: t('tab.subjects'), hint: t('tab.subjects_hint') },
            h(TagInput, {
              value: tab.subjects,
              placeholder: t('tab.subjects_placeholder'),
              normalize: (v) => v.trim(),
              onChange: (subjects) => set({ subjects }),
            })),
          mode === 'sieve'
            ? h(SettingRow, { label: t('tab.bulk'), description: t('tab.bulk_hint') },
              h(Switch, { checked: !!tab.bulkMarkers, label: t('tab.bulk'), onChange: (bulkMarkers) => set({ bulkMarkers }) }))
            : null),
    );
  }

  return function CategoryTabsSettings() {
    const [config, setConfig] = useState(null);
    const [overrides, setOverrides] = useState({});
    const [open, setOpen] = useState(null);
    const [sieve, setSieve] = useState(true);
    const pending = useRef(null);
    const latest = useRef({ config: null, overrides: {} });
    // The account the settings on screen are of.
    const account = useRef(null);

    useEffect(() => {
      let live = true;
      const load = async () => {
        // Drawn as soon as storage answers; the Sieve check follows.
        void api.sieve.isSupported().then((supported) => { if (live) setSieve(!!supported); }, () => { if (live) setSieve(false); });
        // First, so a switch while the rest is read shows below.
        account.current = await accountId(api);
        const [stored, pins] = await Promise.all([read(api, 'config'), loadOverrides(api)]);
        if (!live) return;
        const next = normalizeConfig(stored);
        latest.current = { config: next, overrides: pins };
        setConfig(next);
        setOverrides(pins);
      };
      void load();
      // Another account: its own settings, and a change not saved yet isn't
      // for it. Another tab that switches to this account changes nothing here.
      const stopSwitch = api.storage.onChange(ACCOUNT_KEY, ({ value }) => {
        if (value?.id === account.current) return;
        clearTimeout(pending.current);
        pending.current = null;
        setOpen(null);
        void load();
      });
      // A move in the message list adds a sender while the page is open.
      const stopPins = watch(api, 'senderOverrides', async () => {
        const pins = await loadOverrides(api);
        if (!live) return;
        latest.current = { ...latest.current, overrides: pins };
        setOverrides(pins);
      });
      // Changed in another tab or browser; a change being made here wins.
      const stopConfig = watch(api, 'config', async () => {
        const stored = await read(api, 'config');
        if (!live || !stored || pending.current) return;
        latest.current = { ...latest.current, config: normalizeConfig(stored) };
        setConfig(latest.current.config);
      });
      return () => {
        live = false;
        stopPins();
        stopConfig();
        stopSwitch?.();
      };
    }, []);

    // Saves what is on screen a moment after the last change, and right
    // away when the page goes.
    const flush = async () => {
      if (!pending.current) return;
      clearTimeout(pending.current);
      pending.current = null;
      const { config: shownConfig, overrides: shownOverrides } = latest.current;
      const shownAccount = account.current;
      try {
        // Switched just now: they aren't this account's.
        if (await accountId(api) !== shownAccount) return;
        await store(api, 'config', shownConfig);
        await store(api, 'senderOverrides', shownOverrides);
      } catch {
        api.toast.error(t('error.save'));
      }
    };
    useEffect(() => () => { void flush(); }, []);
    const save = (nextConfig, nextOverrides = latest.current.overrides) => {
      latest.current = { config: nextConfig, overrides: nextOverrides };
      setConfig(nextConfig);
      setOverrides(nextOverrides);
      clearTimeout(pending.current);
      pending.current = setTimeout(() => { void flush(); }, SAVE_DELAY_MS);
    };

    // Read from storage, which takes a moment: nothing is drawn until then,
    // so the page doesn't show a loading line first and then jump.
    if (!config) return null;

    const tabs = config.tabs;
    const updateTab = (index, next) => save({ ...config, tabs: tabs.map((x, i) => (i === index ? next : x)) });
    const move = (index, by) => {
      const to = index + by;
      if (to < 0 || to >= tabs.length) return;
      const next = tabs.slice();
      [next[index], next[to]] = [next[to], next[index]];
      save({ ...config, tabs: next });
    };
    const remove = (index) => {
      const gone = tabs[index];
      const pins = Object.fromEntries(Object.entries(overrides).filter(([, to]) => to !== gone.id));
      save({ ...config, tabs: tabs.filter((_, i) => i !== index) }, pins);
      if (open === gone.id) setOpen(null);
    };
    const addTab = () => {
      let id = slugify(t('tab.new_name'));
      if (BUILT_IN.includes(id)) id = 'tab';
      for (let n = 2; tabs.some((x) => x.id === id); n++) id = `${slugify(t('tab.new_name'))}-${n}`;
      save({ ...config, tabs: [...tabs, { id, label: '', icon: 'tag', color: '', enabled: true, custom: true, senders: [], subjects: [], bulkMarkers: false }] });
      setOpen(id);
    };
    const reset = async () => {
      const ok = await api.ui.confirm({
        title: t('reset.title'),
        message: t('reset.text'),
        confirmLabel: t('reset.confirm'),
        danger: true,
      });
      if (ok === true || ok?.confirmed) {
        save(defaultConfig(), {});
        setOpen(null);
      }
    };

    const modeHint = config.mode === 'sieve'
      ? t('mode.sieve_hint', { primary: tabLabel(tabs.find((x) => x.isDefault) ?? tabs[0], t) })
      : t('mode.search_hint');

    return h(Stack, { gap: 6 },
      h(Section, null,
        h(SettingRow, { label: t('mode.label'), description: sieve ? modeHint : t('mode.no_sieve') },
          h(Select, {
            value: sieve ? config.mode : 'search',
            disabled: !sieve,
            'aria-label': t('mode.label'),
            options: [
              { value: 'search', label: t('mode.search') },
              { value: 'sieve', label: t('mode.sieve') },
            ],
            onChange: (mode) => save({ ...config, mode }),
          }))),

      h(Stack, { gap: 1 },
        ...tabs.map((tab, index) => {
          const name = tabLabel(tab, t);
          const items = [
            { id: 'up', label: t('tab.move_up'), icon: 'arrow-up', disabled: index === 0, onSelect: () => move(index, -1) },
            { id: 'down', label: t('tab.move_down'), icon: 'arrow-down', disabled: index === tabs.length - 1, onSelect: () => move(index, 1) },
            ...(tab.isDefault ? [] : [
              { kind: 'separator' },
              { id: 'remove', label: t('tab.remove'), icon: 'trash', danger: true, onSelect: () => remove(index) },
            ]),
          ];
          return h(SectionHeader, {
            key: tab.id,
            foldable: true,
            open: open === tab.id,
            onOpenChange: (isOpen) => setOpen(isOpen ? tab.id : null),
            title: h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '0.5rem' } }, h(Icon, { name: tab.icon }), name),
            detail: tab.enabled ? undefined : t('tab.hidden'),
            actions: h(React.Fragment, null,
              tab.isDefault ? null : h(Switch, {
                checked: tab.enabled,
                label: t('tab.show', { name }),
                onChange: (enabled) => updateTab(index, { ...tab, enabled }),
              }),
              h(Menu, { variant: 'row', label: t('tab.actions', { name }), items })),
          },
          // Lined up with the tab's name, so the fields read as the tab's own.
          h('div', { style: { paddingInlineStart: '1.25rem', paddingBlock: '0.5rem 1.5rem' } },
            h(TabEditor, { tab, mode: config.mode, onChange: (next) => updateTab(index, next) })));
        }),
        tabs.length < 12
          ? h('div', null, h(Button, { variant: 'secondary', icon: 'plus', onClick: addTab }, t('tabs.add')))
          : null),

      Object.keys(overrides).length > 0
        ? h(Section, { title: t('pins.title'), description: t('pins.hint') },
          h(List, { label: t('pins.title') },
            ...Object.entries(overrides).map(([sender, tabId]) => {
              const target = tabs.find((x) => x.id === tabId);
              return h(ListRow, {
                key: sender,
                title: sender,
                subtitle: t('pins.to', { tab: target ? tabLabel(target, t) : tabId }),
                actions: h(RowAction, {
                  icon: 'trash',
                  label: t('pins.remove', { sender }),
                  onClick: () => {
                    const next = { ...overrides };
                    delete next[sender];
                    save(config, next);
                  },
                }),
              });
            })))
        : null,

      h('div', null, h(LinkButton, { icon: 'refresh', onClick: () => void reset() }, t('reset.button'))),
    );
  };
}
