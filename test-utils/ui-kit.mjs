// Stand-in for `@plugin-host/ui` in unit tests (vitest aliases the module
// here). The real kit is the webmail's lib/plugin-sandbox/ui-kit, which the
// sandbox hands to plugins at run time; it can't be imported outside the
// webmail. This one renders the same roles, names and states with plain
// elements, so tests find controls the way users do: by role and label.
// ui-kit.test.mjs checks that it exports the same names as the real kit.

import * as React from 'react';

const h = React.createElement;
const cls = (name) => `bk-${name}`;

export const KIT_VERSION = 4;

export function Icon({ name }) {
  return h('span', { 'data-icon': name ?? 'puzzle', 'aria-hidden': 'true' });
}

export function FileIcon({ name = '', folder = false }) {
  return h('span', { 'data-file-icon': folder ? 'folder' : name, 'aria-hidden': 'true' });
}

export function Spinner({ label }) {
  return h('span', { role: 'status', className: cls('spinner') }, label ?? '…');
}

export function Loading({ label }) {
  return h('div', { className: cls('loading') }, h(Spinner, { label }));
}

export const Button = React.forwardRef(function Button({ variant = 'primary', size = 'md', icon, busy = false, disabled, children, type = 'button', ...rest }, ref) {
  return h('button', { ref, type, disabled: disabled || busy, 'aria-busy': busy || undefined, 'data-variant': variant, 'data-size': size, ...rest },
    icon ? h(Icon, { name: icon }) : null, children);
});

export function LinkButton({ icon, children, ...rest }) {
  return h('button', { type: 'button', 'data-variant': 'link', ...rest }, icon ? h(Icon, { name: icon }) : null, children);
}

// Like the real kit: only http and https addresses are links.
export function Link({ href, children }) {
  if (!/^https?:\/\//i.test(String(href))) return h('span', null, children);
  return h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, children);
}

export const Input = React.forwardRef(function Input(props, ref) {
  return h('input', { ref, ...props });
});

export const Textarea = React.forwardRef(function Textarea(props, ref) {
  return h('textarea', { ref, ...props });
});

export function Select({ options, children, onChange, block, ...rest }) {
  void block;
  return h('select', { onChange: (e) => onChange?.(e.target.value, e), ...rest },
    options?.map((o) => h('option', { key: o.value, value: o.value, disabled: o.disabled }, o.label)), children);
}

