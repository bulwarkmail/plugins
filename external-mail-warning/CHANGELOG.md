# Changelog

## Unreleased

## 1.7.2 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 1.7.1 (2026-12-26)

### Fixed
- Mail that claims to come from your own address and fails its sender checks gets the notice too

## 1.7.0 (2026-12-16)

### Changed
- The warning above a message is a notice like the reader's own, there as soon as the message opens; it no longer repeats the sender's name and address from the header
- Failed sender checks get their own notice that says what failed and what it means
- The confirm before sending lists the recipients outside your organisation one per line, and Cancel no longer shows a "Send cancelled" message
- Safe domains are lists of domains, for you and for the administrator; what you had typed is kept
- The administrator's safe domains take effect without a reload, and the plugin no longer needs the admin settings permission
- Every text comes in all 27 languages Bulwark ships
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin
