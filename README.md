# Bulwark plugins

Plugins for the [Bulwark webmail](https://github.com/bulwarkmail/webmail),
with the tools to build and test them:

- one folder per plugin, each with its manifest, source, tests and a built ZIP;
- `scripts/build.mjs`, which bundles and packages a plugin;
- `scripts/gen-docs.mjs`, which refreshes the reference tables in the guide;
- `test-utils/` and `e2e/`, helpers for unit and end-to-end tests;
- `test-env/`, Docker services to test against (Stalwart, Nextcloud,
  Paperless-ngx, Vikunja, mock APIs, Ollama);
- [WRITING_PLUGINS.md](WRITING_PLUGINS.md), the guide for plugin authors, with
  screenshots of every place a plugin can show something in `docs/screenshots/`.

## Plugins

| Plugin | What it does | Permissions |
|---|---|---|
| [ai-assistant](ai-assistant/) | Writes, rewrites, translates and proofreads mail and summarises messages with an OpenAI-compatible service or Anthropic; text is only sent when you click | `email:read` `http:proxy` `admin:config` `ui:email-banner` `ui:composer-toolbar` `ui:settings-section` |
| [auto-tag](auto-tag/) | Tags incoming mail by rules (newsletters, invoices, GitHub notifications, your own) | `email:read` `email:write` |
| [birthdays](birthdays/) | Upcoming birthdays from your contacts in the sidebar, with reminders, a quick greeting and optional calendar events | `contacts:read` `ui:sidebar-widget` `ui:notifications` `compose:open` `calendar:read` `calendar:write` |
| [calendar-agenda](calendar-agenda/) | An agenda of your next events in the sidebar | `calendar:read` `contacts:read` `ui:sidebar-widget` `ui:email-details` `ui:app-top-banner` |
| [category-tabs](category-tabs/) | Gmail-style inbox tabs (Primary, Social, Promotions, Updates) with your own tabs, rules and per-sender overrides | `email:read` `email:write` `ui:message-list-tabs` `ui:settings-section` `filters:read` `filters:write` |
| [email-stats](email-stats/) | Counts the mail you open and send during a session, in the sidebar | `email:read` `ui:sidebar-widget` |
| [email-to-task](email-to-task/) | Turns a message into a task in Bulwark, Vikunja, Todoist or a CalDAV list, with a link back and a due date from the text | `email:read` `email:write` `email:render-takeover` `tasks:read` `tasks:write` `http:proxy` `ui:message-list` `ui:toolbar` `ui:observe` `ui:keyboard` `admin:config` |
| [external-link-warning](external-link-warning/) | Asks before opening links to domains that aren't on a trusted list, and can check links with the company's service or Google Safe Browsing | `http:proxy` |
| [external-mail-warning](external-mail-warning/) | Retired: Bulwark 1.19 does this itself (Organisation > Security). Asks before sending outside your safe domains and marks mail from outside with a notice | `email:read` `email:send` `identity:read` `ui:email-banner` |
| [flights](flights/) | The flights in a mail on a card with a map, times and the live position; no key needed |
| [gravatar](gravatar/) | Sender pictures from Gravatar | `email:read` `http:fetch` |
| [hello-world](hello-world/) | The smallest example: logs app and mail events to the console | `email:read` |
| [immich](immich/) | Attach photos and videos from Immich in the composer and save the ones you receive to Immich | `http:proxy` `admin:config` `email:read` `email:blob-read` `email:blob-write` `ui:composer-toolbar` `ui:settings-section` |
| [impersonation-notice](impersonation-notice/) | A banner while an admin is signed in as another user (Stalwart master user), with a way back | `account:read` `auth:emit` `ui:app-top-banner` `admin:config` |
| [jitsi-meet](jitsi-meet/) | Add a Jitsi meeting in the event form, join it as moderator from the event's details | `calendar:read` `ui:calendar-action` `http:post` |
| [languagetool](languagetool/) | Underlines spelling, grammar and style mistakes while you write, checked by your own LanguageTool server (or the public API, if the admin allows it); never for signed or encrypted mail | `compose:check` `http:proxy` `ui:settings-section` |
| [libravatar](libravatar/) | Sender pictures from Libravatar | `email:read` `http:fetch` |
| [nextcloud](nextcloud/) | Attach files from Nextcloud, send large files as share links, save attachments and messages there, add Talk meetings to events | `http:proxy` `ui:settings-section` `ui:composer-toolbar` `email:read` `email:send` `email:blob-write` `email:blob-read` `ui:toolbar` `ui:app-page` `compose:open` `ui:download-file` `calendar:read` `ui:calendar-action` |
| [outlook-style-headers](outlook-style-headers/) | Outlook-style From / Sent / To / Subject block above quoted replies and forwards | `email:send` |
| [paperless](paperless/) | Send attachments and messages to Paperless-ngx, find documents there and attach them to new mail | `http:proxy` `admin:config` `email:read` `email:blob-read` `email:blob-write` `compose:open` `ui:composer-toolbar` `ui:message-list` `ui:toolbar` `ui:app-page` `ui:settings-section` `ui:notifications` `ui:download-file` |
| [papra](papra/) | Attach documents from Papra in the composer and save attachments and whole messages to Papra | `http:proxy` `admin:config` `email:read` `email:blob-read` `email:blob-write` `ui:composer-toolbar` `ui:toolbar` `ui:settings-section` |
| [plugin-template](plugin-template/) | A starting point for a new plugin | `email:read` `ui:sidebar-widget` |
| [quick-notes](quick-notes/) | A note on any message, shown above it, written in the side panel or a dialog on phones | `email:read` `ui:email-banner` `ui:email-details` `ui:toolbar` |
| [reply-all-guardrail](reply-all-guardrail/) | Asks before a reply-all (or any send) to more recipients than a limit | `email:read` `email:send` `admin:config` |
| [slot-showcase](slot-showcase/) | For plugin authors: a labelled box in every UI slot and a button on every action surface | every `ui:*` permission, plus `account:read` `email:read` `email:send` `compose:open` `calendar:read` `contacts:read` `tasks:read` `files:read` |
| [smime](smime/) | S/MIME signing and encryption, verifying and decrypting, with keys kept in the browser (privileged tier); can save drafts encrypted | `crypto:full` `email:blob-read` `email:blob-write` `email:raw-send` `email:render-takeover` `email:read` `email:send` `smime:read` `ui:composer-toolbar` `ui:email-banner` `ui:settings-section` `app:lifecycle` `account:read` |
| [snooze](snooze/) | Put a message aside until a date and time; a job on the mail server brings it back | `email:read` `email:write` `ui:message-list` `ui:toolbar` `ui:observe` |
| [spam-score](spam-score/) | The spam verdict (clean, suspicious, spam) as a row in the message details, from the spam filter's headers and the sender checks | `email:read` `ui:email-details` |
| [subway-surfers](subway-surfers/) | Subway Runner: a little runner next to the message you write, which plays by itself | `ui:composer-sidebar` |
| [team-inbox](team-inbox/) | Assign messages in team mailboxes to a member and mark them done, with "Assigned to me" and "Open" filters | `email:read` `email:write` `account:read` `directory:read` `ui:message-list` `ui:toolbar` |
| [translate](translate/) | Offers to translate mail in other languages through the translation service the administrator set up, and shows the translation in place of the message | `email:read` `ui:email-banner` `email:render-takeover` `translate` |

What each permission allows is listed in
[WRITING_PLUGINS.md](WRITING_PLUGINS.md#permissions).

## Build

Install the development tools once with `npm ci` (esbuild, JSZip, Vitest,
React Testing Library, jsdom, Playwright). It also installs the dependencies
of plugins that have their own (smime) into `<plugin>/node_modules` from
their lockfile; the build stops with the command to run when those are out
of date, and warns when the installed esbuild isn't the lockfile's, since
either would give a different ZIP. Plugins are written as ES modules in `<plugin>/src/`
and bundled into one CommonJS file with React and the host API left
external. From the repository root:

```
node scripts/build.mjs                  # every plugin
node scripts/build.mjs nextcloud smime  # some plugins
node scripts/build.mjs --check          # fail if a committed ZIP is out of date
```

Each build writes `<plugin>/<plugin>.zip` with `manifest.json` and `index.js`
at its root. That ZIP is what the admin upload and the user upload take.

The extension directory doesn't take the ZIP. It builds each plugin from its
folder alone with `npm ci --ignore-scripts` and `npm run build`, so a
plugin's own package.json needs a build script that works without the rest
of the repository and writes `dist/index.js`. CI checks both:

```
npm run check                           # manifests, versions, lockfiles and publish.json
npm run build:isolated                  # each plugin on its own, as the directory builds it
```

## Test

```
npm test                                # unit tests (Vitest): <plugin>/test/*.test.mjs
npm run test:e2e                        # Playwright: <plugin>/e2e/*.spec.mjs and e2e/*.spec.mjs
./test-env/up.sh                        # or .\test-env\up.ps1: the Docker test services
```

Unit tests import a plugin's logic directly and use
`test-utils/fake-api.mjs` for the `api` object. End-to-end tests need a
running webmail (default `http://localhost:3100`, set `BULWARK_URL`) signed
in to the Stalwart from `test-env`, and the admin password in
`BULWARK_ADMIN_PASSWORD`; they install the plugin's ZIP through the admin
API. See [test-env/README.md](test-env/README.md) for the services, users
and the `PLUGIN_PROXY_PRIVATE_ORIGINS` value the webmail needs to reach them.

## Install

- **Admin:** turn on plugins in the webmail's admin dashboard and upload the
  ZIP under Plugins. Choose whether it is on for everyone or each user turns
  it on in Settings > Plugins.
- **User:** upload the ZIP in Settings > Plugins, if the admin allows it. The
  webmail asks to confirm the plugin's permissions, and may wait for the
  admin to approve it.
- **Development:** start the webmail with `PLUGIN_DEV_DIR` set to this
  repository. It loads every plugin folder from source and rebuilds it on
  each page load.

## Releasing

Plugins reach the [extension directory](https://extensions.bulwarkmail.org)
through a tag `<plugin>@<version>`. The directory builds the plugin from the
tagged commit, and a reviewer approves each version before it is published.

1. Merge the changes into main.
2. Draft the notes and edit them in `<plugin>/CHANGELOG.md`:

   ```
   npm run changelog -- smime                    # or several: smime gravatar
   ```

   This adds the plugin's commits since its last release to the Unreleased
   section, sorted under Breaking, Security, Added, Changed and Fixed, and
   leaves out chore, test, ci, docs, style and build commits. With the GitHub
   CLI signed in, entries get their pull request number, and those from
   outside contributors thank the author. The admins who install the plugin read these notes
   before they update, so say what changes for them. There's no need to
   commit the edits.
3. On main, raise the version, commit and tag:

   ```
   npm run release -- smime 1.4.0                # or smime minor, smime patch
   npm run release -- smime minor gravatar patch # several at once
   ```

   This sets the version in manifest.json, package.json and
   package-lock.json, rebuilds the ZIP, runs the checks, renames the
   Unreleased section to `## 1.4.0 (<date>)`, commits
   `chore: release smime 1.4.0` and tags it `smime@1.4.0`. It pushes nothing.
   With an empty Unreleased section it still releases, with a warning, and
   the version has no notes in the directory.
4. Push main, then each tag it printed on its own. GitHub starts no workflow
   when a push brings more than three tags.

   ```
   git push origin main
   git push origin smime@1.4.0
   ```
5. When the Publish workflow is green, review the version and approve it:

   ```
   npm run directory -- show smime@1.4.0
   npm run directory -- approve smime@1.4.0 --sha256 <hash> --notes "What you checked"
   ```

   `show` prints the checks, the permissions and what changed, and unpacks the
   bundle next to the version before it. Read the code there; `approve` takes
   the hash `show` printed and waits until the version is live. `reject` takes
   the same options. A reviewer can also decide under
   https://extensions.bulwarkmail.org/admin/submissions.

`npm run directory` starts the Official extensions workflow in
bulwarkmail/extensions-directory. It needs only the GitHub CLI, signed in as
the person who allowed it, and works for the plugins of the Bulwark
organization that the Publish workflow submitted. The right runs out after 180
days; a super admin allows it again under
https://extensions.bulwarkmail.org/admin/tokens. The runs are public, so keep
private things out of the notes.

The Publish workflow then checks that the plugin is in publish.json, that the
manifest has the tag's version and that the commit is on main, runs the
plugin's tests and build, and submits it. The job fails when the directory's
build or checks fail. When a submission fails, fix it and release the next
patch version rather than moving the tag. The directory takes the version's
section of CHANGELOG.md as its changelog; a tag without notes gets a warning
on the run but is still submitted.

publish.json lists the folders that are published and the ones that are not,
with the reason. A new plugin goes into one of the two, or CI fails. Before
its first release, once it is on main, reserve its name. This also lets the
Publish workflow submit it:

```
npm run directory -- reserve flights
```

A plugin that uses the UI kit (`@plugin-host/ui`), the composer API or the
other plugin features of webmail 1.15.0 needs `"minAppVersion": "1.15.0"`
or later; the check fails otherwise.

## Writing a plugin

Start from `plugin-template/` or `hello-world/` and read
[WRITING_PLUGINS.md](WRITING_PLUGINS.md). After the webmail's hook or slot
catalogue changed, refresh the tables in the guide:

```
node scripts/gen-docs.mjs               # set BULWARK_WEBMAIL if the webmail isn't in ../jmap-webmail-plugins
```

## License

All plugins in this repository are released under the
[GNU Affero General Public License v3](LICENSE).
