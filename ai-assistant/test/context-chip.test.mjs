// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { AssistantPanel } from '../src/ui/Panel.jsx';
import { ContextChip } from '../src/ui/panel/ContextChips.jsx';
import { ActionsMenu } from '../src/ui/panel/ActionsMenu.jsx';
import { allStrings } from '../src/lib/i18n.js';

// What the assistant works on, as the kit's chips above the input, and the
// quick actions as the kit's menu next to Send. The kit cuts a long chip
// label with an ellipsis and the host draws the menu's list outside the
// frame, so neither runs past a narrow panel.

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const EMAIL = { id: 'M1', subject: 'Lunch on Friday with the whole team?', receivedAt: '2026-10-12T09:00:00Z', from: [{ name: 'Carol', email: 'carol@example.org' }], text: 'Shall we?' };

describe('the context chip', () => {
  it('names itself in full and has its remove button at all times', () => {
    const onRemove = vi.fn();
    render(React.createElement(ContextChip, { icon: 'mail', label: 'This message', detail: 'Lunch on Fri…', title: EMAIL.subject, removeLabel: 'Remove from context', onRemove }));
    const chip = screen.getByRole('group', { name: `This message: ${EMAIL.subject}` });
    fireEvent.click(within(chip).getByRole('button', { name: 'Remove from context' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('is a button that brings a removed message back', () => {
    const onClick = vi.fn();
    render(React.createElement(ContextChip, { icon: 'plus', label: 'Add “Lunch on Friday”', title: EMAIL.subject, add: true, onClick }));
    fireEvent.click(screen.getByRole('button', { name: /Add “Lunch on Friday”/ }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-context-chip="add"]')).toBeTruthy();
  });
});

describe('the chips in the panel', () => {
  it('show above the input and leave the message out after a click on the remove button', async () => {
    const api = fakeApi({ translations: allStrings(), handlers: { 'admin.getAllConfig': async () => ({ anthropicBaseUrl: 'http://localhost:18099/anthropic/v1' }) } });
    await act(async () => { render(React.createElement(AssistantPanel, { api, email: EMAIL, selection: { text: '' }, focusRequest: 0 })); });
    await screen.findByRole('textbox', { name: 'Message to the assistant' });
    const chip = screen.getByRole('group', { name: /^This message: Lunch on Friday/ });
    await act(async () => { fireEvent.click(within(chip).getByRole('button', { name: 'Remove from context' })); });
    expect(screen.queryByRole('group', { name: /^This message:/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Lunch on Friday/ })).toBeTruthy();
  });
});

describe('the Actions menu', () => {
  it('is the kit\'s menu: the quick actions, a line, then the areas\' entries, each running once', async () => {
    const api = fakeApi({ translations: allStrings() });
    const onPick = vi.fn();
    const run = vi.fn();
    render(React.createElement(ActionsMenu, {
      api, actions: ['summary', 'replies'], extra: [{ id: 'brief', label: 'Catch me up', icon: 'news', run }],
      actionLabel: (a) => ({ summary: 'Summarize', replies: 'Reply ideas' }[a]), onPick,
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Summarize', 'Reply ideas', 'Catch me up']);
    expect(screen.getByRole('menu').querySelectorAll('[role="separator"]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reply ideas' }));
    expect(onPick).toHaveBeenCalledWith('replies');
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Catch me up' }));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('is off while an answer comes in', () => {
    render(React.createElement(ActionsMenu, { api: fakeApi({ translations: allStrings() }), actions: ['summary'], actionLabel: () => 'Summarize', onPick: () => {}, disabled: true }));
    expect(screen.getByRole('button', { name: 'Actions' }).disabled).toBe(true);
  });
});
