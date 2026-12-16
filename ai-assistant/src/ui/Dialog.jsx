// The plugin's dialog slot: "Change key" from an error of the chat
// (panel/useKeyHelp.js). The chat itself is a panel everywhere; on a phone
// the host shows it as a full-screen view.

import { KeyDialog } from './KeyDialog.jsx';

export function Dialog(props) {
  return props.keyDialog ? <KeyDialog {...props} /> : null;
}