export function Combobox({
  options = [],
  value,
  onChange,
  placeholder,
  disabled = false,
  block = false,
  multiple = false,
  clearable = true,
  id,
  ariaLabel,
  className,
}) {
  void block;
  void className;
  const autoId = React.useId();
  const inputId = id ?? autoId;
  const listboxId = `${inputId}-listbox`;

  const containerRef = React.useRef(null);
  const inputRef = React.useRef(null);
  const optionRefs = React.useRef([]);

  const [isOpen, setIsOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [isTyping, setIsTyping] = React.useState(false);
  const [highlightedIndex, setHighlightedIndex] = React.useState(-1);

  const selectedValues = React.useMemo(() => {
    if (multiple) {
      return Array.isArray(value) ? value : value ? [value] : [];
    }
    return [];
  }, [multiple, value]);

  const singleValue = React.useMemo(() => {
    if (multiple) return '';
    return typeof value === 'string' ? value : '';
  }, [multiple, value]);

  const selectedOption = React.useMemo(() => {
    if (multiple || !singleValue) return null;
    return options.find((o) => o.value === singleValue) || null;
  }, [multiple, singleValue, options]);

  const selectedOptions = React.useMemo(() => {
    if (!multiple) return [];
    return options.filter((o) => selectedValues.includes(o.value));
  }, [multiple, options, selectedValues]);

  React.useEffect(() => {
    if (!isTyping) {
      if (multiple) {
        setQuery('');
      } else {
        setQuery(selectedOption ? selectedOption.label : '');
      }
    }
  }, [selectedOption, isTyping, multiple]);

  const filteredOptions = React.useMemo(() => {
    if (!isTyping || !query.trim()) return options;
    const q = query.trim().toLowerCase();
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, isTyping, query]);

  React.useEffect(() => {
    if (isOpen) {
      if (multiple) {
        setHighlightedIndex(filteredOptions.length > 0 ? 0 : -1);
      } else {
        const idx = filteredOptions.findIndex((o) => o.value === singleValue);
        setHighlightedIndex(idx >= 0 ? idx : filteredOptions.length > 0 ? 0 : -1);
      }
    } else {
      setHighlightedIndex(-1);
    }
  }, [isOpen]);

  React.useEffect(() => {
    if (isOpen && highlightedIndex >= 0 && optionRefs.current[highlightedIndex]) {
      const el = optionRefs.current[highlightedIndex];
      if (typeof el?.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
    }
  }, [isOpen, highlightedIndex]);

  React.useEffect(() => {
    if (!isOpen) return;
    const onDocMouseDown = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
        setIsTyping(false);
        if (multiple) {
          setQuery('');
        } else {
          setQuery(selectedOption ? selectedOption.label : '');
        }
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [isOpen, selectedOption, multiple]);

  const toggleMultipleOption = (opt) => {
    if (opt.disabled) return;
    const exists = selectedValues.includes(opt.value);
    const next = exists ? selectedValues.filter((v) => v !== opt.value) : [...selectedValues, opt.value];
    onChange?.(next);
    setQuery('');
    setIsTyping(false);
    if (isOpen) {
      inputRef.current?.focus();
    }
  };

  const selectOption = (opt) => {
    if (opt.disabled) return;
    if (multiple) {
      toggleMultipleOption(opt);
    } else {
      onChange?.(opt.value);
      setIsOpen(false);
      setIsTyping(false);
      setQuery(opt.value ? opt.label : '');
      inputRef.current?.focus();
    }
  };

  const handleClear = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (multiple) {
      onChange?.([]);
    } else {
      onChange?.('');
    }
    setQuery('');
    setIsTyping(false);
    setIsOpen(false);
  };

  const handleToggle = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;
    if (isOpen) {
      setIsOpen(false);
      setIsTyping(false);
      if (multiple) {
        setQuery('');
      } else {
        setQuery(selectedOption ? selectedOption.label : '');
      }
    } else {
      setIsOpen(true);
      setIsTyping(false);
      inputRef.current?.focus();
    }
  };

  const handleKeyDown = (e) => {
    if (disabled) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setIsTyping(false);
      } else if (filteredOptions.length > 0) {
        setHighlightedIndex((prev) => (prev + 1 < filteredOptions.length ? prev + 1 : 0));
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setIsTyping(false);
      } else if (filteredOptions.length > 0) {
        setHighlightedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : filteredOptions.length - 1));
      }
    } else if (e.key === 'Enter') {
      if (isOpen && highlightedIndex >= 0 && highlightedIndex < filteredOptions.length) {
        e.preventDefault();
        selectOption(filteredOptions[highlightedIndex]);
      }
    } else if (e.key === 'Escape') {
      if (isOpen) {
        e.preventDefault();
        setIsOpen(false);
        setIsTyping(false);
        if (multiple) {
          setQuery('');
        } else {
          setQuery(selectedOption ? selectedOption.label : '');
        }
      }
    } else if (e.key === 'Tab') {
      if (isOpen) {
        setIsOpen(false);
        setIsTyping(false);
        if (multiple) {
          setQuery('');
        } else {
          setQuery(selectedOption ? selectedOption.label : '');
        }
      }
    } else if (e.key === 'Backspace' && multiple && query === '' && selectedValues.length > 0) {
      const next = selectedValues.slice(0, -1);
      onChange?.(next);
    }
  };

  const hasValue = multiple ? selectedValues.length > 0 : Boolean(singleValue);

  return h('div', { ref: containerRef, className: cls('combobox') },
    h('div', { className: cls('combobox-control') },
      multiple ? selectedOptions.map((opt) => (
        h('span', {
          key: opt.value,
          role: 'checkbox',
          'aria-checked': true,
          'aria-label': opt.label,
          className: cls('combobox-chip'),
        },
          opt.label,
          !disabled ? h('button', {
            type: 'button',
            tabIndex: -1,
            onMouseDown: (e) => {
              e.preventDefault();
              e.stopPropagation();
            },
            onClick: (e) => {
              e.preventDefault();
              e.stopPropagation();
              toggleMultipleOption(opt);
            },
            'aria-label': `Remove ${opt.label}`,
          }, '×') : null,
        )
      )) : null,
      h('input', {
        ref: inputRef,
        id: inputId,
        type: 'text',
        role: 'combobox',
        autoComplete: 'off',
        disabled,
        'aria-expanded': isOpen,
        'aria-controls': listboxId,
        'aria-autocomplete': 'list',
        'aria-label': ariaLabel,
        'aria-activedescendant': isOpen && highlightedIndex >= 0 ? `${listboxId}-opt-${highlightedIndex}` : undefined,
        value: query,
        placeholder: multiple && selectedValues.length > 0 ? '' : placeholder,
        onChange: (e) => {
          setQuery(e.target.value);
          setIsTyping(true);
          if (!isOpen) setIsOpen(true);
        },
        onFocus: () => {
          if (!disabled && !isOpen) {
            setIsOpen(true);
            setIsTyping(false);
          }
        },
        onClick: () => {
          if (!disabled && !isOpen) {
            setIsOpen(true);
            setIsTyping(false);
          }
        },
        onKeyDown: handleKeyDown,
      }),
      clearable && hasValue && !disabled ? h('button', {
        type: 'button',
        tabIndex: -1,
        onMouseDown: (e) => {
          e.preventDefault();
          e.stopPropagation();
        },
        onClick: handleClear,
        'aria-label': 'Clear',
      }, '×') : null,
      h('button', {
        type: 'button',
        tabIndex: -1,
        disabled,
        onMouseDown: (e) => {
          e.preventDefault();
          e.stopPropagation();
        },
        onClick: handleToggle,
        'aria-label': isOpen ? 'Close' : 'Open',
      }, isOpen ? '▴' : '▾'),
    ),
    isOpen ? h('div', {
      id: listboxId,
      role: 'listbox',
      'aria-multiselectable': multiple || undefined,
      'aria-label': ariaLabel ?? placeholder,
      className: cls('combobox-listbox'),
    },
      filteredOptions.length === 0
        ? h('div', { className: cls('combobox-empty') }, 'No results')
        : filteredOptions.map((opt, i) => {
          const isSelected = multiple ? selectedValues.includes(opt.value) : opt.value === singleValue;
          return h('div', {
            key: opt.value,
            ref: (el) => { optionRefs.current[i] = el; },
            id: `${listboxId}-opt-${i}`,
            role: 'option',
            'aria-selected': isSelected,
            'aria-disabled': opt.disabled,
            'data-highlighted': highlightedIndex === i || undefined,
            onMouseDown: (e) => e.preventDefault(),
            onClick: () => selectOption(opt),
            onMouseEnter: () => setHighlightedIndex(i),
          }, opt.label);
        }),
    ) : null,
  );
}

