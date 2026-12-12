// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { SpamSection } from '../src/index.js';

afterEach(cleanup);

const email = (status) => ({ id: 'm', headers: { 'X-Spam-Status': status } });

describe('spam analysis section', () => {
  it('shows the verdict as a status badge in the theme tone, without colours of its own', () => {
    render(React.createElement(SpamSection, { email: email('Yes, score=9.20 required=5.00'), category: null }));
    const badge = screen.getByText('Spam');
    expect(badge.getAttribute('data-tone')).toBe('danger');
    expect(document.body.textContent).toMatch(/9\.20 \/ 5\.00 threshold/);
    for (const el of document.querySelectorAll('[style]')) {
      expect(el.getAttribute('style')).not.toMatch(/color|background|border|var\(--/);
    }
  });

  it('marks clean mail as success', () => {
    render(React.createElement(SpamSection, { email: email('No, score=0.10 required=5.00'), category: null }));
    expect(screen.getByText('Clean').getAttribute('data-tone')).toBe('success');
  });

  it('shows the AI verdict from X-Spam-AI as written by Stalwart', () => {
    render(React.createElement(SpamSection, { email: { id: 'm', headers: {
      'X-Spam-Score': 'ham, score=2.40',
      'X-Spam-AI': ' transactional; p=0.90; confidence=0.88; model=claude-haiku-4-5;\r\n\t tier=1',
    } }, category: null }));
    expect(screen.getByText('Transactional')).toBeTruthy();
    expect(document.querySelector('[data-icon="brain"]')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/p=|confidence|haiku/);
  });

  it('adds the reason of an X-Spam-AI verdict as its explanation', () => {
    render(React.createElement(SpamSection, { email: { id: 'm', headers: {
      'X-Spam-AI': 'unsolicited_sales; p=0.71; confidence=0.25; model=m; tier=2; uncertain; tier1=legitimate/0.55; reason="Cold pitch,\r\n\t no prior contact"',
    } }, category: null }));
    expect(screen.getByText('Unsolicited sales · Cold pitch, no prior contact')).toBeTruthy();
  });

  it('leaves the verdict to the score, which already counts X-Spam-AI', () => {
    render(React.createElement(SpamSection, { email: { id: 'm', headers: {
      'X-Spam-Status': 'No, score=1.00 required=5.00',
      'X-Spam-AI': 'phishing; p=0.70; confidence=0.60; model=m; tier=1',
    } }, category: null }));
    expect(screen.getByText('Clean').getAttribute('data-tone')).toBe('success');
    expect(screen.getByText('Phishing')).toBeTruthy();
  });

  it('shows no AI verdict for a failed lookup', () => {
    render(React.createElement(SpamSection, { email: { id: 'm', headers: {
      'X-Spam-Score': 'ham, score=0.00',
      'X-Spam-AI': 'error; tier=1; error="Request timed out"',
    } }, category: null }));
    expect(document.body.textContent).not.toMatch(/AI verdict|error/i);
  });

  it('renders nothing without spam headers', () => {
    render(React.createElement(SpamSection, { email: { id: 'm', headers: {} }, category: null }));
    expect(document.body.textContent).toBe('');
  });
});
