# Changelog

## Unreleased

## 1.4.3 (2026-12-30)

### Fixed
- A note that could not be saved stays in the window, so you can try again
- A note no longer ends up at another message when you switch quickly

## 1.4.2 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 1.4.1 (2026-12-26)

### Fixed
- A note stays with its message: messages of two mailboxes that share an id no longer share one note. A note written before this version still shows on both until you edit it
- After switching accounts, the notes of the other account are gone from the messages

## 1.4.0 (2026-12-16)

### Added
- Notes on phones: Note in the message's More actions opens the note full screen, and the note shows above the message
- Note in the message's actions opens the side panel on wide screens

### Changed
- The note itself shows above the message, like the reader's own notices, with Edit note; it follows edits at once
- The side panel holds only the note field and when it was saved, in your time format; the heading and the line about saving are gone
- Says when a note can't be saved because the browser's storage for plugins is full
- On a phone the note saves with every change, so Back right after typing keeps it
- The settings say that notes stay in this browser
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin
