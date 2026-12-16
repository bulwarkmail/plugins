// The panel's title row: its name and, once there is a conversation, New
// chat. 56 px high plus its border, like the app's other side panels, and
// the same height with or without the button, so nothing below it jumps.
// Where the host shows the title itself (a phone's full-screen view,
// `hostShowsTitle`), only the buttons remain, at the row's end.

import { Button, Icon, Text } from '@plugin-host/ui';

export const HEADER_HEIGHT = 56;

export function Header({ api, hasTurns, onClear, extra = [], hostShowsTitle = false }) {
  const t = api.i18n.t;
  const buttons = (
    <>
      {/* Buttons of the 2.2 areas (history, ...), then New chat. */}
      {extra.map((b) => (
        <Button key={b.key} variant="ghost" size="icon" icon={b.icon} title={b.label} aria-label={b.label} aria-pressed={b.pressed === undefined ? undefined : !!b.pressed} onClick={b.onClick} />
      ))}
      {/* Hidden, not removed, while there is nothing to clear: the row keeps its shape. */}
      <span style={{ display: 'inline-flex', visibility: hasTurns ? 'visible' : 'hidden' }} aria-hidden={hasTurns ? undefined : 'true'}>
        <Button variant="ghost" size="icon" icon="eraser" title={t('panel.new_chat')} aria-label={t('panel.new_chat')} disabled={!hasTurns} onClick={onClear} />
      </span>
    </>
  );
  if (hostShowsTitle) {
    return (
      <div data-assistant-header="buttons" style={{ display: 'flex', justifyContent: 'flex-end', gap: 4, padding: '4px 8px 0', flexShrink: 0 }}>
        {buttons}
      </div>
    );
  }
  return (
    <div
      data-assistant-header
      style={{
        height: HEADER_HEIGHT, boxSizing: 'content-box', display: 'flex', alignItems: 'center', gap: 8,
        padding: '0 8px 0 16px', borderBottom: '1px solid var(--color-border)', flexShrink: 0,
      }}
    >
      <h2 style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0, margin: 0, font: 'inherit' }}>
        <Icon name="sparkles" size="sm" />
        <Text weight="semibold" truncate>{t('composer.title')}</Text>
      </h2>
      <span style={{ display: 'inline-flex', flexShrink: 0, gap: 4 }}>{buttons}</span>
    </div>
  );
}
