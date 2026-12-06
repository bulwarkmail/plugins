// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { allStrings } from '../src/lib/i18n.js';
import { GROUP_FROM, GROUP_LINES, StepsGroup, groupSteps } from '../src/ui/panel/Steps.jsx';

// The "Looked up" box of an answer, with a few lookups and with the many a
// long answer makes.

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const api = fakeApi({ translations: allStrings() });
const t = api.i18n.t;
let serial = 0;
const step = (name, args = {}, more = {}) => ({ id: `s${++serial}`, name, args, status: 'done', result: `result of ${name}`, widget: null, ...more });
const contacts = (name) => ({ type: 'contacts', items: [{ name, email: `${name.toLowerCase()}@example.org` }] });

/** A long answer: 12 mail searches, 10 messages read, 5 calendar checks, 2 contacts, 1 setting. */
function thirty() {
  return [
    ...Array.from({ length: 12 }, (_, i) => step('search_mail', { text: `invoice ${i + 1}` })),
    ...Array.from({ length: 10 }, () => step('read_message', { id: 'M' })),
    ...Array.from({ length: 5 }, (_, i) => step('check_calendar', { from: `2026-12-0${i + 1}`, to: `2026-12-0${i + 1}` })),
    step('find_contact', { query: 'Anna' }, { widget: contacts('Anna') }),
    step('find_contact', { query: 'Bob' }, { widget: contacts('Bob') }),
    step('find_setting', { query: 'signature' }),
  ];
}
const show = (steps, props = {}) => render(React.createElement(StepsGroup, { api, mode: 'reader', replying: true, steps, running: false, onSend: () => {}, onInsert: () => {}, ...props }));
const box = () => document.querySelector('[data-steps]');
const header = () => box().querySelector('button');
const open = async () => { await act(async () => { fireEvent.click(header()); }); };
const texts = (selector) => [...document.querySelectorAll(selector)].map((el) => el.textContent);

describe('the box while the answer is worked on', () => {
  it('shows the count and the lookup under way, in one line without chips', () => {
    const steps = thirty();
    steps[20].status = 'running';
    show(steps, { running: true });
    expect(box().dataset.stepsLive).toBe('true');
    expect(box().querySelector('[data-steps-title]').textContent).toBe('Step 30');
    expect(box().querySelector('[data-steps-current]').textContent).toBe('Read a message from your mail');
    expect(box().querySelector('[data-steps-chips]')).toBeNull();
    expect(header().style.flexWrap).toBe('nowrap');
    // The details stay folded: no row per lookup.
    expect(document.querySelectorAll('[data-step]')).toHaveLength(0);
  });

  it('keeps that line between two rounds, when no lookup runs for a moment', () => {
    const steps = thirty().slice(0, 7);
    const view = show(steps, { running: true });
    const line = () => [box().querySelector('[data-steps-title]').textContent, box().querySelector('[data-steps-current]')?.textContent];
    // All seven are done and the model thinks: still the count and the last lookup, not "Looked up" and chips.
    expect(line()).toEqual(['Step 7', 'Searched your mail for “invoice 7”']);
    const more = [...steps, step('read_message', {}, { status: 'running' })];
    view.rerender(React.createElement(StepsGroup, { api, mode: 'reader', replying: true, steps: more, running: true, onSend: () => {}, onInsert: () => {} }));
    expect(line()).toEqual(['Step 8', 'Read a message from your mail']);
    expect(box().querySelector('[data-steps-chips]')).toBeNull();
  });
});

describe('the folded box of a finished answer', () => {
  it('is one line: "Looked up", a chip for the first kinds with their counts, and the rest as a number', () => {
    show(thirty());
    expect(box().dataset.stepsLive).toBeUndefined();
    expect(box().querySelector('[data-steps-title]').textContent).toBe('Looked up');
    expect(texts('[data-steps-chips] > span')).toEqual(['Mail ×12', 'Message ×10', 'Calendar ×5', '+2']);
    expect(box().querySelector('[data-steps-chips]').style.whiteSpace).toBe('nowrap');
    expect(header().style.flexWrap).toBe('nowrap');
    expect(document.querySelectorAll('[data-step]')).toHaveLength(0);
  });

  it('marks a kind with a failed lookup, and not one that was only stopped', () => {
    show([step('search_mail', { text: 'a' }, { status: 'failed', reason: 'other' }), step('read_message', {}, { status: 'stopped', result: '' })]);
    const tones = [...box().querySelectorAll('[data-steps-chips] [data-tone]')].map((el) => `${el.textContent}:${el.dataset.tone}`);
    expect(tones).toEqual(['Mail:danger', 'Message:neutral']);
  });
});

