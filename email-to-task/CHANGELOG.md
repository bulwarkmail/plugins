# Changelog

## Unreleased

## 1.3.2 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 1.3.1 (2026-12-26)

### Fixed
- The link in a new task opens the message in the right account, also with several accounts signed in and for shared mailboxes. Links in older tasks stay as they are
- A message shows as made into a task only in the mailbox it is in
- After changing the task service, the projects of the service you chose last are listed

## 1.3.0 (2026-12-16)

### Added
- A task in Bulwark's own tasks carries the message as a link, which the task editor and the AI assistant show

### Changed
- The Task badge comes from the message's `$task` keyword, so it shows on every device and with the message list instead of after it
- The due date is a date field in your own date format, with a calendar to pick from
- The dialog draws notes and errors as lines of text with their action, and shows the shape of the form instead of a spinner while it reads the message
- With several messages, each title gets the full width and the date sits under it
- The "Then" choice names the Task badge instead of the raw keyword
- The keyboard shortcut takes the open message from the app, so the plugin no longer follows every message you open
- No longer asks for the "change how messages are shown" permission, which it didn't use
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

### Fixed
- A message in a team or shared mailbox is read and marked in its own mailbox. Before, the dialog couldn't read it

## 1.2.1 (2026-10-31)

### Added
- Screenshots in the extension directory

## 1.2.0 (2026-10-31)

### Added
- Create tasks in Donetick, with an access token. Donetick has no projects or priority, so the dialog asks for neither.
