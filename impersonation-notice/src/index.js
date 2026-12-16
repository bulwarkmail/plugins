/**
 * Impersonation Notice
 *
 * Renders a persistent top-of-app banner whenever the active session is a
 * Stalwart master-user impersonation. The host says so with the
 * `impersonated` slot prop; a username in Stalwart's impersonation syntax
 * "<target>%<master>" (someone signing in with it themselves) counts too.
 *
 *   - The banner reads the administrator's settings (returnUrl, returnLabel,
 *     actorRoleLabel) with api.config.get, which needs no permission, and
 *     follows their changes with api.config.onChange. Empty labels fall
 *     back to the plugin's translations.
 *   - The "Back to platform" button uses api.ui.openExternalUrl instead of
 *     window.open, and signs out through api.user.logout (auth:emit): the
 *     sandbox cannot call /api/auth/session itself.
 *   - "Return to my account" (Bulwark releases after 1.21.0): when the host passes
 *     `canReturn: true`, the server still holds the session the admin
 *     opened the impersonation from, and api.user.returnToOwnAccount() ends
 *     the impersonation and signs back in to it (or signs out when that
 *     session is gone after all). Both need auth:impersonation-return, an
 *     optional permission, so older hosts install the plugin without it and
 *     never pass the prop. Holding it also tells the host to leave out its
 *     own return strip, as this banner draws the button.
 *   - The username comes from the app-top-banner slot props, which the host
 *     only passes with account:read.
 *   - The strip is the app's info bar (src/lib/banner.js), coloured by the
 *     app's theme. On a phone it says less and folds its buttons into one
 *     menu, so it stays one line.
 *   - Admins set the address and labels on the plugin's admin page, drawn by
 *     the host from configSchema.
 */

const { createElement: h, useEffect, useState } = require('react');
const slotApi = require('@plugin-host');

import { ImpersonationBar } from './lib/banner.js';

/** Below this frame width the banner takes its phone form. */
const NARROW_PX = 600;

function looksLikeImpersonation(username) {
  return typeof username === 'string' && username.includes('%');
}

// Bulwark 1.11.1 and later sign an impersonated session in with the plain
// mailbox, so the username has no '%' any more. Hosts that know about the
// impersonation pass `impersonated: true` next to the username; the '%'
// check stays for older hosts and for people who sign in with the
// master-user syntax themselves.
function isImpersonated(props) {
  return props?.impersonated === true || looksLikeImpersonation(props?.username);
}

function parseImpersonatedMailbox(props) {
  if (!isImpersonated(props)) return null;
  const username = typeof props?.username === 'string' ? props.username : '';
  return username.split('%')[0] || null;
}

function pickString(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : fallback;
}

// ─── Banner slot component ────────────────────────────────────

function ImpersonationBanner(props) {
  const mailbox = parseImpersonatedMailbox(props);
  const canReturnToAccount = props?.canReturn === true;
  const [busy, setBusy] = useState(false);
  const [returningToAccount, setReturningToAccount] = useState(false);
  const [cfg, setCfg] = useState({ returnUrl: '', returnLabel: '', actorRoleLabel: '' });
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < NARROW_PX);

  // The administrator's settings, and every change to them.
  useEffect(() => {
    let cancelled = false;
    const apply = (all) => {
      if (cancelled || !all || typeof all !== 'object') return;
      setCfg({
        returnUrl: pickString(all.returnUrl, ''),
        returnLabel: pickString(all.returnLabel, ''),
        actorRoleLabel: pickString(all.actorRoleLabel, ''),
      });
    };
    Promise.resolve(slotApi.config.get()).then(apply, (err) => slotApi.log.warn('impersonation-notice: could not read the settings', err));
    const off = slotApi.config.onChange(apply);
    return () => { cancelled = true; if (typeof off === 'function') off(); };
  }, []);

  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < NARROW_PX);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  if (!mailbox) return null;

  async function handleReturn() {
    if (busy || returningToAccount) return;
    setBusy(true);
    // Open the platform first, while the click still counts as a user
    // gesture for the new tab, and before signing out tears this banner
    // down along with the rest of the app.
    if (cfg.returnUrl) {
      try {
        await slotApi.ui.openExternalUrl(cfg.returnUrl, '_blank');
      } catch (err) {
        slotApi.log.warn('impersonation-notice: openExternalUrl failed', err);
      }
    }
    try {
      await slotApi.user.logout();
    } catch (err) {
      slotApi.log.warn('impersonation-notice: logout failed', err);
      setBusy(false);
    }
  }

  // The host ends the impersonation and reloads into the admin's own
  // account; nothing about that account comes back here.
  async function handleReturnToAccount() {
    if (returningToAccount || busy) return;
    setReturningToAccount(true);
    try {
      await slotApi.user.returnToOwnAccount();
    } catch (err) {
      slotApi.log.warn('impersonation-notice: returnToOwnAccount failed', err);
      setReturningToAccount(false);
    }
  }

  return h(ImpersonationBar, {
    t: (key, vars) => slotApi.i18n.t(key, vars),
    narrow,
    mailbox,
    actorRoleLabel: cfg.actorRoleLabel,
    returnLabel: cfg.returnLabel,
    showReturn: !!cfg.returnUrl,
    busy,
    onReturn: handleReturn,
    showReturnToAccount: canReturnToAccount,
    returningToAccount,
    onReturnToAccount: handleReturnToAccount,
  });
}

// shouldShow runs in the background iframe. It accepts the host's
// extraProps so it can early-bail before mounting an empty slot iframe.
function shouldShow(extraProps) {
  return parseImpersonatedMailbox(extraProps) !== null;
}

export const slots = {
  'app-top-banner': {
    component: ImpersonationBanner,
    shouldShow,
    order: 50,
    placeholderHeight: 37,
  },
};
