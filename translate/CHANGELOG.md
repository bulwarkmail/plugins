# Changelog

## Unreleased

## 1.6.2 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 1.6.1 (2026-12-26)

### Fixed
- A message no longer shows the translation of another mailbox's message with the same id
- After you change the target language, messages are translated into the new one instead of showing the old translation

## 1.6.0 (2026-12-16)

### Changed
- Offers to translate only mail in another language than yours, with a notice like the reader's own ("This message is in Swedish"); mail in your language and mail whose language can't be told get nothing
- The translation takes the place of the message, with Show original to switch back, instead of a second copy above it
- Translates through the service your administrator set up for the server, and says to ask your administrator when there is none
- Errors say what went wrong and offer Try again where that can help; no raw service errors
- A translated message opened again shows its translation at once without sending it again
- Long messages are translated up to 20,000 characters instead of 4,000
- Settings: the language to translate into (your app's language by default, languages by name) and automatic translation, which says that it sends each foreign message to the translation service; the provider and character limit settings are gone
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin
