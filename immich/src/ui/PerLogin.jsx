import { Fragment, useEffect, useRef, useState } from 'react';
import { startLogin, t } from './host.js';
import { onOtherLogin } from '../lib/login.js';

/**
 * Draws `render()` for one mail account. When another one becomes active a
 * page starts anew, so nothing on screen carries over. A dialog is about the
 * account it was opened for (`login`, from its props): it says so and closes
 * with `onClose`.
 */
export function PerLogin({ login, onClose, render }) {
  const [now, setNow] = useState(() => ({ turn: 0, api: startLogin(login) }));
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => onOtherLogin(now.api, () => {
    if (!latest.current) {
      setNow({ turn: now.turn + 1, api: startLogin() });
      return;
    }
    now.api.toast.error(t('error.switched'));
    latest.current();
  }), [now]);
  return <Fragment key={now.turn}>{render()}</Fragment>;
}
