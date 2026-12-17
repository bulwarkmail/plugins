# Snooze

Put a message aside until a date and time. It comes back to your inbox, unread, when the time has come.

The plugin does the asking and the filing: you pick a time, it gives the message a keyword with that time and moves it into a snooze folder. A job on the mail server moves it back when the time has come. Nothing waits in your browser, so a snoozed message comes back with Bulwark closed, on every device.

- **Snooze…** on a message row (hover button and right-click menu), in the open message's toolbar and in the selection toolbar. Quick choices: this evening, tomorrow, next Monday (not on a Sunday or a Monday, when that is tomorrow or in one week), in one week. Or any date and time. When the plugin's time zone is not the browser's, the dialog names the zone next to the times.
- **Change snooze…** and **Bring back now** on a message that is snoozed.
- A **badge** with the due time on every snoozed row, so the folder reads like a list of what is coming.
- **English and German.** The text follows the language you chose in Bulwark; any other language shows English.

## What you need on the server

A job that moves due mail back. This plugin only sets the keyword; without such a job a snoozed message stays in the folder. Any job works that follows the contract below: it looks at the snooze folder every minute and moves what is due to the Inbox, marks it unread and removes the keyword. The author runs [`jmap-snooze`](https://github.com/tioan/jmap-core), a small Go program for JMAP mail servers (MIT); it follows this contract and also reads the date folders.

The snooze folder has to exist in every account. A job may make it (`jmap-snooze` does); otherwise create it by hand. If it is missing, the plugin says so and changes nothing.

## The contract with the job

A snoozed message is in the snooze folder and carries one keyword with the time it comes back:

```
snooze-20261220t0900      the prefix, the date as YYYYMMDD, the letter t, the time as HHMM
```

- **Always UTC.** The plugin turns the time you picked, in your time zone, into UTC; the job needs to know nothing about zones, and a change of time zone does not move what is snoozed.
- **Lower case.** JMAP keywords are case-insensitive and a server may fold them; read them without regard to case.
- **No `$` in front.** That namespace belongs to IANA.
- **Several keywords:** the latest counts.
- **Coming back** means: into the Inbox, `$seen` off, the snooze keyword off, every other keyword kept.

For mail programs without the plugin, the job also brings back a message that lies in a folder named `YYYY-MM-DD` below the snooze folder, at a fixed hour of that date.

The folder name and the prefix are settings of the administrator (below) and have to be the same in the job.

## Settings

**Administrator** (the plugin's page in the admin dashboard, or `config` of the plugin in the Nix module):

| Setting | Default | What |
| --- | --- | --- |
| Snooze folder | `Snooze` | The folder snoozed mail waits in. A top-level folder, or a path such as `Archive/Snooze`. Compared without regard to case. |
| Keyword prefix | `snooze-` | What the keyword starts with: lower case letters, digits, `.` `_` `-`. Anything else is replaced by the default. |

**Each user** (Settings > Plugins):

| Setting | Default | What |
| --- | --- | --- |
| Time zone | empty | A name such as `Europe/Berlin`. Empty: the zone you set in Bulwark where this version tells it, else the browser's. A name that is not a zone is ignored, and the dialog says so. |
| Morning hour | 8 | The hour of "Tomorrow", "Next Monday" and "In one week". |
| Evening hour | 18 | The hour of "This evening". It is left out once it is over. |

## Permissions, and why

| Permission | Why |
| --- | --- |
| `email:read` | Reads a message's keywords and folders to change its snooze, lists the folders to find the snooze folder and the Inbox, and shows the badge. This covers every message of the account; the plugin only looks at the ones you act on and at the keywords of the rows in view. |
| `email:write` | Sets and removes the snooze keyword and `$seen`, and moves the message. |
| `ui:message-list`, `ui:toolbar` | The buttons: on a row and in the selection toolbar, and in the open message's toolbar. |

The administrator's folder and prefix are read with `api.config.get()`, which needs no permission. It sends nothing anywhere: no network permission, no message text is read.

## Limits

- Messages in your **own mailbox** only. Team and shared mailboxes (Stalwart group accounts) are left out on purpose: a keyword there is the same for every member, and the folder lookup is for your own account.
- Not tried with several logins in Bulwark's merged view: the plugin asks the host for the folders of the account it is working in and has not been checked against more than one.
- A message moved by another program out of the snooze folder is not snoozed any more; its keyword stays until it is changed or removed.
- The badge and "Change snooze" know a message by its keyword. A message filed into a date folder by hand has none; the selection toolbar's "Bring back now" works on it, or move it yourself.

## Languages

English is the original and German is read by its author. Drafts for the other 32 languages of Bulwark are in [`translations-drafts.json`](https://github.com/tioan/bulwark-snooze/blob/main/translations-drafts.json) at the root of [tioan/bulwark-snooze](https://github.com/tioan/bulwark-snooze); no native speaker has read them yet, so they are not shipped. To ship one, move its entry into [`locales.json`](locales.json) and run [`scripts/sync-locales.mjs`](https://github.com/tioan/bulwark-snooze/blob/main/scripts/sync-locales.mjs) from that repository. A language this plugin lacks falls back through the region (`de-CH`, `de`) to English.

## Development

The plugin is bundled by `scripts/build.mjs` of the repository (the script of [bulwarkmail/plugins](https://github.com/bulwarkmail/plugins), so this folder builds there unchanged).

```bash
npm install
npm test                          # unit tests and the whole plugin against a stand-in for the host
node scripts/build.mjs snooze     # snooze/snooze.zip: manifest.json and index.js
node scripts/sync-locales.mjs     # in tioan/bulwark-snooze, after editing snooze/locales.json: copies it into the manifest
```

| Path | What |
| --- | --- |
| `src/index.js` | The plugin: actions, the badge, the dialog slot. |
| `src/lib/keyword.js` | The keyword: writing, reading, the prefix. |
| `src/lib/time.js` | Time zones and the quick choices, with `Intl` only. |
| `src/lib/snooze.js` | Snoozing, changing and bringing back, through the host's api. |
| `src/lib/ui.js` | The dialog. |
| `src/lib/config.js` | Admin settings and user settings. |
| `locales.json` | The translations; `manifest.json` carries a copy. |

The tests run the bundled plugin the way the host does and check that every call it makes is covered by a permission in the manifest and that no permission is unused. They do not replace a run in a real Bulwark.

## Licence

AGPL-3.0-only, like Bulwark and its plugins.
