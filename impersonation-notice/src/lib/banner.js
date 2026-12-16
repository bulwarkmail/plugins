// The banner across the top of the app: the kit's one-line info bar in the
// warning tone. "Return to my account" when the host can take the admin back
// to the account that opened the impersonation, and the platform button when
// the administrator set a platform address. On a narrow screen (a phone) the
// line says less and both buttons go into one menu, so the bar stays one line.

import * as React from 'react';
import { BarButton, InfoBar, Menu } from '@plugin-host/ui';

const h = React.createElement;
const MARK = '\u0000';

/** A translated sentence with the mailbox in bold where its {mailbox} stands. */
function withMailbox(t, key, mailbox, vars = {}) {
  const [before, after = ''] = t(key, { ...vars, mailbox: MARK }).split(MARK);
  return h(React.Fragment, null, before, h('strong', null, mailbox), after);
}

export function ImpersonationBar({
  t, narrow = false, mailbox, actorRoleLabel, returnLabel, showReturn, busy, onReturn,
  showReturnToAccount = false, returningToAccount = false, onReturnToAccount,
}) {
  const accountLabel = t('return.account');
  const platformLabel = returnLabel || t('return.platform');
  const title = narrow
    ? withMailbox(t, 'banner.short', mailbox)
    : actorRoleLabel
      ? withMailbox(t, 'banner.viewingAs', mailbox, { role: actorRoleLabel })
      : withMailbox(t, 'banner.viewing', mailbox);

  let actions = null;
  if (narrow && (showReturnToAccount || showReturn)) {
    actions = h(Menu, {
      label: t('menu.label'),
      variant: 'toolbar',
      items: [
        ...(showReturnToAccount ? [{ id: 'account', label: accountLabel, icon: 'arrow-back-up', disabled: returningToAccount || busy, onSelect: onReturnToAccount }] : []),
        ...(showReturn ? [{ id: 'platform', label: platformLabel, icon: 'arrow-left', disabled: busy || returningToAccount, onSelect: onReturn }] : []),
      ],
    });
  } else {
    actions = [
      showReturnToAccount
        ? h(BarButton, { key: 'account', icon: 'arrow-back-up', busy: returningToAccount, disabled: busy, onClick: onReturnToAccount }, accountLabel)
        : null,
      showReturn ? h(BarButton, { key: 'platform', icon: 'arrow-left', busy, disabled: returningToAccount, onClick: onReturn }, platformLabel) : null,
    ];
  }

  return h('div', { role: 'status', 'aria-live': 'polite' },
    h(InfoBar, { compact: true, tone: 'warning', icon: 'spy', title }, actions));
}