export function Checkbox({ checked, onChange, label, hint, disabled = false, id, ariaLabel }) {
  const autoId = React.useId();
  const boxId = id ?? autoId;
  const box = h('button', { id: boxId, type: 'button', role: 'checkbox', 'aria-checked': checked, 'aria-label': label ? undefined : ariaLabel, disabled, onClick: () => onChange?.(!checked) });
  if (!label) return box;
  return h('div', { className: cls('checkbox') }, box, h('label', { htmlFor: boxId }, label), hint ? h('p', null, hint) : null);
}

export function Switch({ checked, onChange, disabled = false, label, id }) {
  return h('button', { id, type: 'button', role: 'switch', 'aria-checked': checked, 'aria-label': label, disabled, onClick: () => onChange?.(!checked) });
}

export function Segmented({ value, options, onChange, label }) {
  return h('div', { role: 'radiogroup', 'aria-label': label },
    options.map((o) => h('button', { key: o.value, type: 'button', role: 'radio', 'aria-checked': o.value === value, onClick: () => onChange?.(o.value) }, o.label)));
}

export function Field({ label, hint, error, required = false, children }) {
  const autoId = React.useId();
  const only = React.Children.count(children) === 1 && React.isValidElement(children) ? children : null;
  const controlId = only?.props.id ?? autoId;
  return h('div', { className: cls('field') },
    h('label', { htmlFor: only ? controlId : undefined }, label, required ? ' *' : null),
    only && !only.props.id ? React.cloneElement(only, { id: controlId }) : children,
    hint && !error ? h('p', null, hint) : null,
    error ? h('p', { role: 'alert' }, error) : null);
}

