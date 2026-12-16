// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { ImpersonationBar } from '../src/lib/banner.js';

afterEach(cleanup);

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'impersonation-notice', 'manifest.json'), 'utf8'));
const i18n = (locale = 'en') => fakeApi({ translations: manifest.locales, locale }).i18n;
const props = (extra = {}) => ({ t: i18n().t, mailbox: 'alice@example.org', actorRoleLabel: 'as Platform Admin', returnLabel: '', ...extra });

describe('impersonation banner', () => {
  it('is a compact warning info bar naming the mailbox', () => {
    render(React.createElement(ImpersonationBar, props({ showReturn: false })));
    const bar = document.querySelector('.bk-infobar');
    expect(bar.getAttribute('data-tone')).toBe('warning');
    expect(screen.getByRole('status').textContent).toBe('You are viewing alice@example.org as Platform Admin');
    expect(screen.getByText('alice@example.org').tagName).toBe('STRONG');
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.querySelector('[style]')).toBeNull();
  });

  it('leaves the role out when the administrator set none', () => {
    render(React.createElement(ImpersonationBar, props({ actorRoleLabel: '' })));
    expect(screen.getByRole('status').textContent).toBe('You are viewing alice@example.org');
  });

  it('has a bar button that goes back to the platform, named in the user\'s language unless the admin named it', () => {
    const onReturn = vi.fn();
    render(React.createElement(ImpersonationBar, props({ t: i18n('de').t, showReturn: true, busy: false, onReturn })));
    fireEvent.click(screen.getByRole('button', { name: 'Zurück zur Plattform' }));
    expect(onReturn).toHaveBeenCalledOnce();
    cleanup();
    render(React.createElement(ImpersonationBar, props({ showReturn: true, returnLabel: 'Back to Acme', onReturn })));
    expect(screen.getByRole('button', { name: 'Back to Acme' })).toBeTruthy();
  });

  it('stays one line on a phone: a short sentence and the buttons in one menu', () => {
    const onReturn = vi.fn();
    const onReturnToAccount = vi.fn();
    render(React.createElement(ImpersonationBar, props({ narrow: true, showReturn: true, showReturnToAccount: true, onReturn, onReturnToAccount })));
    const bar = document.querySelector('.bk-infobar');
    expect(bar.firstChild.textContent).toBe('Viewing alice@example.org');
    // One button on the bar: the menu.
    const menu = screen.getByRole('button', { name: 'Session' });
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(menu);
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Return to my account', 'Back to platform']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Return to my account' }));
    expect(onReturnToAccount).toHaveBeenCalledOnce();
  });

  it('has its admin settings in every language, with an example and a check for the address', () => {
    const { returnUrl, returnLabel, actorRoleLabel } = manifest.configSchema;
    expect(returnUrl).toMatchObject({ placeholder: 'https://platform.example.com/admin', pattern: 'https://.+', error: 'config.urlError' });
    for (const field of [returnUrl, returnLabel, actorRoleLabel]) {
      for (const [locale, table] of Object.entries(manifest.locales)) {
        expect(table[field.label], `${locale} ${field.label}`).toBeTruthy();
        expect(table[field.description], `${locale} ${field.description}`).toBeTruthy();
      }
    }
    expect(Object.keys(manifest.configSchema)).toEqual(['returnUrl', 'returnLabel', 'actorRoleLabel']);
    // The settings anyone may read: no admin permission.
    expect(manifest.permissions).not.toContain('admin:config');
  });
});
