# Hello World

The smallest Bulwark Mail plugin. It has no UI of its own: it greets once in the plugin log after it
is installed and writes what happens there through `api.log`. A plugin shows nothing on screen when
it starts.

- `activate` counts its starts in plugin storage and greets on the first one.
- `onAppReady`, `onEmailOpen` and `onNewEmailReceived` log. `onEmailOpen` and `onNewEmailReceived`
  need the `email:read` permission, declared in `manifest.json`.
- `onUninstall` runs before the user removes the plugin. The host deletes the plugin's storage
  itself; a plugin removes there what it put elsewhere.
- The greeting comes from `locales` in `manifest.json` (English and German), read with
  `api.i18n.t()`.

For a plugin that shows something, start from `plugin-template`: it uses the parts the host draws
for you (sidebar rows, actions, dialogs) and the UI kit for its one frame.

Needs Bulwark Mail 1.24.0 or later.

## Build

From the repository root: `node scripts/build.mjs hello-world` writes `hello-world/hello-world.zip`.
Upload it in the admin dashboard under Plugins.
