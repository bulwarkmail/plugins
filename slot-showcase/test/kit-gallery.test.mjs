// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import path from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as kit from '../../test-utils/ui-kit.mjs';
import { KitGallery } from '../src/lib/kit-gallery.js';
import { SURFACES } from '../src/lib/surfaces.js';

afterEach(cleanup);

describe('kit gallery', () => {
  it('is the showcase page "kit"', () => {
    render(React.createElement(SURFACES['app-page'], { pageId: 'kit' }));
    expect(screen.getByRole('heading', { name: 'Kit gallery' })).toBeTruthy();
  });

  it('draws every part of the kit', () => {
    const { container } = render(React.createElement(KitGallery));
    // Each new part of kit 4, by what a user finds.
    expect(screen.getByRole('button', { name: 'List options' }).getAttribute('aria-haspopup')).toBe('menu');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Choose file' })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'Colour' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Ask the assistant' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove example.org' })).toBeTruthy();
    expect(container.querySelector('[data-markdown]').textContent).toContain('short summary');
    expect(screen.getAllByRole('status').some((s) => s.textContent === 'Loading')).toBe(true);
    expect(screen.getByDisplayValue('2026-12-24')).toBeTruthy();
    expect(screen.getByDisplayValue('14:30')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh' }).getAttribute('title')).toBe('Refresh the list');
    // Every group folds.
    const groups = screen.getAllByRole('button', { expanded: true });
    expect(groups.length).toBeGreaterThanOrEqual(7);
  });

  it('uses every export of the kit stand-in', async () => {
    const { readFileSync } = await import('node:fs');
    const text = readFileSync(path.resolve('slot-showcase/src/lib/kit-gallery.js'), 'utf8')
      + readFileSync(path.resolve('slot-showcase/src/lib/surfaces.js'), 'utf8');
    const unused = Object.keys(kit)
      // Card is deprecated (drawn flat): the showcase doesn't present it as a part to use.
      .filter((k) => /^[A-Z]/.test(k) && !['KIT_VERSION', 'SlotPropsContext', 'Card'].includes(k))
      .filter((k) => !new RegExp(`\\b${k}\\b`).test(text));
    expect(unused).toEqual([]);
  });

  it('runs a menu item', () => {
    render(React.createElement(KitGallery));
    fireEvent.click(screen.getByRole('button', { name: 'List options' }));
    expect(screen.getByRole('menuitemradio', { name: 'Newest first' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('menuitem', { name: 'Archive' }).disabled).toBe(true);
  });
});
