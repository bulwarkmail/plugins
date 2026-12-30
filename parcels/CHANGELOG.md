# Changelog

## Unreleased

## 1.3.4 (2026-12-30)

### Fixed
- When the carrier of a parcel is corrected in 17TRACK, the plugin shows the new one with the next update. Before, it kept the first guess for good
- The button says Track online when it opens 17TRACK. Before, it named the carrier, as if it opened the carrier's own site

## 1.3.3 (2026-12-30)

### Fixed
- Parcels in the mail of shared mailboxes are found

## 1.3.2 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 1.3.1 (2026-12-26)

### Changed
- Delivered parcels leave the list half a year after they were found, so the storage doesn't fill up

### Fixed
- When a parcel's link comes from the message itself, the tracking button names the site it opens
- An unusual message can no longer slow down package tracking or turn it off
- After switching accounts, only that account's parcels are shown, and none are copied to the other
- The expected delivery day is right in every time zone

## 1.3.0 (2026-12-16)

### Changed
- The parcels above a shipping mail are notices like the reader's own, on phones too: the status first, then carrier and number, the latest scan and when it happened, each on its own line; Track and Mark received are the notice's buttons
- The notices show the stored status at once and update themselves when a fresh lookup comes back, instead of growing in steps
- The Deliveries section is drawn by Bulwark like the folder rows; Refresh and Add tracking number are buttons in its header, and Refresh says when the parcels were last checked
- The section follows changes at once instead of reading the parcels again every 15 seconds
- Scan times follow your 12 or 24-hour setting
- A received parcel's notice offers Follow again
- The admin settings are grouped by service and check the addresses
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin
