# Changelog

## Unreleased

## 1.1.2 (2026-12-27)

### Changed
- A new banner that shows the plugin itself

## 1.1.1 (2026-12-26)

### Fixed
- After switching accounts, documents go to the Papra of the account you use
- Try again works when the organizations couldn't be loaded
- Disconnect removes what was kept in the browser, and one failed lookup no longer asks for the token again

## 1.1.0 (2026-12-16)

### Changed
- Settings show one row with Connect while no account is connected, and the organization when there are several; the connected account is listed by the webmail with its Disconnect, and Disconnect says that the API key stays in Papra
- From Papra and Save to Papra open the webmail's Connect dialog right away when nothing is connected, without a question first
- The document list shows the documents you saw last at once and replaces them with the current ones; Save to Papra uses the organizations it knows instead of asking Papra first
- Documents show their file type's icon, with date and tags under the name, so the name keeps the row's width on phones; the count lines are gone
- Errors say what to do: a key Papra refuses right after connecting, a file over 25 MB, a list that can't load (with Try again)
- The admin settings are translated and check the server address
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

### Fixed
- Save to Papra works for messages in team and shared mailboxes
- Saving a file Papra already has says so instead of showing an error

## 1.0.0 (2026-11-24)

### Added
- First version: attach documents from Papra in the composer (search, tags, organizations), and save attachments and whole messages to Papra #50
