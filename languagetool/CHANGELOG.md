# Changelog

## Unreleased

## 1.1.3 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 1.1.2 (2026-12-26)

### Fixed
- After switching accounts, proofreading uses the dictionary, language and turned-off rules of the account you switched to
- After switching accounts, the settings page shows the account you switched to, and saves for that one

## 1.1.1 (2026-12-26)

### Fixed
- After switching accounts, proofreading uses the dictionary, language and turned-off rules of the account you switched to

## 1.1.0 (2026-12-16)

### Changed
- The settings section draws at once in the size it will have, without a loading line, and follows changes made elsewhere (a word added from a suggestion, the administrator's settings) without a reload
- The personal dictionary is one field: type a word and press Enter, remove a word with its button. Turned-off rules are rows with a button to turn each back on
- The spelling variants of English, German and Portuguese are folded under one line that names them, while the language follows the writing language
- The administrator's settings take effect at once instead of after up to a minute, and changes to your own choices no longer need the plugin to look every five seconds
- The administrator's word list, preferred variants and turned-off rules and categories are lists; what was typed before is kept
- Named LanguageTool, so the name fits on a phone
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

### Fixed
- Keep the selected native language option for German, English, Portuguese and Catalan #63

## 1.0.0 (2026-11-02)

### Added
- First release. Underlines spelling, grammar and style mistakes while you write, with up to five suggestions, using the LanguageTool server your administrator set up (self-hosted, with an optional access token, or the public api.languagetool.org if allowed). Nothing is sent while a message is set to be signed or encrypted (Bulwark 1.20 and later).
- Only new or changed paragraphs are sent; unchanged ones are answered from memory.
- Personal dictionary, an organisation word list, Ignore per message, turned-off rules, picky mode, native language, spelling variants and an optional warning before sending.
- Administrators can lock language, level and turned-off rules for everyone.
- In all 30 languages Bulwark ships.
