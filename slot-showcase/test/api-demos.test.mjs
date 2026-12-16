import { describe, expect, it, vi } from 'vitest';
import { demoConfirm, demoPrompt, demoTranslate, describeContext, listen } from '../src/lib/api-demos.js';

function fakeApi(overrides = {}) {
  return {
    toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
    log: { info: vi.fn() },
    storage: { onChange: vi.fn(), get: vi.fn(), set: vi.fn() },
    config: { onChange: vi.fn() },
    ui: { confirm: vi.fn(async () => ({ confirmed: true, checked: false })), prompt: vi.fn(async () => null) },
    email: { get: vi.fn(async () => ({ text: 'Hallo und guten Tag, wie geht es dir?' })) },
    i18n: { getLocale: () => 'en' },
    ...overrides,
  };
}

describe('slot showcase API demos', () => {
  it('asks a structured confirm', async () => {
    const api = fakeApi();
    await demoConfirm(api);
    const opts = api.ui.confirm.mock.calls[0][0];
    expect(opts.items).toHaveLength(3);
    expect(opts.checkbox.label).toBeTruthy();
    expect(opts.link.url).toMatch(/^https:/);
  });

  it('hands the prompt a validator that refuses the wrong passphrase', async () => {
    const api = fakeApi();
    await demoPrompt(api);
    const { validate } = api.ui.prompt.mock.calls[0][0];
    expect(await validate({ passphrase: 'nope' })).toEqual({ passphrase: expect.any(String) });
    expect(await validate({ passphrase: 'open sesame' })).toBeNull();
  });

  it('says "ask your administrator" when no translation service is set up', async () => {
    const api = fakeApi({ translate: { languages: async () => ({ available: false }), detect: vi.fn(), text: vi.fn() } });
    await demoTranslate(api, { emailId: 'e1' });
    expect(api.toast.info).toHaveBeenCalledWith(expect.stringMatching(/administrator/));
    expect(api.translate.text).not.toHaveBeenCalled();
  });

  it('translates the open message when a service is set up', async () => {
    const api = fakeApi({ translate: {
      languages: async () => ({ available: true }),
      detect: async () => ({ language: 'de' }),
      text: vi.fn(async () => ({ text: 'Hello', from: 'de', to: 'en' })),
    } });
    await demoTranslate(api, { emailId: 'e1' });
    expect(api.translate.text).toHaveBeenCalledWith(expect.objectContaining({ to: 'en' }));
    expect(api.toast.success).toHaveBeenCalled();
  });

  it('listens for storage and config changes where the host has them', () => {
    const api = fakeApi();
    listen(api);
    expect(api.storage.onChange).toHaveBeenCalledWith('clicks', expect.any(Function));
    expect(api.config.onChange).toHaveBeenCalled();
    expect(() => listen(fakeApi({ storage: {}, config: {} }))).not.toThrow();
  });

  it('describes a shortcut context', () => {
    expect(describeContext({ view: 'mail', emailId: 'e1' })).toBe('view: mail, emailId: e1');
  });
});
