# Inbox Category Tabs

Tabs above the inbox: **Primary**, **Social**, **Promotions** and **Updates**, or tabs of your own, each
with its rules ([issue #656](https://github.com/rathlinus/jmap-webmail/issues/656)).

The webmail draws the tab strip and adds the open tab's filter to the inbox query; this plugin hands it
the tabs, their rules and the senders you moved to a tab.

## Two ways to sort

| | When the inbox opens (default) | When mail arrives |
|---|---|---|
| How | A search per tab, from sender and subject words | A section of your Sieve filter sets a `$category-<tab>` keyword on new mail |
| Mail changed | Never | A keyword on new mail |
| Mailing lists | Not seen (Stalwart's search doesn't index those headers) | Seen (`List-Unsubscribe`, `Precedence: bulk`) |
| Needs | Nothing | A server that runs Sieve filters |

The Sieve section sits between `# BEGIN category-tabs` and `# END category-tabs` and is written again
through the `onSieveScriptGenerate` hook whenever the filters are saved, so your own filter rules stay as
they are. Switching back to sorting when the inbox opens takes the section out and the keywords off the
mail. Removing the plugin does the same. A browser that has no settings for the account yet leaves the
section alone. It goes into your own filter script only: a shared mailbox's script gets none, as it would
show your senders to everyone who manages it and sort their mail. A section an older version put there is
taken out the next time that mailbox's filters are saved. A shared inbox is sorted by the searches in both
modes. The webmail doesn't say which inbox is open when the plugin starts, so one opened then follows
from the first click on a tab or folder. The section is only written while the webmail has the account's filters loaded; otherwise
the plugin tries again later.

## Settings

Settings > Add-ons > Inbox Category Tabs:

- show or hide a tab, rename it, pick its icon and colour, move it up or down
- senders (addresses, domains or words of the sender) and subject words per tab
- mailing lists and bulk mail per tab (when sorting as mail arrives)
- your own tabs
- the senders you moved to a tab, to forget one
- reset to the shipped tabs

Changes save on their own and are kept with the account, so every browser sorts the same way. What doesn't
fit in the synced storage (16 KB) stays in the browser. The settings frame writes plugin storage; the
background part follows through `api.storage.onChange`.

## Build and test

```bash
node scripts/build.mjs category-tabs
npx vitest run category-tabs
```
