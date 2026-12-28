import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isDoubtful } from '../src/lib/sender-check.js';

const r = (result, more = {}) => ({ result, ...more });

describe('the sender check', () => {
  it.each([
    ['DMARC failed', { spf: r('pass'), dmarc: r('fail') }],
    ['SPF failed', { spf: r('fail') }],
    ['SPF softfails and nothing passes', { spf: r('softfail'), dmarc: r('none') }],
    ['nothing passes and the policy is reject', { spf: r('none'), dmarc: r('none', { policy: 'reject' }) }],
    ['nothing passes and the policy is quarantine', { dmarc: r('none', { policy: 'quarantine' }) }],
    ['a later signature fails and nothing passes', { dkim: r('neutral', { all: [r('neutral'), r('fail')] }) }],
  ])('leaves to the user mail where %s', (_what, auth) => {
    expect(isDoubtful({ auth })).toBe(true);
  });

  it.each([
    ['there are no results', undefined],
    ['DMARC passes', { spf: r('softfail'), dmarc: r('pass') }],
    ['a later signature passes', { spf: r('softfail'), dkim: r('fail', { all: [r('fail'), r('pass')] }) }],
    ['SPF passes', { spf: r('pass'), dkim: r('fail'), dmarc: r('none') }],
    ['nothing has a result', { spf: r('none'), dmarc: r('none', { policy: 'none' }) }],
  ])('passes mail where %s', (_what, auth) => {
    expect(isDoubtful({ auth })).toBe(false);
  });

  it('is the same file in paperless and e-invoice', () => {
    const file = (plugin) => readFileSync(new URL(`../../${plugin}/src/lib/sender-check.js`, import.meta.url), 'utf8');
    expect(file('e-invoice')).toBe(file('paperless'));
  });
});