export function SearchInput({ value, onChange, placeholder, label }) {
  return h('input', { type: 'search', value, placeholder, 'aria-label': label ?? placeholder, onChange: (e) => onChange(e.target.value) });
}

export function Stack({ children }) { return h('div', { className: cls('stack') }, children); }
export function Row({ children }) { return h('div', { className: cls('row') }, children); }
// inline: part of a line (a span); tone also 'warning'.
export function Text({ children, tone, preLine, inline }) { return h(inline ? 'span' : 'p', { 'data-tone': tone, 'data-pre-line': preLine || undefined }, children); }
export function Heading({ children, level = 3 }) { return h(`h${level}`, null, children); }
export function Divider() { return h('div', { role: 'separator' }); }
export function Page({ children }) { return h('div', { className: cls('page') }, children); }

export function PageHeader({ title, description, actions }) {
  return h('div', { className: cls('page-header') }, h('h1', null, title), description ? h('p', null, description) : null, actions ?? null);
}

export function Section({ title, description, children }) {
  return h('section', null, title ? h('h3', null, title) : null, description ? h('p', null, description) : null, children);
}

export function SettingRow({ label, description, children, htmlFor }) {
  return h('div', { className: cls('setting') }, h('label', { htmlFor }, label), description ? h('p', null, description) : null, children);
}

/** Deprecated in the real kit (drawn flat now); kept for old plugins. */
export function Card({ title, actions, children }) {
  return h('section', { className: cls('card') }, title ? h('h2', null, title) : null, actions ?? null, children);
}

export function Tabs({ value, tabs, onChange, label }) {
  return h('div', { role: 'tablist', 'aria-label': label },
    tabs.map((t) => h('button', { key: t.id, type: 'button', role: 'tab', 'aria-selected': t.id === value, onClick: () => onChange(t.id) }, t.label, t.count !== undefined ? ` ${t.count}` : null)));
}

export function Toolbar({ children }) { return h('div', { role: 'toolbar' }, children); }
export function ToolbarSpacer() { return h('div', null); }

export function ToolbarButton({ icon, label, compact = false, active = false, busy = false, disabled, onClick }) {
  return h('button', { type: 'button', 'aria-label': compact ? label : undefined, 'aria-pressed': active || undefined, disabled: disabled || busy, onClick, 'data-icon': icon },
    compact ? null : label);
}

export function Breadcrumbs({ items, onSelect, label }) {
  return h('nav', { 'aria-label': label }, h('ol', null, items.map((item, i) => h('li', { key: item.id },
    h('button', { type: 'button', 'aria-current': i === items.length - 1 ? 'page' : undefined, onClick: () => onSelect(item.id) }, item.label)))));
}

export function List({ children, label }) {
  return h('div', { role: 'list', 'aria-label': label }, children);
}

export function ListRow({ title, subtitle, meta, icon, fileName, folder = false, selected = false, checked, onCheck, checkLabel, onClick, onDoubleClick, actions, disabled = false }) {
  return h('div', {
    role: 'listitem', 'aria-selected': selected || undefined, 'aria-disabled': disabled || undefined, tabIndex: onClick ? 0 : undefined,
    onClick: disabled ? undefined : onClick, onDoubleClick: disabled ? undefined : onDoubleClick,
    // As the kit: Enter and Space on a focused row click it.
    onKeyDown: onClick && !disabled ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } : undefined,
  },
  // As the kit: a click on the checkbox doesn't click the row.
  checked !== undefined ? h('span', { onClick: (e) => e.stopPropagation() },
    h(Checkbox, { checked, onChange: onCheck, disabled, ariaLabel: checkLabel ?? (typeof title === 'string' ? title : undefined) })) : null,
  // fileName: the Files app's icon for it; a string icon is an icon name (one with a
  // dot is still read as a file name, as kit 4 did); a node is drawn as given.
  fileName !== undefined ? h('span', { 'data-file-icon': fileName })
    : typeof icon === 'string' ? (folder || icon.includes('.') ? h('span', { 'data-file-icon': icon }) : h('span', { 'data-icon': icon }))
    : (icon ?? null),
  h('span', null, title), subtitle ? h('span', null, subtitle) : null,
  ...(meta ?? []).map((m, i) => h('span', { key: i }, m)),
  // As the kit: a click on a row's action doesn't click the row.
  actions ? h('span', { onClick: (e) => e.stopPropagation() }, actions) : null);
}

