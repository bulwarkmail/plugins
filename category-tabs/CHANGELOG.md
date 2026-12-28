# Changelog

## Unreleased

## 1.2.4 (2026-12-27)

### Changed
- An icon of its own

## 1.2.3 (2026-12-27)

### Changed
- A new banner that shows the plugin itself

## 1.2.2 (2026-12-26)

### Changed
- Your own category rules stay out of the filters of shared mailboxes. In a shared inbox, the tabs sort as with "When the inbox opens"

### Fixed
- Sorting as mail arrives never replaces your filter script with an empty one any more. The plugin writes its rules only when it has read your filters, keeps scripts written by hand and tries again later when the server didn't answer
- Your tabs and moved senders are kept with your account, so they are the same in every browser and are still there after you sign in again
- Switching accounts shows the tabs of the account you switch to, and one account's rules never end up in another's filters
- Switching back to sorting as mail arrives keeps the category marks on your mail
- After switching accounts, the settings page shows the account you switched to, and saves for that one

## 1.2.0 (2026-12-16)

### Changed
- Settings drawn like the rest of the app and translated into every language Bulwark ships: each tab is a row you unfold, with its name, an icon from a short list, a colour swatch, senders and subject words as tags, and Move up and Move down instead of order numbers. Changes save on their own
- Social and Promotions find more mail out of the box: subject phrases such as "tagged you" and senders such as deals@ or newsletter@ count. Mailing-list headers are only tested when sorting as mail arrives, since the search can't see them
- Tab names follow the app language until you rename a tab
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

### Fixed
- Switching from sorting as mail arrives back to sorting when the inbox opens takes the Sieve section out and the category keywords off the mail. Before, the old rules kept marking new mail
- A Sieve section that an older webmail had broken on a filters save is replaced instead of making every later save fail
- Removing the plugin takes its Sieve section and keywords with it

## 1.1.1 (2026-11-03)

### Added
- First release in the directory: Gmail-style inbox tabs with your own tabs, rules and per-sender overrides

### Fixed
- Keep the tab name and its chip on screen in settings on a phone
- Make switched-off toggles visible in settings
- Stop setting rows squeezing their descriptions on a phone
- Keep the toggle knob inside its track in right-to-left languages
