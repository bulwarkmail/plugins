# Changelog

## Unreleased

## 1.2.3 (2026-12-30)

### Fixed
- Birthdays are no longer added twice in very full calendars
- Reminders and the birthday calendar go on working when the storage for synced settings is full

## 1.2.2 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 1.2.1 (2026-12-26)

### Fixed
- Birthday events in a calendar somebody shares with you are left alone. Your own birthdays go into your own calendar
- Switching accounts during a sync no longer writes one account's birthdays into the other's calendar, and the sidebar shows the birthdays of the account you use

Birthday events an earlier version put into a shared calendar stay there: delete them by hand if you don't want them.

## 1.2.0 (2026-12-16)

### Added
- Removing the plugin also removes the birthday events it put into your calendar
- A contact without an email address says so when you click it in the sidebar

### Changed
- The sidebar rows are drawn by the webmail like its folders: they show as soon as the page loads, without a loading line, and the contacts are read once instead of twice
- The settings are translated, with units and the early reminder shown only while reminders are on
- The record of reminders already shown is kept with your account, so another browser does not remind you again
- Tooltips and reminders read "Today, October 14, turns 36" instead of joining the parts with dots
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

## 1.1.2 (2026-10-31)

### Added
- Screenshots in the extension directory
