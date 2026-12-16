import { describe, expect, it } from 'vitest';
import { keepEdges } from '../src/lib/draft.js';

// A proposal replaces text in the composer: the spaces and line breaks
// around the original stay, so the words next to it keep their spacing.
describe('keepEdges', () => {
  it('keeps the original\'s leading and trailing space around the answer', () => {
    expect(keepEdges('\nword ', 'WORD')).toBe('\nWORD ');
    expect(keepEdges('  two words', ' Two Words \n')).toBe('  Two Words');
  });

  it('gives nothing for an empty answer', () => {
    expect(keepEdges(' a ', '   ')).toBe('');
  });
});
