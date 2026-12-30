# Changelog

## Unreleased

## 2.1.3 (2026-12-30)

### Fixed
- A link you allow always opens, and "Always trust" is remembered in this browser when the storage for synced settings is full

## 2.1.2 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 2.1.1 (2026-12-26)

### Fixed
- Domains you always trust are kept for each account, and a second tab or device no longer overwrites them

## 2.1.0 (2026-12-16)

### Changed
- "Always trust <domain>" is a checkbox in the warning instead of a second question after Continue; the domains ticked there follow you to your other devices, and turning "Offer to always trust a domain" off forgets them
- Google's verdict is shown in Bulwark's own warning dialog with the advisory link, instead of a dialog of the plugin's
- Your trusted domains and the organisation's are lists of domains; what was typed before is kept
- The administrator's settings take effect without a reload, and the admin page shows the service fields only for the checks that use them
- The user settings come in all 30 languages
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

## 2.0.0 (2026-11-01)

### Added
- Admins can check links when they are clicked: with their own link check service (a small JSON contract, see the README), Google Safe Browsing, or both
- The dialog says what the check found, warns strongly about unsafe links, and points out link text that names another domain than the link goes to
- Admins choose what happens when a link can't be checked (let users continue, the default, or don't open it) and whether unsafe links can still be opened
- The dialogs come in all 30 languages Bulwark ships

### Changed
- Needs Bulwark 1.20.0 or later
- Reads the admin settings without any secret fields, and needs no admin permission any more
- Keeps working when Bulwark's no-third-party mode is on; only Google Safe Browsing is off then
- German texts use the formal "Sie"
- Checks, shows and opens the address the browser really opens: a backslash before an @ or an international domain can't make it check another site than the one that opens
- The first click after the plugin starts stays within the 3-second budget, settings included, so the link isn't blocked as a popup
- Trusted domains match international domains in either form, and link text that is a file name ("report.pdf") isn't taken for a domain

## 1.3.1 (2026-10-31)

### Added
- Screenshots in the extension directory
