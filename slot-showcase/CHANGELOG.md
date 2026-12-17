# Changelog

## Unreleased

## 1.3.0 (2026-12-16)

### Added
- Examples for every slot of the catalog: a notice in the toasts' stack (plugin-notice), the side panel and the app side panel with the panel's button, the sidebar section's heading controls, the calendar's task view, and buttons on the reader's and the composer's selection menus, the composer's top bar and its formatting toolbar
- Search results from elsewhere above a search's message list and above the Files search
- The `primary` field on the reader's Showcase button and the `static` field on the top bar's
- The settings section says what `onDisconnect` is for (the showcase has no account to disconnect)

### Changed
- Info bars name their slot in the title, without the old small label above it; no Card, no pill badges, no middle dots
- The rail shows one icon button, as a plugin would put there
- The page names the device type and whether the app's header shows the title
- Needs Bulwark 1.24.0 or later
- The sidebar section and widget toggles are on the top bar; the command palette takes at most 8 entries per plugin and refused all of the showcase's while it had 10
