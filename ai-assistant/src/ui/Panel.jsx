// The assistant panel: a chat next to the message the user writes
// (composer-sidebar-right) or reads (email-detail-sidebar), and next to
// Calendar, Contacts, Files and Settings (app-side-panel). It works on what
// the user highlights, else on the whole message; quick actions and typed
// requests go into one transcript, where the model's proposals show as a
// marked change with Replace and Insert buttons, and its lookups as steps.
// The frame fills the panel (slots[...].fill), so the input stays at the
// bottom and the transcript scrolls. On a phone the host shows the panel as
// a full-screen view with its own title (hostShowsTitle).
//
// The parts live in ./panel/: the state and logic (useAssistantChat), the
// header, the transcript and its turns, the lookups and actions of an
// answer, and the input with its chips and menus.

import { Button, Row, Skeleton, Stack, Text } from '@plugin-host/ui';
import { useAccountKey, useApi } from './common.jsx';
import { useAssistantChat } from './panel/useAssistantChat.js';
import { Header } from './panel/Header.jsx';
import { Transcript } from './panel/Transcript.jsx';
import { InputBox } from './panel/InputBox.jsx';

export { COMPOSER_ACTIONS, READER_ACTIONS, PASSAGE_ACTIONS, sourceFor, appLabels, contextKey, effectiveSource, lastTopic, taskForAction, partsOf } from './panel/model.js';

const FILL = { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, minWidth: 0 };

/** The panel of the active account: after a switch it starts anew with that account's chat and choices. */
export function AssistantPanel(props) {
  const switches = useAccountKey(useApi(props));
  return <AccountPanel key={switches} {...props} switched={switches > 0} />;
}

function AccountPanel(props) {
  const chat = useAssistantChat(props);
  const { t, mode, loaded, setup, turns } = chat;
  const hostShowsTitle = props.hostShowsTitle === true;

  if (!loaded) {
    // The chat and the setup come from storage in a moment.
    return <div style={{ ...FILL, padding: 16 }}><Skeleton lines={3} label={t('common.loading')} /></div>;
  }
  if (!setup?.endpoint) {
    // One quiet line, and the way to set it up where this user can: a key
    // of their own, or the plugin's page in the admin area.
    const setUp = chat.keyHelp.forSetup();
    return (
      <div style={{ padding: 16 }} data-assistant-panel={mode} data-assistant-off="">
        <Stack gap={2}>
          <Text tone="muted">{t('panel.not_set_up')} {t('panel.not_set_up_hint')}</Text>
          {setUp?.onChange && <Row><Button variant="secondary" size="sm" icon="key" data-change-key onClick={setUp.onChange}>{t('key.set_up')}</Button></Row>}
        </Stack>
      </div>
    );
  }

  return (
    <div style={FILL} data-assistant-panel={mode}>
      <Header api={chat.api} hasTurns={turns.length > 0} onClear={chat.clear} extra={chat.areas.header} hostShowsTitle={hostShowsTitle} />
      {/* An area's view in place of the transcript (a list of old chats), else the chat. */}
      {chat.areas.overlay ?? <Transcript chat={chat} onExample={(text) => { chat.setInput(text); chat.inputRef.current?.focus(); }} />}
      <InputBox chat={chat} composerId={props.composerId} />
    </div>
  );
}
