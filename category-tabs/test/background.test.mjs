import { describe, expect, it, vi } from 'vitest';
import { fakeApi } from '../../test-utils/fake-api.mjs';
import manifest from '../manifest.json' with { type: 'json' };
import { createBackground } from '../src/lib/background.js';
import { SIEVE_BEGIN, buildSieveSection, defaultConfig, spliceSieveSection } from '../src/lib/rules.js';

/**
 * A fake api with a Sieve server: regenerate runs the plugin's transform
 * over the user's own rules, as the host's filter store does, and keeps the
 * result as the active script. Mail is a map of id to keywords.
 */
function setup({ sieve = true, mail = {}, startWaitMs = 0, retryMs, accountOf = () => 'me' } = {}) {
  const state = { script: 'require ["fileinto"];\nif true { keep; }\n', mail: structuredClone(mail) };
  let bg;
  const api = fakeApi({
    translations: manifest.locales,
    handlers: {
      'sieve.isSupported': async () => sieve,
      'sieve.getActiveScript': async () => ({ id: 's', name: 'bulwark', content: state.script }),
      'sieve.regenerate': async () => {
        if (state.failSieve) throw new Error('upload refused');
        // The host saves what its store holds, loaded or not.
        const own = state.loadFails ? '' : 'require ["fileinto"];\nif true { keep; }\n';
        if (!state.loadFails) bg.hooks.onFiltersLoaded([{ id: 'r1' }]);
        const allowed = bg.hooks.onBeforeFiltersSave({ rules: own ? [{ id: 'r1' }] : [] });
        if (allowed === false) throw new Error('A plugin stopped saving the filters');
        const out = await bg.hooks.onSieveScriptGenerate(own);
        state.script = typeof out === 'string' && out.trim() ? out : own;
      },
      'email.list': async ({ mailboxId }) => (accountOf(mailboxId) ? [{ id: 'x', accountId: accountOf(mailboxId) }] : []),
      'email.query': async ({ keyword, limit }) => {
        const ids = Object.keys(state.mail).filter((id) => state.mail[id][keyword]);
        return { emails: ids.slice(0, limit).map((id) => ({ id })), total: ids.length, position: 0, hasMore: ids.length > limit };
      },
      'email.removeKeyword': async (id, keyword) => { delete state.mail[id][keyword]; },
    },
  });
  bg = createBackground(api, { startWaitMs, retryMs });
  return { api, bg, state };
}

const settle = async (bg) => { await bg.scheduleRefresh(); };