export function RowAction({ icon, label, onClick }) {
  return h('button', { type: 'button', 'aria-label': label, title: label, onClick, 'data-icon': icon });
}

export function Badge({ tone = 'neutral', icon, children }) { return h('span', { 'data-tone': tone, 'data-icon': icon }, children); }

export function Chip({ leading, label, detail, onClick, onRemove, removeLabel, title }) {
  const body = [leading ? h('span', { key: 'p' }, leading) : null, h('span', { key: 'l' }, label), detail ? h('span', { key: 'd' }, detail) : null];
  if (onClick && !onRemove) return h('button', { type: 'button', title, onClick }, ...body);
  return h('span', { title }, ...body, onRemove ? h('button', { type: 'button', 'aria-label': removeLabel ?? (typeof label === 'string' ? `Remove ${label}` : 'Remove'), onClick: onRemove }) : null);
}

// The real kit puts a (deprecated) eyebrow at the start of the title line.
export function InfoBar({ tone = 'neutral', eyebrow, title, children }) {
  return h('div', { 'data-tone': tone, className: cls('infobar') }, eyebrow || title ? h('div', null, eyebrow ?? null, eyebrow && title ? ' ' : null, title ?? null) : null, children);
}

export function BarButton({ icon, children, onClick, active = false, busy = false, disabled }) {
  return h('button', { type: 'button', onClick, disabled: disabled || busy, 'aria-pressed': active || undefined, 'data-icon': icon }, children);
}

export function Alert({ tone = 'danger', children, action }) {
  return h('div', { role: tone === 'danger' ? 'alert' : 'status', 'data-tone': tone }, children, action ?? null);
}

export function ProgressBar({ value, label }) {
  return h('div', { role: 'progressbar', 'aria-label': label, 'aria-valuenow': value === null ? undefined : Math.round(value * 100) });
}

export function EmptyState({ title, description, actions }) {
  return h('div', { className: cls('empty') }, h('h3', null, title), description ? h('p', null, description) : null, actions ?? null);
}

export function ErrorState({ title, description, onRetry, retryLabel, actions }) {
  return h('div', { role: 'alert', className: cls('error') }, h('h3', null, title), description ? h('p', null, description) : null,
    onRetry ? h('button', { type: 'button', onClick: onRetry }, retryLabel ?? 'Try again') : null, actions ?? null);
}

export function SidebarRow({ leading, label, detail, onClick, title, ariaLabel }) {
  return onClick
    ? h('button', { type: 'button', onClick, title, 'aria-label': ariaLabel }, leading ?? null, label, detail ? h('span', null, detail) : null)
    : h('div', { title }, leading ?? null, label, detail ? h('span', null, detail) : null);
}

export function SidebarEmpty({ children }) { return h('p', null, children); }

export const SlotPropsContext = React.createContext({});
export function useSlotProps() { return React.useContext(SlotPropsContext); }

// Like the real kit outside a host dialog: draws the buttons in place. A test
// can wrap the dialog in SlotPropsContext with setDialogButtons to see what
// the host would get.
export function DialogButtons({ buttons, onClick }) {
  const props = useSlotProps();
  const set = typeof props.setDialogButtons === 'function' ? props.setDialogButtons : null;
  const key = JSON.stringify(buttons);
  React.useEffect(() => { set?.(JSON.parse(key)); }, [key, set]);
  if (set) return null;
  return h('div', { 'data-dialog-buttons': '' }, buttons.map((b) => h(Button, {
    key: b.id, variant: b.variant ?? 'primary', disabled: b.disabled, busy: b.busy, onClick: () => onClick(b.id),
  }, b.label)));
}

export function DiffView({ parts, streaming = false, label }) {
  return h('div', { 'aria-label': label, 'aria-busy': streaming || undefined },
    parts.map((p, i) => (p.type === 'del' ? h('del', { key: i }, p.text) : p.type === 'add' ? h('ins', { key: i }, p.text) : h('span', { key: i }, p.text))));
}

