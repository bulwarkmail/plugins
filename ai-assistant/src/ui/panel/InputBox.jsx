// The input: what the assistant works on (chips), the `/` and `@`
// suggestions while they apply, the language picker of Translate, and the
// kit's chat box with the quick actions menu and Send (Stop while an answer
// comes in). Enter sends, Shift+Enter starts a new line.

import { Button, ChatInput, Row, Select } from '@plugin-host/ui';
import { savePrefs } from '../../lib/assistant.js';
import { COMPOSER_PANEL, READER_PANEL } from '../../lib/background.js';
import { APP_PANEL } from '../../lib/areas/everywhere.js';
import { ActionsMenu, actionLabel, actionsFor, startAction } from './ActionsMenu.jsx';
import { ContextChips } from './ContextChips.jsx';
import { useInputMenu } from './InputMenu.jsx';

export function InputBox({ chat, composerId }) {
  const { api, t, mode, source, email, input, setInput, inputRef, running, target, setTarget, languages, translating, setTranslating } = chat;
  const actions = actionsFor(mode, source, { lookups: chat.lookups });
  const showActions = (actions.length > 0 || chat.areas.quick.length > 0) && !translating;

  // The `/` and `@` menus of the 2.2 areas, above the text field.
  const menu = useInputMenu({ menus: chat.areas.menus, input, setInput, inputRef, idBase: `assistant-menu-${mode}`, t });

  const placeholder = mode === 'reader'
    ? t(source.scope === 'none' ? 'panel.placeholder.none' : 'panel.placeholder.read')
    : source.scope === 'empty' ? t('panel.placeholder.write') : t('panel.placeholder.compose');

  const pick = (action) => {
    if (action === 'translate') return setTranslating({});
    const start = startAction(t, action);
    if (start?.send) return chat.sendText(start.send);
    if (start?.fill) { setInput(start.fill); inputRef.current?.focus(); return undefined; }
    return chat.quick(action);
  };

  const onKeyDown = (e) => {
    if (menu.onKeyDown(e)) return;
    if (e.key === 'Escape' && chat.editing) {
      // Escape stops editing the last message first (chat tools).
      e.preventDefault();
      chat.cancelEdit();
    } else if (e.key === 'Escape' && input) {
      // Prevented, so a panel or view around the chat doesn't close and lose the text.
      e.preventDefault();
    } else if (e.key === 'Escape') {
      // Back to the message; Alt+A or the toolbar button brings the panel back.
      const closing = mode === 'composer' ? api.ui.closePanel?.(COMPOSER_PANEL, { composerId }) : api.ui.closePanel?.(chat.view ? APP_PANEL : READER_PANEL);
      void closing?.catch?.(() => {});
    }
  };

  return (
    <div data-assistant-input="" style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 12px 12px', flexShrink: 0, minWidth: 0 }}>
      {menu.list}
      <ContextChips api={api} source={source} email={email} onRemove={chat.removeContext} onRestore={chat.restoreContext} extra={chat.areas.chips} />
      {translating && (
        <Row wrap={false} gap={1}>
          <Select
            block
            // Starts on an empty entry, so the last language used can be picked too.
            value=""
            autoFocus
            data-translate-to
            onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setTranslating(null); inputRef.current?.focus(); } }}
            aria-label={t('composer.translate_label')}
            options={[
              { value: '', label: `${t('composer.translate_label')}…` },
              ...languages.filter((l) => l.tag === target),
              ...languages.filter((l) => l.tag !== target),
            ].map((l) => ('tag' in l ? { value: l.tag, label: l.label } : l))}
            onChange={(value) => {
              if (!value) return;
              setTarget(value);
              const text = translating.text;
              setTranslating(null);
              void savePrefs(api, { translateTo: value });
              chat.quick('translate', { targetTag: value, ...(text ? { text } : {}) });
            }}
          />
          <Button variant="ghost" size="icon" icon="x" aria-label={t('common.cancel')} title={t('common.cancel')} onClick={() => setTranslating(null)} />
        </Row>
      )}
      <ChatInput
        ref={inputRef}
        value={input}
        onChange={setInput}
        onSend={() => chat.submit()}
        placeholder={placeholder}
        label={t('panel.input_label')}
        sendLabel={t('panel.send')}
        busy={running}
        onStop={chat.stop}
        stopLabel={t('common.stop')}
        onKeyDown={onKeyDown}
        fieldProps={{ ...menu.ariaProps, title: t('panel.enter_hint') }}
        actions={showActions ? (
          <ActionsMenu
            api={api}
            actions={actions}
            extra={chat.areas.quick}
            actionLabel={(action) => actionLabel(t, mode, action)}
            disabled={running}
            onPick={pick}
          />
        ) : null}
      />
    </div>
  );
}
