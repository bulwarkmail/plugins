# Calendar agenda

Shows your upcoming calendar events where you want them: in the mail sidebar (the default),
beside an open message, in the side panel or in a bar at the top of the app.

- **Left sidebar:** rows under "Agenda", like the folders, grouped under Today, Tomorrow and then
  the date: each with its calendar's colour dot, the title and, at the row's end, the time. The
  tooltip has the day, time and place. A click opens the event. Cancelled events are left out.
  On a phone the section is in the menu with the folders.
- **Email reading pane** and **Side panel:** the events per day with their calendar's colour, the
  time and the place; cancelled ones struck through. A click opens the event. On a phone they open
  over the screen from the message's More menu (reading pane) or the panel button (side panel).
- **Top banner:** a bar naming the next three events (the next one on a phone).

Changing the place in the settings applies at once. Days and times follow the time zone and the
12 or 24 hour clock set in the webmail.

Needs Bulwark Mail 1.24.0 or later.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| Widget position | Left sidebar | Where the agenda appears. |
| Days to look ahead | 7 days | How far ahead it lists events (1-90). |
| Maximum events | 50 | At most this many (the sidebar shows up to 50). |
| Refresh every | 10 minutes | How often it reads the events again; it also does right after you change an event and when the day changes. |

## How it works

The plugin's background frame reads the events with `api.calendar.getEvents` (shared calendars
and recurring series included) and keeps them in plugin storage.

- In the sidebar the background hands the host rows (`api.ui.setSidebarSection`). The host draws
  them like its folders and shows the last ones as soon as the page loads.
- The other places are frames drawn with the UI kit. They draw the stored agenda at once and
  follow its changes (`api.storage.onChange`); they never load events themselves.
- Only the chosen place is offered (`api.ui.setOfferedSlots`), so a change of the setting needs no
  reload, and a reading pane offer doesn't hold room beside messages while the agenda is elsewhere.

## Permissions

| Permission | Why |
| --- | --- |
| `calendar:read` | Read your upcoming events and your calendars' colours. |
| `ui:sidebar-widget` | The sidebar rows and the side panel. |
| `ui:email-details` | The agenda beside an open message. |
| `ui:app-top-banner` | The bar at the top. |

## Build

From the repository root: `node scripts/build.mjs calendar-agenda` writes
`calendar-agenda/calendar-agenda.zip`; `npx vitest run calendar-agenda` runs the tests.
