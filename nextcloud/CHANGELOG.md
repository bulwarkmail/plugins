# Changelog

## Unreleased

## 1.5.0 (2027-01-01)

### Added
- Administrators can turn on **Show the Talk meeting button for everyone** in the plugin's admin settings so every user sees **Add Talk meeting** in the event form without turning it on themselves (#138)
- Clicking **Add Talk meeting** before connecting Nextcloud (or after the sign-in expired) opens the connect dialog over the event form instead of an error

## 1.4.4 (2026-12-30)

### Changed
- When your Nextcloud asks for a password on public links or requires one, new links start with a password, whatever the plugin's own setting says. You can still untick it, unless Nextcloud requires it

## 1.4.3 (2026-12-28)

### Fixed
- If Nextcloud refuses a share link, it tells you why, for example when it needs a password. The password and expiry date stay next to Add links (#88)

## 1.4.2 (2026-12-27)

### Changed
- A new banner that shows the plugin itself

## 1.4.1 (2026-12-26)

### Added
- Files the mail server is too small for can be attached as well: the plugin offers to upload them to Nextcloud, whatever their size
- Shared files are a list at the end of the message that looks like your Nextcloud, with its name, colour, logo and file icons, and a Download button per file that starts the download at once. Several files share one line with their number, total size and expiry date

### Changed
- Large files upload while you go on writing, with the progress on the attachment. Before, the dialog stayed in front of the message until the upload was done
- Files attached together are asked about once
- The file picker offers only a link for files over 25 MB, which it can't attach as a copy
- Needs Bulwark 1.26.0 or later

### Fixed
- After switching accounts, nothing of the first account's Nextcloud stays on screen. An upload still running stops and says so, and the file stays in the message marked as failed
- A link is never made without the password you asked for
- Resuming an upload never replaces a file that took its name meanwhile, and doesn't send a finished file again when only sharing had failed
- Folders open and uploads work for Nextcloud users with an apostrophe in their name
- Messages of shared mailboxes and messages with long subjects can be saved to Nextcloud
- Disconnect removes the file and album names kept in the browser, and one failed lookup no longer counts as disconnected

## 1.4.0 (2026-12-25)

### Added
- Files the mail server is too small for can be attached as well: the plugin offers to upload them to Nextcloud, whatever their size
- Shared files are a list at the end of the message that looks like your Nextcloud, with its name, colour, logo and file icons, and a Download button per file that starts the download at once. Several files share one line with their number, total size and expiry date

### Changed
- Large files upload while you go on writing, with the progress on the attachment. Before, the dialog stayed in front of the message until the upload was done
- Files attached together are asked about once
- The file picker offers only a link for files over 25 MB, which it can't attach as a copy
- Needs Bulwark 1.26.0 or later

## 1.3.0 (2026-12-16)

### Added
- Disconnect in Settings and removing the plugin delete the chunks of unfinished uploads and revoke the app password in Nextcloud before the webmail forgets it

### Changed
- Add Talk meeting is a button the webmail draws in the event form, offered only while the setting is on and the event has no meeting link; before, an empty frame sat in every event form
- Settings show one row with Connect while no account is connected; the connected account is listed by the webmail with its Disconnect. The note about Nextcloud Attachments is gone
- The Nextcloud page and the pickers show the folder you saw last at once and refresh it, instead of a spinner on every open; a folder that can't load says why, with Try again
- Files show the Files app's icon for their type; folders show no size instead of a dash
- On a phone the page folds its toolbar because the webmail says it is a phone, not by measuring the screen
- The picker and the save dialog no longer repeat their title in a line under it, and show errors as a line of text
- Settings show units after the fields, and the large attachment size only while the offer is on; the admin settings are translated and check the server address
- The first-run note points to Settings > Add-ons > Nextcloud
- A file over 25 MB says that this is the most the webmail moves between Nextcloud and mail, and to share it as a link or attach it from the computer
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin
- No toast when the webmail starts without a connected account; the plugin's page in Settings shows how to connect
- When an administrator removes the plugin, Bulwark revokes each user's app password in Nextcloud before it deletes the account (needs a webmail that knows a credential's `revoke`)

## 1.2.3 (2026-12-08)

### Fixed
- Uploading a file with the Upload button on the Files page no longer crashes the tab in Chrome and Edge ("RESULT_CODE_KILLED_BAD_MESSAGE") #57

## 1.2.2 (2026-12-02)

### Fixed
- Closing the "Large attachment" dialog leaves the file out of the message. Before, it was attached as if you had clicked "Attach as usual" #43
- Connecting to Nextcloud no longer fails while you approve the sign-in when a reverse proxy in front of the webmail replaces Nextcloud's "not yet" answers with its own error page #40

## 1.2.1 (2026-10-31)

### Added
- Screenshots in the extension directory
