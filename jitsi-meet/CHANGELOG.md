# Changelog

## Unreleased

## 1.5.2 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 1.5.1 (2026-12-26)

### Added
- Sidecar: with `OIDC_AUDIENCE` set to Bulwark's client ID, it accepts only access tokens issued for Bulwark. Off by default, see the README

### Changed
- The sidecar's container runs as an ordinary user

### Fixed
- "Join as moderator" says what is missing when no JWT secret is set, and no longer tells an attendee that their session has run out

## 1.5.0 (2026-12-16)

### Changed
- The buttons are drawn by the calendar itself instead of a frame, on phones too, and sized for touch
- Add Jitsi meeting shows only on events without a meeting link, and asks first when the location holds a web address
- Join as moderator moved from the event form to the event's details, and shows only on events with a link on your Jitsi server
- Errors say what to do, for example that the administrator has to set up the Jitsi sidecar, instead of showing the HTTP status
- All texts in 27 languages
- The plugin no longer asks for permission to change calendar events
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

## 1.4.0 (2026-11-16)

### Security
- The meeting link in the event and its invitations no longer carries the organizer's Jitsi token. Until now every attendee could join with the organizer's name and moderator rights for 24 hours. Opening an older event in the form takes the token out of its link; save it to send the clean link. The sidecar has to be updated too #12

### Added
- Join as moderator: with JWT auth on, the organizer gets a one-hour moderator link for their own meeting, opened in a new tab and never stored in the event. Attendees join with the plain link, so Jitsi has to let guests in

## 1.3.1 (2026-10-31)

### Added
- Screenshots in the extension directory
