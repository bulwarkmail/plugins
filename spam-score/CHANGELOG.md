# Changelog

## Unreleased

## 1.2.1 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 1.2.0 (2026-12-16)

### Changed
- The spam verdict is a row in the message details, drawn like the details' own rows under Authentication & security, on phones too; the caps heading, the verdict pill, the star level and the raw header are gone, and the score and AI verdict the details already show aren't repeated
- A message whose SPF, DKIM or DMARC check failed reads as suspicious, even with a low score
- Every text comes in all 27 languages Bulwark ships, numbers in your format
- The "Show under Authentication & Security" setting is gone: the row is always there
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

### Fixed
- The AI verdict shows again for mail from current Stalwart releases, which write it to `X-Spam-AI` instead of `X-Spam-LLM`
