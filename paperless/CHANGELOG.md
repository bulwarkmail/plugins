# Changelog

## Unreleased

## 1.4.4 (2026-12-30)

### Fixed
- Automatic rules work for messages in shared mailboxes
- A message that could not be read is tried again instead of being left out

## 1.4.3 (2026-12-27)

### Security
- Rules leave out junk, phishing and mail whose sender checks failed, and compare the sender's address only, not the name shown with it

## 1.4.2 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 1.4.1 (2026-12-26)

### Fixed
- After switching accounts, nothing of the first account's Paperless stays on screen, and nothing is sent with the wrong sign-in
- A rule tries a message again after a passing failure instead of skipping it
- All documents you ticked are attached, also those from an earlier search
- The details you pick in the send dialog stay when the lists arrive late
- Attachment names with umlauts and other letters arrive as they are
- Disconnect removes what was kept in the browser, and one failed lookup no longer asks for the token again

## 1.4.0 (2026-12-16)

### Changed
- The documents page and the dialogs show what you saw last at once and refresh it, instead of a loading spinner and a page that grows
- On a phone the app's header names the documents page; the plugin no longer checks the screen width itself
- Each document row shows its file type's icon and has one menu with Open in Paperless and Download; the date sits under the title, so titles keep their width on phones
- Not connected, a failed list and a failed download each show what went wrong and how to fix it, with Connect or Try again
- Settings show one row with Connect while no account is connected; the connected account is listed by the webmail with its Disconnect, and Disconnect says that the API token stays valid in Paperless. The Browse documents row is gone: the page is in the navigation
- The rules have Edit and Delete in one menu next to their switch and open without a box around them
- The send dialog shows its fields at once, without pills or a checking line; sizes and hints are one line under each file
- From Paperless and Send to Paperless open the webmail's Connect dialog right away when nothing is connected, without a question first
- The date filters use the app's date fields
- Settings and admin settings are translated, and the admin settings check the server address
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

### Fixed
- A failed import says why in your language (duplicate, file type Paperless can't read, Tika and Gotenberg needed) instead of Paperless' English message
- When the administrator's shared token stops working, the message says to tell the administrator instead of asking you to connect a new token

## 1.3.0 (2026-11-24)

### Added
- "From Paperless" in the composer's Attach menu: find documents in Paperless and attach them to the message you are writing #24

### Fixed
- Send to Paperless has its own icon in the reader toolbar, the attachment menu and bulk actions, so it no longer looks like Archive #45 (thanks @mmomjian)

## 1.2.2 (2026-11-03)

### Fixed
- Stop naming the Paperless page twice on a phone

## 1.2.1 (2026-10-31)

### Added
- Screenshots in the extension directory
