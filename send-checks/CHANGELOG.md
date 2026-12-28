# Changelog

## Unreleased

## 1.1.2 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 1.1.1 (2026-12-26)

### Fixed
- Every keyword on the list is checked. Keywords after the 200th were left out
- A keyword of several words is found across line breaks and extra spaces, and a card number right after another number
- A file with an unusual last extension no longer passes the list of allowed types

## 1.1.0 (2026-12-16)

### Changed
- The send dialogs list what was found one per line, with the reason in a smaller line under the list; rules that count only outside the organisation name the recipients they counted for
- Send anyway is no longer drawn as a dangerous button, and Go back no longer shows a "Message not sent" note
- Admin settings are grouped per check, with labels and help in every language; keywords and file types are lists, and "Only outside the organisation" shows only while its check is on. Settings saved as text before are kept
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

## 1.0.0 (2026-11-01)

### Added
- First release. Before a message is sent, checks the subject, the text the user wrote and text attachments for IBANs (mod-97 check), payment card numbers (Luhn check), keywords and the admin's own patterns, and checks attachment types (by extension and by content) and sizes. Each rule warns or blocks, and can count only when the message goes outside the organisation. Matches are shown masked. Runs for the composer, quick reply and plugin forwards (Bulwark 1.20 and later).
- Fails closed: a blocking rule that couldn't be checked (patterns out of time, a pattern line that can't run, an attachment Bulwark couldn't read, settings that never loaded) stops the send; a warning rule that couldn't finish says so in the warning.
- The admin's patterns run in a Web Worker that is stopped after 250 ms per message, and patterns with nested or overlapping repeats are refused.
- Finds card numbers grouped with no-break or thin spaces and followed by the expiry date or security code, and leaves out phone numbers and numbers no card network uses.
- Catches shortcuts, cabinet files, installers and Java and Android apps renamed to a document name.
- In all 30 languages Bulwark ships.
