# Changelog

## Unreleased

## 1.5.0 (2026-12-16)

### Changed
- In the left sidebar the agenda is rows drawn by the webmail like its folders: they show as soon as the page loads, grouped under Today, Tomorrow and the date, one row per event with its calendar's colour and its time
- A click on an event opens it in the calendar, in every place the agenda shows
- Changing the place in the settings applies at once, without reloading the page
- The events are read once in the background and every place draws them from there, at once, without a loading line
- Days and times follow the time zone set in the webmail
- Day headings are written in sentence case; the top banner names the next events without a label or chips; place names and units in the settings are translated, and "Side panel" has its own German name
- Errors say what to do instead of showing the error text, with Try again
- The plugin no longer asks to read your contacts
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

### Fixed
- The reading pane no longer keeps room beside messages while the agenda is shown elsewhere

### Added
- A fourth position, "Side panel": the agenda in the panel beside the mail list and reader, opened from its button in the rail. Needs Bulwark 1.20.
- Contact birthdays appear in the agenda when the birthday calendar is on. This needs the new `contacts:read` permission, so the update asks for it.

## 1.4.5 (2026-10-31)

### Added
- Screenshots in the extension directory
