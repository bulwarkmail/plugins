// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { makeNoteEditor, noteOf, withNote, SAVE_DELAY_MS } from '../src/lib/notes.js';

const DIR = path.join(process.cwd(), 'quick-notes');
const manifest = JSON.parse(readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));

afterEach(() => { cleanup(); vi.useRealTimers(); });

function apiWith(handlers = {}, settings = {}) {
  return fakeApi({ id: 'quick-notes', translations: manifest.locales, settings, handlers });
}

describe('the editor', () => {
  it('loads the note into a named textarea in the panel and saves edits after a pause', async () => {
    const api = apiWith();
    await api.storage.set('notes', { m1: { text: 'call back', updatedAt: '2026-10-14T09:00:00.000Z' } });
    const Editor = makeNoteEditor(React, api);
    await act(async () => { render(React.createElement(Editor, { email: { id: 'm1' } })); });
    const box = screen.getByLabelText('Note for this email');
    expect(box.value).toBe('call back');
    expect(document.body.textContent).not.toMatch(/Saved half a second|Quick Notes/);

    vi.useFakeTimers();
    fireEvent.change(box, { target: { value: 'call back tomorrow' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS); });
    vi.useRealTimers();
    expect((await api.storage.get('notes')).m1.text).toBe('call back tomorrow');
    expect(screen.getByText(/^Saved /)).toBeTruthy();
  });

  it('saves every change in the dialog and closes with Done', async () => {
    const api = apiWith();
    const onResult = vi.fn();
    const Editor = makeNoteEditor(React, api);
    await act(async () => { render(React.createElement(Editor, { emailId: 'm1', onResult })); });
    fireEvent.change(screen.getByLabelText('Note for this email'), { target: { value: 'phone note' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect((await api.storage.get('notes')).m1.text).toBe('phone note');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Done' })); });
    expect(onResult).toHaveBeenCalledWith(null);
  });

  it('saves every change at once on a phone, where Back can close the view any moment', async () => {
    const api = apiWith();
    const Editor = makeNoteEditor(React, api);
    await act(async () => { render(React.createElement(Editor, { email: { id: 'm1' }, deviceType: 'mobile' })); });
    fireEvent.change(screen.getByLabelText('Note for this email'), { target: { value: 'from the phone' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect((await api.storage.get('notes')).m1.text).toBe('from the phone');
  });

  it('shows a note written in another frame', async () => {
    const api = apiWith();
    const Editor = makeNoteEditor(React, api);
    await act(async () => { render(React.createElement(Editor, { email: { id: 'm1' } })); });
    await act(async () => { await api.storage.set('notes', withNote({}, 'm1', 'from the dialog', 100)); });
    expect(screen.getByLabelText('Note for this email').value).toBe('from the dialog');
  });

  it('keeps the notes of messages with the same id in two accounts apart', async () => {
    // The panel gets no account for a shared folder opened by itself; the host knows it.
    const api = apiWith({ 'email.get': async (id) => ({ id, accountId: 'team' }) });
    await api.storage.set('notes', { 'own/m1': { text: 'mine', updatedAt: '2026-10-14T09:00:00.000Z' } });
    const Editor = makeNoteEditor(React, api);
    await act(async () => { render(React.createElement(Editor, { email: { id: 'm1' }, deviceType: 'mobile' })); });
    const box = screen.getByLabelText('Note for this email');
    expect(box.value).toBe('');
    fireEvent.change(box, { target: { value: 'for the team' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    const notes = await api.storage.get('notes');
    expect([notes['own/m1'].text, notes['team/m1'].text]).toEqual(['mine', 'for the team']);
  });

  it('shows a note kept under the message id alone and moves it with the next edit', () => {
    const old = { m1: { text: 'old', updatedAt: '2026-01-01' } };
    expect(noteOf(old, 'm1', 'own').text).toBe('old');
    expect(Object.keys(withNote(old, 'own/m1', 'new', 10))).toEqual(['own/m1']);
    expect(withNote(old, 'own/m1', '', 10)).toEqual({});
  });

  it('says when the note could not be saved', async () => {
    const api = apiWith();
    api.storage.set = async () => { throw new Error('Plugin storage is full (1024 KB per account)'); };
    const Editor = makeNoteEditor(React, api);
    await act(async () => { render(React.createElement(Editor, { emailId: 'm1', onResult: () => {} })); });
    fireEvent.change(screen.getByLabelText('Note for this email'), { target: { value: 'x' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(screen.getByText(/storage for plugins is full/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('1024 KB');
  });

  it('keeps an unsaved note open on Done after a save failure and retries when clicked again', async () => {
    const api = apiWith();
    const realSet = api.storage.set;
    let fail = true;
    api.storage.set = async (key, value) => {
      if (fail) throw new Error('Plugin storage is full (1024 KB per account)');
      return realSet(key, value);
    };
    const onResult = vi.fn();
    const Editor = makeNoteEditor(React, api);
    await act(async () => { render(React.createElement(Editor, { emailId: 'm1', onResult })); });
    const box = screen.getByLabelText('Note for this email');
    fireEvent.change(box, { target: { value: 'keep this draft' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    // Another frame changing a different note must not wipe the failed draft.
    box.blur();
    await act(async () => { await realSet('notes', withNote({}, 'other', 'elsewhere', 100)); });
    expect(box.value).toBe('keep this draft');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Done' })); });
    expect(onResult).not.toHaveBeenCalled();

    fail = false;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Done' })); });
    expect(onResult).toHaveBeenCalledWith(null);
    expect((await api.storage.get('notes')).m1.text).toBe('keep this draft');
  });

  it('does not write the previous message note under the next message on rapid switches', async () => {
    const api = apiWith();
    const realSet = api.storage.set;
    const written = [];
    let releaseFirst;
    let writes = 0;
    api.storage.set = async (key, value) => {
      written.push(structuredClone(value));
      if (++writes === 1) await new Promise((resolve) => { releaseFirst = resolve; });
      return realSet(key, value);
    };
    const Editor = makeNoteEditor(React, api);
    let view;
    await act(async () => { view = render(React.createElement(Editor, { email: { id: 'm1' } })); });
    fireEvent.change(screen.getByLabelText('Note for this email'), { target: { value: 'note for A' } });
    // Switch A -> B -> C while A's save is still in flight, without typing on B.
    await act(async () => { view.rerender(React.createElement(Editor, { email: { id: 'm2' } })); });
    await act(async () => { view.rerender(React.createElement(Editor, { email: { id: 'm3' } })); });
    await act(async () => { releaseFirst(); await new Promise((r) => setTimeout(r, 20)); });
    expect(written.some((map) => 'm2' in map)).toBe(false);
    const notes = await api.storage.get('notes');
    expect(notes.m1?.text).toBe('note for A');
    expect(notes.m2).toBeUndefined();
    expect(notes.m3).toBeUndefined();
  });

  it('serializes saves across rapid edits on two messages so neither overwrites the other', async () => {
    const api = apiWith();
    const realSet = api.storage.set;
    let releaseFirst;
    let writes = 0;
    api.storage.set = async (key, value) => {
      if (++writes === 1) await new Promise((resolve) => { releaseFirst = resolve; });
      return realSet(key, value);
    };
    const Editor = makeNoteEditor(React, api);
    let view;
    await act(async () => { view = render(React.createElement(Editor, { email: { id: 'm1' } })); });
    fireEvent.change(screen.getByLabelText('Note for this email'), { target: { value: 'note for A' } });
    await act(async () => { view.rerender(React.createElement(Editor, { email: { id: 'm2' } })); });
    fireEvent.change(screen.getByLabelText('Note for this email'), { target: { value: 'note for B' } });
    await act(async () => { view.rerender(React.createElement(Editor, { email: { id: 'm3' } })); });
    await act(async () => { releaseFirst(); await new Promise((r) => setTimeout(r, 20)); });
    const notes = await api.storage.get('notes');
    expect(notes.m1?.text).toBe('note for A');
    expect(notes.m2?.text).toBe('note for B');
  });

  it('does not overwrite a newer edit when an earlier in-flight save fails', async () => {
    const api = apiWith();
    const realSet = api.storage.set;
    let rejectFirst;
    let writes = 0;
    api.storage.set = async (key, value) => {
      if (++writes === 1) {
        return new Promise((_resolve, reject) => { rejectFirst = reject; });
      }
      return realSet(key, value);
    };
    const Editor = makeNoteEditor(React, api);
    await act(async () => { render(React.createElement(Editor, { emailId: 'm1', onResult: () => {} })); });
    const box = screen.getByLabelText('Note for this email');
    // First edit starts saving and stays in flight.
    fireEvent.change(box, { target: { value: 'older draft' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(writes).toBe(1);
    // User types a newer edit while the first save is still pending; flush queues it as inFlight.
    fireEvent.change(box, { target: { value: 'newer draft' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    // First save now fails transiently; the queued second save succeeds.
    await act(async () => {
      rejectFirst(new Error('transient error'));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect((await api.storage.get('notes')).m1?.text).toBe('newer draft');
    expect(screen.queryByText(/storage for plugins is full/)).toBeNull();
  });

  it('keeps only the newest notes and drops emptied ones', () => {
    const map = { a: { text: 'x', updatedAt: '2026-01-01' }, b: { text: 'y', updatedAt: '2026-02-01' } };
    expect(Object.keys(withNote(map, 'c', 'z', 2, new Date('2026-03-01')))).toEqual(['b', 'c']);
    expect(withNote(map, 'a', '  ', 10)).toEqual({ b: map.b });
  });
});
