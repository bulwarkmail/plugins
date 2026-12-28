# Email stats

Counts the messages you open, send and receive, and shows the counts as rows in the mail
sidebar, under "Mail activity".

- Opened and Sent count in every browser where the webmail is open; Received counts mail
  that arrives while a tab is open, each message once.
- The counts stay until you reset them with the button in the section's header.
- Settings: turn counting of opened or sent messages off; that row then goes away.

Needs Bulwark Mail 1.24.0 or later.

## How it works

Everything runs in the plugin's background frame; there is no slot frame.

- `onEmailOpen`, `onAfterEmailSend` and `onNewEmailReceived` add to counters in plugin
  storage. Each count reads, adds and writes, so two open tabs add up. Every open tab hears
  about new mail, so the last 50 messages counted are remembered and not counted again.
- `onAccountSwitch` loads the counts of the account you switch to.
- `api.ui.setSidebarSection` hands the host the rows. The host draws them like Folders and
  Tags and shows the last ones from the first paint of the next page load.
- `api.storage.onChange` brings counts from other tabs in; `api.plugin.onSettingsChange` and
  `api.i18n.onLocaleChange` redraw the rows.
- The reset button arrives as `onAction` with surface `sidebar-rows`; `api.ui.confirm` asks
  first.

## Build

From the repository root: `node scripts/build.mjs email-stats` writes `email-stats.zip`.
Upload it in the admin dashboard under Plugins.