export function Panel({ children }) { return h('div', { className: cls('panel') }, children); }
export function DetailHeading({ children }) { return h('div', null, children); }
export function DetailList({ children }) { return h('dl', null, children); }
export function DetailRow({ label, children }) { return h(React.Fragment, null, h('dt', null, label), h('dd', null, children)); }
export function Table({ columns, rows, summary, label, empty }) {
  return h('table', { 'aria-label': label },
    h('thead', null, h('tr', null, columns.map((c) => h('th', { key: c.key, scope: 'col' }, c.label)))),
    h('tbody', null, rows.length === 0 && empty !== undefined
      ? h('tr', null, h('td', { colSpan: columns.length }, empty))
      : rows.map((row, i) => h('tr', { key: row.key ?? i }, columns.map((c) => h('td', { key: c.key }, row[c.key]))))),
    summary && summary.length > 0 ? h('tfoot', null, summary.map((s, i) => h('tr', { key: i, 'data-strong': s.strong ? 'true' : undefined },
      h('th', { scope: 'row', colSpan: columns.length - 1 }, s.label), h('td', null, s.value)))) : null);
}
export function ColorDot({ color, label }) {
  return h('span', { 'data-color': color, role: label ? 'img' : undefined, 'aria-label': label, 'aria-hidden': label ? undefined : true });
}

// ─── Kit 4 ─────────────────────────────────────────────────────

// The real Menu hands its list to the host in a frame; here it opens in place.
export function Menu({ items, label = 'More', onSelect, text, disabled = false }) {
  const [open, setOpen] = React.useState(false);
  const ids = items.map((it, i) => it.id ?? `i${i}`);
  return h('span', null,
    h('button', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-label': text ? undefined : label, disabled, onClick: () => setOpen(!open) }, text ?? null),
    open ? h('div', { role: 'menu', 'aria-label': label }, items.map((it, i) => {
      const kind = it.kind ?? 'item';
      if (kind === 'separator') return h('div', { key: ids[i], role: 'separator' });
      if (kind === 'header') return h('div', { key: ids[i] }, it.label);
      return h('button', {
        key: ids[i], type: 'button', disabled: it.disabled,
        role: kind === 'radio' ? 'menuitemradio' : kind === 'check' ? 'menuitemcheckbox' : 'menuitem',
        'aria-checked': kind === 'item' ? undefined : it.checked === true,
        onClick: () => { setOpen(false); it.onSelect?.(); onSelect?.(ids[i]); },
      }, it.label);
    })) : null);
}

export function Tooltip({ text, children }) {
  return React.isValidElement(children) ? React.cloneElement(children, { title: text }) : h('span', { title: text }, children);
}

export function Skeleton({ shape = 'lines', lines = 3, label }) {
  return h('div', { 'aria-busy': 'true', 'data-shape': shape, 'data-lines': shape === 'lines' ? lines : undefined },
    h('span', { role: 'status' }, label ?? 'Loading'));
}

export function SectionHeader({ title, detail, actions, foldable = false, open: openProp, defaultOpen = true, onOpenChange, children }) {
  const [own, setOwn] = React.useState(defaultOpen);
  const open = openProp ?? own;
  const toggle = () => { if (openProp === undefined) setOwn(!open); onOpenChange?.(!open); };
  return h('section', null,
    foldable
      ? h('button', { type: 'button', 'aria-expanded': open, onClick: toggle }, title, detail !== undefined && detail !== null ? [' ', detail] : null)
      : h('h3', null, title, detail !== undefined && detail !== null ? [' ', detail] : null),
    actions ?? null,
    children && (!foldable || open) ? h('div', null, children) : null);
}

// Dates and times as the values the real fields hand over: "yyyy-mm-dd" and "HH:mm".
export function DateField({ value, onChange, id, ariaLabel, placeholder, disabled }) {
  const [draft, setDraft] = React.useState(null);
  return h('input', {
    id, type: 'text', 'aria-label': ariaLabel, placeholder, disabled, value: draft ?? value ?? '',
    onChange: (e) => { setDraft(e.target.value); if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) onChange(e.target.value); },
    onBlur: () => setDraft(null),
  });
}

export function TimeField({ value, onChange, id, ariaLabel, placeholder, disabled }) {
  const [draft, setDraft] = React.useState(null);
  return h('input', {
    id, type: 'text', 'aria-label': ariaLabel, placeholder, disabled, value: draft ?? value ?? '',
    onChange: (e) => { setDraft(e.target.value); if (/^\d{2}:\d{2}$/.test(e.target.value)) onChange(e.target.value); },
    onBlur: () => setDraft(null),
  });
}

