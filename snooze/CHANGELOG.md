# Changelog

## Unreleased

## 0.1.8 (2026-12-30)

### Fixed
- A snoozed message comes back on time when moving it to the Inbox failed at first

## 0.1.7 (2026-12-27)

### Changed
- An icon of its own

## 0.1.6 (2026-12-27)

### Changed
- A new banner that shows the plugin itself

## 0.1.5 (2026-12-26)

Fixes for failed moves, missing settings and the clock.

- A failed "Bring back now" keeps the message snoozed with its time.
- When the administrator's settings can't be read, the last ones read are used. Without any, the plugin says so instead of snoozing a message that would not come back.
- Times follow the 12 or 24 hour clock chosen in Bulwark.

## 0.1.4 (2026-12-17)

The folder `snooze/` is self-contained. Nothing changes in how the plugin works.

- The tests pass in a copy of the folder alone, as in bulwarkmail/plugins. The checks of the translation drafts and of the locale sync script moved to `scripts/test/` of tioan/bulwark-snooze.
- The README links the translation drafts and the sync script in tioan/bulwark-snooze instead of by a path outside the folder.

## 0.1.3 (2026-12-14)

English and German only, and fixes for the quick choices and the time zone.

- Ships English and German only. The drafts for the other 32 languages are in `translations-drafts.json` at the root of the repository, not in the plugin, until a native speaker has read them.
- On a Sunday the dialog offers only "Tomorrow", on a Monday only "In one week": "Next Monday" was the same time.
- When the plugin's time zone is not the browser's, the dialog names the zone on the quick choices, the time field and the "Comes back" line.
- A time zone in the settings that is not a zone is no longer ignored in silence: the dialog says so and which zone it uses instead.
- A message that could not be loaded is logged as "could not load the message", not "the message is gone": Bulwark also gives nothing on a network error.
- 0.1.2 was never tagged; it is folded into this release.

## 0.1.1 (2026-12-13)

Permissions, version and licence fixes.

- No `admin:config` permission: reading the settings with `api.config.get()` needs none.
- Needs Bulwark 1.22.2 or newer, the version the used calls were checked against.
- LICENSE is the unmodified AGPL-3.0 text, so GitHub detects it.

## 0.1.0 (2026-12-13)

First version.

- Snooze a message from a row, the open message or a selection: this evening, tomorrow, next Monday, in one week, or a date and time.
- Change a snooze and bring a message back at once.
- A badge with the due time on every snoozed row.
- The folder and the keyword prefix are the administrator's settings; time zone and the two quick hours are the user's.
- 34 languages: English, and 33 translations that no native speaker has reviewed yet.
