// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { cleanup, render } from '@testing-library/react';
import { Markdown, parseBlocks, prepareMarkdown, stripMarkdown } from '../src/ui/Markdown.jsx';

// The answers' Markdown: drawn by the kit, never as HTML.

afterEach(cleanup);

describe('parseBlocks', () => {
  it('finds headings, lists, quotes, code, tables and paragraphs', () => {
    const blocks = parseBlocks('## Busy\n- Lernblock 12:30\n- Abends\n\n1. one\n2. two\n\n> quoted\n\n```\ncode here\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\nPlain text\nsecond line');
    expect(blocks.map((b) => b.kind)).toEqual(['h', 'ul', 'ol', 'quote', 'code', 'table', 'p']);
    expect(blocks[1].items).toEqual(['Lernblock 12:30', 'Abends']);
    expect(blocks[4].text).toBe('code here');
    expect(blocks[5]).toMatchObject({ columns: ['A', 'B'], rows: [['1', '2']] });
    expect(blocks[6].lines).toEqual(['Plain text', 'second line']);
  });
});

describe('Markdown', () => {
  it('hands the answer to the kit, which never draws HTML', () => {
    render(React.createElement(Markdown, { text: '**Busy** at `12:30` <img src=x onerror=alert(1)>' }));
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('[data-markdown]').textContent).toBe('**Busy** at `12:30` <img src=x onerror=alert(1)>');
  });

  it('turns a table into a list the kit can draw, each cell named by its column', () => {
    expect(prepareMarkdown('Free slots:\n\n| Day | Time |\n|---|---|\n| Sat | 10:00 |\n| Sun | |\n\nDone.'))
      .toBe('Free slots:\n\n- Day: Sat; Time: 10:00\n- Day: Sun\n\nDone.');
  });
});

describe('stripMarkdown', () => {
  it('leaves readable plain text for the clipboard and the message', () => {
    expect(stripMarkdown('**Busy**\n- a `b`\n- c\n\nSee [x](https://e.org)')).toBe('Busy\n\n- a b\n- c\n\nSee x (https://e.org)');
  });
});
