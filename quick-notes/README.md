# Quick Notes

A note on any message, kept in this browser.

- **Note** in the message's actions (in More on phones) opens the note: in
  the side panel next to the message where the reader has one, else in a
  dialog.
- A message with a note shows it above the message, with **Edit note**, on
  every device.
- The note saves while you type. Clear the text to delete it.
- Notes stay in this browser and don't follow you to other devices. The
  oldest go first once there are more than **Notes kept** (100 by default).

Drawn with the app's UI kit and host surfaces: the note above the message is
a reader notice (`onReaderNotices`), the action is a reader action, and the
editor is the kit's textarea in `email-detail-sidebar` or `plugin-dialog`.
Needs Bulwark 1.24.0 or later.

## Build

From the repo root: `node scripts/build.mjs quick-notes`.