describe('the opened box', () => {
  it('lists a few lookups one by one, each with what it found', async () => {
    const steps = [step('find_contact', { query: 'Anna' }, { widget: contacts('Anna') }), step('search_mail', { text: 'invoice' }), step('read_message')];
    expect(steps.length).toBeLessThan(GROUP_FROM);
    show(steps);
    await open();
    expect(texts('[data-step] p').filter((x) => !x.startsWith('result of'))).toEqual(expect.arrayContaining(['Looked up “Anna” in your contacts', 'Searched your mail for “invoice”', 'Read a message from your mail']));
    expect(document.querySelectorAll('[data-step]')).toHaveLength(3);
    expect(document.querySelectorAll('[data-step-group]')).toHaveLength(0);
    expect(box().textContent).toContain('anna@example.org');
    expect(box().textContent).toContain('result of search_mail');
  });

  it('groups thirty lookups by kind instead of listing thirty rows', async () => {
    show(thirty());
    await open();
    expect([...document.querySelectorAll('[data-step-group]')].map((el) => `${el.dataset.stepGroup}:${el.dataset.stepGroupCount}`)).toEqual(['Mail:12', 'Message:10', 'Calendar:5', 'Contacts:2', 'Settings:1']);
    // Twelve different searches: the first five and "7 more". Ten messages read: one line.
    const lines = (kind) => [...document.querySelectorAll(`[data-step-group="${kind}"] [data-step]`)].map((el) => el.textContent);
    expect(lines('Mail')).toHaveLength(GROUP_LINES);
    expect(lines('Mail')[0]).toBe('Searched your mail for “invoice 1”');
    expect(document.querySelector('[data-step-group="Mail"] [data-steps-more]').textContent).toBe('7 more');
    expect(lines('Message')).toEqual(['Read a message from your mail ×10']);
    expect(lines('Contacts')).toEqual(['Looked up “Anna” in your contacts', 'Looked up “Bob” in your contacts']);
    expect(document.querySelectorAll('[data-step]').length).toBe(5 + 1 + 5 + 2 + 1);
    // No card and no result text until a line is opened.
    expect(box().textContent).not.toContain('anna@example.org');
    expect(box().textContent).not.toContain('result of');
  });

  it('shows the rest of a group on "more", and what a lookup found when its line is clicked', async () => {
    show(thirty());
    await open();
    await act(async () => { fireEvent.click(document.querySelector('[data-step-group="Mail"] [data-steps-more]')); });
    expect(document.querySelectorAll('[data-step-group="Mail"] [data-step]')).toHaveLength(12);
    expect(document.querySelector('[data-step-group="Mail"] [data-steps-more]')).toBeNull();
    const anna = document.querySelector('[data-step-group="Contacts"] [data-step] button');
    expect(anna.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { fireEvent.click(anna); });
    expect(anna.getAttribute('aria-expanded')).toBe('true');
    expect(box().textContent).toContain('anna@example.org');
    expect(box().textContent).not.toContain('bob@example.org');
    // The ten messages open together.
    await act(async () => { fireEvent.click(document.querySelector('[data-step-group="Message"] [data-step] button')); });
    expect(box().textContent.split('result of read_message').length - 1).toBe(10);
  });

  it('says of a lookup that it failed or was stopped, in the list and in a group', async () => {
    const few = [step('search_mail', { text: 'a' }, { status: 'failed', reason: 'gone' }), step('read_message', {}, { status: 'stopped', result: '' })];
    const view = show(few);
    await open();
    expect(texts('[data-step] p')).toEqual(['Searched your mail for “a” · failed', 'The message isn\'t there any more.', 'Read a message from your mail · stopped']);
    view.unmount();
    const many = [...thirty().slice(0, 4), step('read_message', {}, { status: 'stopped', result: '' }), step('check_calendar', { from: '2026-12-01', to: '2026-12-02' }, { status: 'failed', reason: 'calendar' })];
    show(many);
    await open();
    expect(document.querySelector('[data-step-group="Message"] [data-step]').textContent).toBe('Read a message from your mail · stopped');
    expect(document.querySelector('[data-step-group="Message"] [data-step]').dataset.stepStatus).toBe('stopped');
    expect(document.querySelector('[data-step-group="Calendar"] [data-step]').textContent).toContain('· failed');
  });
});

describe('groupSteps', () => {
  it('keeps the kinds in the order they first came, and the steps behind each line', () => {
    const steps = [step('search_mail', { text: 'a' }), step('read_message'), step('search_mail', { text: 'a' }), step('search_mail', { text: 'b' })];
    const groups = groupSteps(t, steps);
    expect(groups.map((g) => [g.label, g.steps.length, g.lines.map((l) => `${l.text} (${l.steps.length})`)])).toEqual([
      ['Mail', 3, ['Searched your mail for “a” (2)', 'Searched your mail for “b” (1)']],
      ['Message', 1, ['Read a message from your mail (1)']],
    ]);
  });
});
