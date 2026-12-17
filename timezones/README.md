# Time zone helper

Shows the time where the people you write to are. Times follow the 12 or
24 hour clock and the time zone set in the webmail's settings.

Needs Bulwark Mail 1.24.0 or later.

## Settings

Under Settings → Add-ons → Time zone helper:

- **Favourite time zones**: one entry per city or zone, for example `Berlin`,
  `New York`, `Asia/Tokyo` (Enter or a comma adds one). City names, IANA zone
  ids in any case and a few common aliases (Munich, San Francisco, Mumbai)
  are understood.
- **Your time zone**: leave it empty to use the zone set in the webmail's
  settings.
- **Working hours start** and **end**, and **World clock in the sidebar**.

Under the fields the page lists the time zones you set for people (by email
address), where you can add or remove them, and points out an entry above it
didn't recognise.

![Settings page](screenshots/settings-light.png)
![Settings page, dark](screenshots/settings-dark.png)

## Event form

The form for a new or edited event gets a **Time zones** section. It shows
the event's time for every participant whose time zone you set, and in each
of your favourite zones, with "next day" or "previous day" when the date
differs, and "outside working hours" where it falls outside them.
Participants without a zone are listed with a **Set** link, so you can pick
their zone from the list right there; it is remembered for that address.

When the event falls outside working hours (08:00 to 20:00 by default, see
**Working hours start** and **Working hours end** in the settings) for a
participant, the form shows a warning next to its other warnings, for
example "Outside 08:00–20:00 for kei@example.jp (Tokyo)". Favourite zones
are only marked, not warned about. The warning appears when the times change
(the form re-checks then); all-day events get none.

The section reads the event's own time zone. The warning is worked out from
the times in the form and your time zone setting (or your browser's).

![Event form](screenshots/event-form-light.png)
![Event form, dark](screenshots/event-form-dark.png)

## Reading mail

A message's Date header keeps the UTC offset the sender's computer used.
When it differs from yours, a line above the message, drawn by the webmail
like its own notices, says when they wrote it on their clock and on yours,
for example "Sent at 23:40 their time (UTC−5), 06:40 your time". In the
message details (Show details), a **Their time** row under Recipients &
routing shows the same, and lets you set the sender's time zone. Once it is
set, both places add the time it is there now.

The offset only says where the sender's clock was when they sent the
message, not which zone they are in, so the plugin never guesses a zone from
it. Headers with an unknown zone (`-0000`) show nothing.

![Reader](screenshots/reader-light.png)
![Reader, dark](screenshots/reader-dark.png)

## Composer

The composer's **Options** menu gets **Insert time in other zones…**. It
opens a dialog where you pick a date and a time (in your zone, with the
webmail's date and time fields) and the zones to show; your
zone and your favourites are ticked, and you can add others. It writes one
line such as `15:00 Berlin / 09:00 New York` (with weekdays when the
zones are on different dates). **Insert** puts it where the cursor is in the
message (replacing selected text), as one undo step. If the message can't
take it (the composer was closed meanwhile), the dialog stays open and
offers **Copy** instead, which copies through the webmail and shows its
"Copied" note. Where the browser refuses, the dialog selects the text and
asks you to press Ctrl+C.

![Composer](screenshots/composer-light.png)
![Composer, dark](screenshots/composer-dark.png)

## World clock

Off by default. Turn on **World clock in the sidebar** in the settings: a
section in the mail sidebar then shows the time now in your zone and each
favourite zone, with "+1" or "−1" when that zone is already on another day
and the UTC offset in the tooltip. Zones in working hours have a sun, zones
outside them a moon. The webmail draws the rows like its folders; the times
move on with every minute.

![World clock](screenshots/world-clock-light.png)
![World clock, dark](screenshots/world-clock-dark.png)

## Permissions

| Permission | Why |
| --- | --- |
| `ui:settings-section` | The plugin's page in Settings. |
| `ui:calendar-action` | The section in the event form. |
| `ui:email-banner` | The line above the open message. |
| `ui:email-details` | The row in the message details. |
| `email:read` | To read the open message's Date header and sender address. Nothing else of the message is used. |
| `ui:composer-toolbar` | The entry in the composer's Options menu. The dialog it opens needs no permission of its own. |
| `compose:write` | To insert the line at the cursor (api.composer.replaceSelection). The plugin reads nothing of the message. |
| `ui:sidebar-widget` | The world clock rows in the mail sidebar (only while it is turned on). |
| `calendar:read` | To see the event in the form (times, participants) and add the working-hours warning (onCheckEventConflicts). |

## Data

Everything stays in your browser. The time zones you set for people are kept
in the plugin's storage for the signed-in account. Nothing is sent anywhere.