export function TagInput({ value, onChange, placeholder, label, validate, normalize, disabled, id }) {
  const [draft, setDraft] = React.useState('');
  const [error, setError] = React.useState(null);
  const add = (raw) => {
    const parts = raw.split(/[,;\n]+/).map((p) => (normalize ? normalize(p.trim()) : p.trim())).filter(Boolean);
    const next = [...value];
    for (const p of parts) {
      const problem = validate?.(p);
      if (problem) { setError(problem); return false; }
      if (!next.includes(p)) next.push(p);
    }
    setError(null);
    if (next.length !== value.length) onChange(next);
    return true;
  };
  return h('div', null,
    value.map((v) => h('span', { key: v }, v, disabled ? null : h('button', { type: 'button', 'aria-label': `Remove ${v}`, onClick: () => onChange(value.filter((x) => x !== v)) }))),
    h('input', {
      id, type: 'text', 'aria-label': label, placeholder, disabled, value: draft, 'aria-invalid': error ? true : undefined,
      onChange: (e) => setDraft(e.target.value),
      onKeyDown: (e) => {
        if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); if (add(draft)) setDraft(''); }
        else if (e.key === 'Backspace' && draft === '' && value.length) onChange(value.slice(0, -1));
      },
    }),
    error ? h('p', { role: 'alert' }, error) : null);
}

export function FileButton({ onFiles, accept, multiple = false, children, disabled, busy }) {
  const ref = React.useRef(null);
  return h(React.Fragment, null,
    h('button', { type: 'button', disabled: disabled || busy, onClick: () => ref.current?.click() }, children ?? 'Choose file'),
    h('input', { ref, type: 'file', accept, multiple, hidden: true, onChange: (e) => { const f = Array.from(e.target.files ?? []); if (f.length) onFiles(f); } }));
}

const SWATCH_KEYS = ['red', 'orange', 'amber', 'yellow', 'lime', 'green', 'teal', 'cyan', 'blue', 'indigo', 'purple', 'pink', 'gray'];

export function ColorSwatchPicker({ value, onChange, rows = 'all', label }) {
  const keys = rows === 'base' ? SWATCH_KEYS : [...SWATCH_KEYS.map((k) => `${k}-light`), ...SWATCH_KEYS, ...SWATCH_KEYS.map((k) => `${k}-dark`)];
  return h('div', { role: 'radiogroup', 'aria-label': label },
    keys.map((k) => h('button', { key: k, type: 'button', role: 'radio', 'aria-checked': value === k, 'aria-label': k, 'data-color': k, onClick: () => onChange(k) })));
}

// As the real one: the plugin's onKeyDown first (a prevented Enter doesn't
// send), aria/data/title/id/role from fieldProps on the field, and a Stop
// button in Send's place while busy when onStop is given.
const CHAT_FIELD_ATTR = /^(aria-[a-z]+|data-[\w-]+|title|id|role)$/;
export const ChatInput = React.forwardRef(function ChatInput({ value, onChange, onSend, placeholder, sendLabel = 'Send', busy = false, disabled = false, label, actions, onStop, stopLabel = 'Stop', onKeyDown, onFocus, onBlur, fieldProps }, ref) {
  const send = () => { if (!busy && !disabled && value.trim()) onSend(value); };
  const field = Object.fromEntries(Object.entries(fieldProps ?? {}).filter(([k, v]) => CHAT_FIELD_ATTR.test(k) && v !== undefined));
  return h('div', null,
    h('textarea', { ...field, ref, value, placeholder, disabled, 'aria-label': label, onChange: (e) => onChange(e.target.value), onFocus, onBlur,
      onKeyDown: (e) => {
        onKeyDown?.(e);
        if (e.defaultPrevented) return;
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
      } }),
    actions ?? null,
    busy && onStop
      ? h('button', { type: 'button', 'aria-label': stopLabel, onClick: onStop })
      : h('button', { type: 'button', 'aria-label': sendLabel, disabled: busy || disabled || !value.trim(), onClick: send }));
});

// The real one draws the marks; tests read the text.
export function Markdown({ children, text }) {
  return h('div', { 'data-markdown': '' }, typeof text === 'string' ? text : children);
}