describe('category-tabs background', () => {
  it('registers the default tabs on start', async () => {
    const { api, bg } = setup();
    await bg.activate();
    const [config] = api.calls('tabs.set').at(-1).args;
    expect(config.tabs.map((x) => x.id)).toEqual(['primary', 'social', 'promotions', 'updates']);
  });

  it('follows a change the settings frame saved, without a call from the frame', async () => {
    const { api, bg } = setup();
    await bg.activate();
    const config = defaultConfig();
    config.tabs[1].enabled = false;
    await api.storage.set('config', config);
    await settle(bg);
    expect(api.calls('tabs.set').at(-1).args[0].tabs.map((x) => x.id)).toEqual(['primary', 'promotions', 'updates']);
  });

  it('writes the Sieve section in Sieve mode and takes it out again on the switch back to search', async () => {
    const { api, bg, state } = setup({ mail: { m1: { '$category-social': true }, m2: { '$category-promotions': true, $seen: true }, m3: { $seen: true } } });
    await bg.activate();
    expect(state.script).not.toContain(SIEVE_BEGIN);

    await api.storage.set('config', { ...defaultConfig(), mode: 'sieve' });
    await settle(bg);
    expect(state.script).toContain(SIEVE_BEGIN);
    expect(api.calls('tabs.set').at(-1).args[0].tabs[1]).toMatchObject({ keyword: '$category-social' });

    await api.storage.set('config', { ...defaultConfig(), mode: 'search' });
    await settle(bg);
    expect(state.script).not.toContain(SIEVE_BEGIN);
    // The keywords the filter set come off the mail; other keywords stay.
    await vi.waitFor(() => expect(state.mail).toEqual({ m1: {}, m2: { $seen: true }, m3: { $seen: true } }));
  });

  it('stops taking the keywords off when the user switches back to sorting on arrival', async () => {
    const mail = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`m${i}`, { '$category-social': true }]));
    const { api, bg, state } = setup({ mail });
    await api.storage.set('config', { ...defaultConfig(), mode: 'sieve' });
    await bg.activate();
    // The first page is taken off only once the mode is back.
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const email = { query: api.email.query, removeKeyword: async (...args) => { await held; return remove(...args); } };
    const remove = api.email.removeKeyword;
    Object.defineProperty(api, 'email', { value: email });
    await api.storage.set('config', { ...defaultConfig(), mode: 'search' });
    await vi.waitFor(() => expect(api.calls('email.query')).toHaveLength(1));
    await api.storage.set('config', { ...defaultConfig(), mode: 'sieve' });
    await settle(bg);
    release();
    await vi.waitFor(() => expect(api.storageSnapshot().cleanupKeywords).toBeUndefined());
    expect(Object.values(state.mail).filter((k) => k['$category-social'])).toHaveLength(70);
  });

  it('removes a section left from a switch made while the app was closed', async () => {
    const { api, bg, state } = setup({ mail: { m1: { '$category-social': true, $seen: true } } });
    state.script = spliceSieveSection(state.script, buildSieveSection({ ...defaultConfig(), mode: 'sieve' }, {}));
    await api.storage.set('config', defaultConfig());
    await bg.activate();
    expect(state.script).not.toContain(SIEVE_BEGIN);
    await vi.waitFor(() => expect(state.mail.m1).toEqual({ $seen: true }));
  });

  it('leaves the script alone in search mode when there is no section', async () => {
    const { api, bg } = setup();
    await bg.activate();
    expect(api.calls('sieve.regenerate')).toHaveLength(0);
  });

  it('leaves a section that is up to date as it is', async () => {
    const { api, bg, state } = setup();
    const config = { ...defaultConfig(), mode: 'sieve' };
    state.script = spliceSieveSection(state.script, buildSieveSection(config, {})).replace(/\n/g, '\r\n');
    await api.storage.set('config', config);
    await bg.activate();
    expect(api.calls('sieve.regenerate')).toHaveLength(0);
  });

  it('saves nothing while the filters are not loaded, and tries again later', async () => {
    const { api, bg, state } = setup({ retryMs: [5] });
    await api.storage.set('config', { ...defaultConfig(), mode: 'sieve' });
    const before = state.script;
    state.loadFails = true;
    await bg.activate();
    expect(api.calls('sieve.regenerate')).toHaveLength(1);
    expect(state.script).toBe(before);
    expect(api.calls('toast.error')).toHaveLength(0);
    state.loadFails = false;
    await vi.waitFor(() => expect(state.script).toContain(SIEVE_BEGIN));
    expect(state.script).toContain('if true { keep; }');
  });

  it("holds its save back when the webmail's rules were emptied after the load", async () => {
    const { api, bg } = setup();
    const answers = [];
    await api.storage.set('config', { ...defaultConfig(), mode: 'sieve' });
    const sieve = { ...api.sieve, isSupported: api.sieve.isSupported, getActiveScript: api.sieve.getActiveScript };
    sieve.regenerate = async () => {
      bg.hooks.onFiltersLoaded([{ id: 'r1' }]);
      answers.push(bg.hooks.onBeforeFiltersSave({ rules: [] }));
      throw new Error('stopped');
    };
    Object.defineProperty(api, 'sieve', { value: sieve });
    await bg.activate();
    expect(answers).toEqual([false]);
    // The user's own saves are not the plugin's to stop.
    expect(bg.hooks.onBeforeFiltersSave({ rules: [] })).toBeUndefined();
  });

  it("looks at every save during its write, not only the first", async () => {
    const { api, bg } = setup();
    const answers = [];
    await api.storage.set('config', { ...defaultConfig(), mode: 'sieve' });
    const sieve = { isSupported: api.sieve.isSupported, getActiveScript: api.sieve.getActiveScript };
    sieve.regenerate = async () => {
      bg.hooks.onFiltersLoaded([{ id: 'r1' }]);
      // The user's own save, then the plugin's after the rules were emptied.
      for (const rules of [[{ id: 'r1' }], []]) answers.push(bg.hooks.onBeforeFiltersSave({ rules }));
      throw new Error('stopped');
    };
    Object.defineProperty(api, 'sieve', { value: sieve });
    await bg.activate();
    expect(answers).toEqual([undefined, false]);
  });

  it.each([
    ['keeps a script without readable rules when the webmail hands over an emptied one', 'me'],
    ["puts neither the user's own script nor the section into a team mailbox", 'team'],
  ])('%s', async (_name, accountId) => {
    const { api, bg, state } = setup();
    const config = { ...defaultConfig(), mode: 'sieve' };
    await api.storage.set('config', config);
    state.script = 'require ["fileinto"];\n# By hand\nif address :is "from" "a@b.example" { fileinto "A"; }\n';
    const before = state.script;
    const emptied = '/* @metadata */\n\nrequire ["fileinto"];\n';
    const sieve = { isSupported: api.sieve.isSupported, getActiveScript: api.sieve.getActiveScript };
    sieve.regenerate = async () => {
      // Such a script shows no rules, loaded or not.
      bg.hooks.onFiltersLoaded([]);
      expect(bg.hooks.onBeforeFiltersSave({ rules: [] })).toBeUndefined();
      state.script = await bg.hooks.onSieveScriptGenerate(emptied, { accountId });
    };
    Object.defineProperty(api, 'sieve', { value: sieve });
    await bg.activate();
    if (accountId === 'me') expect(state.script).toBe(spliceSieveSection(before, buildSieveSection(config, {})));
    else expect(state.script ?? emptied).toBe(emptied);
  });

  describe('with a shared mailbox', () => {
    const own = 'require ["fileinto"];\nif true { keep; }\n';
    const sieveMode = { ...defaultConfig(), mode: 'sieve' };
    const accountOf = (mailboxId) => (mailboxId === 'team-inbox' ? 'team' : 'me');

    it("keeps the user's section out of its filters, and takes one out that is there", async () => {
      const { api, bg } = setup();
      await api.storage.set('config', sieveMode);
      await bg.activate();
      const section = buildSieveSection(sieveMode, {});
      expect(await bg.hooks.onSieveScriptGenerate(own, { accountId: 'me' })).toBe(spliceSieveSection(own, section));
      expect(await bg.hooks.onSieveScriptGenerate(own, { accountId: 'team' })).toBeUndefined();
      expect(await bg.hooks.onSieveScriptGenerate(spliceSieveSection(own, section), { accountId: 'team' })).not.toContain(SIEVE_BEGIN);
    });

    it('puts the section nowhere while the own account is not known', async () => {
      const { api, bg, state } = setup({ accountOf: () => '' });
      await api.storage.set('config', sieveMode);
      await bg.activate();
      expect(api.calls('sieve.regenerate')).toHaveLength(0);
      expect(state.script).not.toContain(SIEVE_BEGIN);
      // The webmail then saves the script with the section it had.
      await expect(bg.hooks.onSieveScriptGenerate(own, { accountId: 'team' })).rejects.toThrow();
      await api.storage.set('config', defaultConfig());
      expect(await bg.hooks.onSieveScriptGenerate(own, { accountId: 'team' })).toBeUndefined();
    });

    it('writes again later when the webmail wrote a shared script instead', async () => {
      const { api, bg, state } = setup({ retryMs: [5] });
      await api.storage.set('config', sieveMode);
      const accounts = ['team', 'me'];
      const scripts = {};
      const sieve = { isSupported: api.sieve.isSupported, getActiveScript: api.sieve.getActiveScript };
      sieve.regenerate = async () => {
        const accountId = accounts.shift();
        bg.hooks.onFiltersLoaded([{ id: 'r1' }]);
        bg.hooks.onBeforeFiltersSave({ rules: [{ id: 'r1' }] });
        scripts[accountId] = (await bg.hooks.onSieveScriptGenerate(own, { accountId })) ?? own;
        if (accountId === 'me') state.script = scripts.me;
      };
      Object.defineProperty(api, 'sieve', { value: sieve });
      await bg.activate();
      await vi.waitFor(() => expect(state.script).toContain(SIEVE_BEGIN));
      expect(scripts.team).toBe(own);
    });

    it('sorts its inbox with the search filters, and the own one by keyword again', async () => {
      const { api, bg } = setup({ accountOf });
      await api.storage.set('config', sieveMode);
      await bg.activate();
      const social = () => api.calls('tabs.set').at(-1).args[0].tabs.find((x) => x.id === 'social');
      expect(social()).toMatchObject({ keyword: '$category-social' });
      await bg.hooks.onMailboxChange({ mailboxId: 'team-inbox', role: 'inbox', previousMailboxId: 'inbox' });
      expect(social().keyword).toBeUndefined();
      expect(social().query).toBeTruthy();
      await bg.hooks.onMailboxChange({ mailboxId: 'inbox', role: 'inbox', previousMailboxId: 'team-inbox' });
      expect(social()).toMatchObject({ keyword: '$category-social' });
    });

    it('does not hand over the same tabs again when it sorts by search anyway', async () => {
      const { api, bg } = setup({ accountOf });
      await bg.activate();
      const before = api.calls('tabs.set').length;
      await bg.hooks.onMailboxChange({ mailboxId: 'team-inbox', role: 'inbox', previousMailboxId: 'inbox' });
      expect(api.calls('tabs.set')).toHaveLength(before);
    });
  });

  it('leaves the script alone right after the start', async () => {
    const { api, bg } = setup({ startWaitMs: 60_000 });
    await api.storage.set('config', { ...defaultConfig(), mode: 'sieve' });
    await bg.activate();
    expect(api.calls('tabs.set')).toHaveLength(1);
    expect(api.calls('sieve.getActiveScript')).toHaveLength(0);
    expect(api.calls('sieve.regenerate')).toHaveLength(0);
  });

  it('leaves a section in the script when this browser has no settings', async () => {
    const { api, bg, state } = setup();
    const own = 'require ["fileinto", "imap4flags"];\nif true { keep; }\n';
    const section = buildSieveSection({ ...defaultConfig(), mode: 'sieve' }, { 'a@b.example': 'social' });
    state.script = spliceSieveSection(own, section);
    const before = state.script;
    await bg.activate();
    expect(api.calls('sieve.regenerate')).toHaveLength(0);
    // The host takes the section out before it asks, and saves what comes back.
    expect(await bg.hooks.onSieveScriptGenerate(own)).toBe(before);
    expect(await bg.hooks.onSieveScriptGenerate(own, { accountId: 'me' })).toBe(before);
    expect(await bg.hooks.onSieveScriptGenerate('require ["fileinto"];\n')).toBeUndefined();
    // A team mailbox's script is not the one it was found in.
    expect(await bg.hooks.onSieveScriptGenerate(own, { accountId: 'team' })).toBeUndefined();
    // Settings that arrive from another browser are followed.
    await api.storage.set('config', defaultConfig());
    await settle(bg);
    expect(state.script).not.toContain(SIEVE_BEGIN);
  });

  it('shows the tabs of the account switched to, and leaves its script alone at first', async () => {
    const { api, bg, state } = setup({ startWaitMs: 60_000 });
    await bg.activate();
    // The same storage stands in for the other account's.
    const config = { ...defaultConfig(), mode: 'sieve' };
    config.tabs[1].enabled = false;
    const get = api.storage.get;
    api.storage.get = async (key) => (key === 'config' ? config : get(key));
    await bg.hooks.onAccountSwitch({ accountId: 'b', previousAccountId: 'a' });
    expect(api.calls('tabs.set').at(-1).args[0].tabs.map((x) => x.id)).toEqual(['primary', 'promotions', 'updates']);
    expect(api.calls('sieve.regenerate')).toHaveLength(0);
    expect(state.script).not.toContain(SIEVE_BEGIN);
  });

  it('on uninstall drops the Sieve section and the keywords on mail', async () => {
    const { api, bg, state } = setup({ mail: { m1: { '$category-updates': true } } });
    await api.storage.set('config', { ...defaultConfig(), mode: 'sieve' });
    await bg.activate();
    expect(state.script).toContain(SIEVE_BEGIN);
    await bg.hooks.onUninstall({ reason: 'user' });
    expect(state.script).not.toContain(SIEVE_BEGIN);
    expect(state.mail.m1).toEqual({});
  });

  it('remembers a moved sender and names the tab in the user language', async () => {
    const { api, bg } = setup();
    await bg.activate();
    await bg.hooks.onEmailCategorize({ senders: ['News@Shop.example'], toTabId: 'promotions' });
    expect(api.storageSnapshot().senderOverrides).toEqual({ 'news@shop.example': 'promotions' });
    expect(api.calls('toast.info').at(-1).args[0]).toBe('Mail from News@Shop.example now goes to Promotions.');
  });

  it('says how to fix a Sieve update that failed', async () => {
    const { api, bg, state } = setup();
    await bg.activate();
    state.failSieve = true;
    await bg.syncSieve({ ...defaultConfig(), mode: 'sieve' });
    expect(api.calls('toast.error').at(-1).args[0]).toMatch(/Settings > Filters/);
  });
});
