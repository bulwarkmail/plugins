# Changelog

## Unreleased

## 1.2.1 (2026-12-26)

### Changed
- Needs Bulwark 1.26.0 or later

### Fixed
- When Libravatar doesn't answer, the picture is looked up again after a few minutes instead of a day
- Switching accounts no longer mixes the remembered addresses of two accounts

## 1.2.0 (2026-12-16)

### Changed
- The settings are in 27 languages and name their choices in words ("The app's initials") instead of codes, with px after the size
- A change of the settings applies at once instead of after a reload, and no longer keeps pictures of the old size for a week
- Remembered pictures are written to storage once for a burst of lookups instead of after each one
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin
