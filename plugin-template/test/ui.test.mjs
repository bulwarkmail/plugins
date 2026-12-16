// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { SlotPropsContext } from '../../test-utils/ui-kit.mjs';
import { makeDialog } from '../src/lib/ui.js';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'plugin-template', 'manifest.json'), 'utf8'));
afterEach(cleanup);

describe('dialog', () => {
  it('hands Cancel and Add to the host footer, Add disabled until a name is typed', async () => {
    const api = fakeApi({ translations: manifest.locales, locale: 'de' });
    const Dialog = makeDialog(React, api);
    const sent = [];
    let result;
    await act(async () => {
      render(React.createElement(SlotPropsContext.Provider, { value: { setDialogButtons: (b) => sent.push(b) } },
        React.createElement(Dialog, { onResult: (v) => { result = v; } })));
    });
    expect(sent.at(-1)).toEqual([
      { id: 'cancel', label: 'Abbrechen', variant: 'secondary' },
      { id: 'add', label: 'Hinzufügen', variant: 'primary', disabled: true },
    ]);
    // No buttons in the dialog body itself.
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByLabelText('Name').getAttribute('placeholder')).toBe('Einkaufsliste');

    await act(async () => { fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Milk ' } }); });
    expect(sent.at(-1)[1].disabled).toBe(false);
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Enter' });
    expect(result).toBe('Milk');
  });
});
