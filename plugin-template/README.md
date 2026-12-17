# Plugin template

Starter for a Bulwark Mail plugin. It adds a section to the mail sidebar where the user keeps a
list of items: add one from the section's + button or the command palette (Ctrl+K), click one to
remove it. Copy the folder, then change `id`, `name`, `author` and `description` in
`manifest.json` and `name` in `package.json`.

Needs Bulwark Mail 1.24.0 or later.

## What the template shows

Let the host draw what it can. Host-drawn parts show with the surrounding UI from the first paint,
follow theme, dark mode, language, right-to-left and phones like the app's own, and cost no frame:

- The sidebar section is rows (`api.ui.setSidebarSection`): title, rows, header buttons and an
  empty line. The host draws them like Folders and Tags, in the drawer on phones, and shows the
  last ones at the next page load before the plugin has started. Clicks arrive as `onAction` with
  surface `sidebar-rows`.
- The command palette entry is declared with `api.ui.setActions`.
- Removing asks with `api.ui.confirm`, which is a sheet on phones.

A frame only where the content needs real layout: here the "Add item" dialog
(`api.ui.openDialog` with the `plugin-dialog` slot, `src/lib/ui.js`). Draw frames with the app's
UI kit, `@plugin-host/ui`: `Field`, `Input` with a placeholder, and `DialogButtons`, which puts
Cancel and Add in the host's footer. The frame has CSS for kit components only: no stylesheets,
colours or icons of your own. On a phone the host shows the dialog as a sheet.

The rest:

- `api.storage.onChange`, `api.plugin.onSettingsChange` and `api.i18n.onLocaleChange` redraw the
  section when something changes, in any tab. No polling.
- `onUninstall` runs before the user removes the plugin. The host deletes the plugin's storage and
  settings itself; remove there what the plugin put elsewhere (calendar events, keywords, tokens on
  other servers).
- Settings are declared in `settingsSchema` and drawn by the host. Don't add an on/off setting: the
  host has a switch for that.
- Every string is in `locales` (English and German here) and read with `api.i18n.t()`.

## Build and test

From the repository root:

```sh
node scripts/build.mjs plugin-template      # writes plugin-template/plugin-template.zip
npx vitest run plugin-template              # unit tests with a fake api and a stand-in kit
```

Upload the zip in the admin dashboard under Plugins, or as a user under Settings > Add-ons.

## Notes

- React and the UI kit come from the host; leave them out of the bundle.
- Every hook and slot needs its permission in `manifest.json`, or the host skips it.
- A plugin that fails three times in a minute is turned off.
- Hook handlers can run before `activate()` has finished: set up what they need first.
- A slot frame may be reused for the next message. It mounts again with fresh React state, but
  module-level variables keep their values. A kept frame that isn't shown gets no `api` answers
  until it is shown again, and slot code may start at idle before anything shows.
- Draw a frame's final content at once from what you kept in `api.storage`, or declare
  `placeholderHeight` for its slot, so nothing jumps when it comes.
- Actions take `primary` (the main one, the last to fold into More) and `static` (drawn from the
  last start before the plugin is up).
- On phones, `api.ui.openPanel`, `togglePanel` and `openDialog` without an anchor need a recent
  click on something of the plugin's; `api.ui.copyText` and `api.ui.openEvent` need one
  everywhere.
- A plugin with a connected account revokes what it made on the service in `onDisconnect`.

The full guide is `WRITING_PLUGINS.md` at the repository root.
