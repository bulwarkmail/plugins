# Changelog

## Unreleased

## 1.1.2 (2026-12-27)

### Changed
- A new banner that shows the plugin itself

## 1.1.1 (2026-12-26)

### Fixed
- After switching accounts, photos go to the Immich of the account you use
- Attachments of shared mailboxes can be saved, and albums others shared with you are listed
- Photo dates in the picker are right in every time zone
- Disconnect removes the names kept in the browser, and one failed lookup no longer asks for the key again

## 1.1.0 (2026-12-16)

### Changed
- Settings show one row with Connect while no account is connected; the connected account is listed by the webmail with its Disconnect, and Disconnect says that the API key stays in Immich
- From Immich and Save to Immich open the webmail's Connect dialog right away when nothing is connected, without a question first
- The picker shows the photos you saw last at once and replaces them with the current ones; while nothing is known it shows placeholders the size of the grid, so the dialog doesn't grow
- Save to Immich shows only on photos, videos and untyped files, not on PDFs and other documents
- Errors say what to do: a key Immich refuses right after connecting, a file over 25 MB, a list that can't load (with Try again)
- Picked photos carry a tick, videos a play mark; the selection counter is gone
- The admin settings are translated and check the server address
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

## 1.0.0 (2026-11-24)

### Added
- First version: attach photos and videos from Immich in the composer (search, albums), and save photos and videos you receive to Immich #49
