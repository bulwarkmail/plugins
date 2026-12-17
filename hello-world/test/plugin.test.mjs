import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import { loadPlugin } from '../../test-utils/bundle.mjs';

const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'hello-world', 'manifest.json'), 'utf8'));

describe('hello world', () => {
  it('greets in the user\'s language in the log on the first start only, without a toast', async () => {
    const api = fakeApi({ translations: manifest.locales, locale: 'de' });
    const plugin = await loadPlugin('hello-world', api);
    await plugin.activate(api);
    await plugin.activate(api);
    const greetings = api.calls('log.info').filter((c) => /^Hello World ist installiert/.test(c.args[0]));
    expect(greetings).toHaveLength(1);
    expect(api.calls('toast.success')).toHaveLength(0);
    expect(api.calls('toast.info')).toHaveLength(0);
  });

  it('logs through api.log, not the console', async () => {
    const api = fakeApi({ translations: manifest.locales });
    const plugin = await loadPlugin('hello-world', api);
    plugin.hooks.onEmailOpen({ subject: 'Hi' });
    plugin.hooks.onUninstall({ reason: 'user' });
    expect(api.calls('log.info').map((c) => c.args[0])).toEqual(['opened "Hi"', 'removed by the user']);
  });
});
