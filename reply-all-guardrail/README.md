# Reply-all guardrail

Asks before reply-all, and if you want before any send, when the message would reach at least a
set number of people. Catches the "I meant to answer one person, not the whole list" mistake.

The question is the webmail's own confirm dialog (a sheet on phones): "Reply to all 6 people?"
with the recipients listed under it. Cancel keeps the message unsent and says nothing more.

Needs Bulwark Mail 1.24.0 or later.

## Settings

| Setting | Default | Effect |
| --- | --- | --- |
| Ask from | 5 recipients | How many people a message has to reach before the question comes. |
| Also ask when sending | on | Ask before any message that reaches that many people, not only before reply-all. |
| Leave out my own addresses | on | Your own addresses (your identities) don't count. |

On the plugin's page in the admin dashboard, **Ask from, for everyone** sets a number for the whole
organisation. The smaller of it and a user's own number wins, so admins can tighten the floor
without stopping users from tightening it further. 0 turns it off. A change reaches open webmails
without a reload.

## Permissions

- `email:read`: the recipients of the message you reply to (`onBeforeReplyAll`).
- `email:send`: the recipients of the message you send (`onBeforeEmailSend`).
- `identity:read`: your own addresses, to leave them out of the count.

The organisation setting is read with `api.config.get`, which needs no permission.

## How it works

- `onBeforeReplyAll` counts From, To and Cc of the original and asks before the composer opens.
  Returning `false` cancels.
- `onBeforeEmailSend` counts To, Cc and Bcc of the outgoing message and asks before it is sent. A
  reply-all the user already confirmed isn't asked about twice.
- The question is `api.ui.confirm` with the recipients as `items`.

## Build

From the repository root: `node scripts/build.mjs reply-all-guardrail` writes
`reply-all-guardrail/reply-all-guardrail.zip`; `npx vitest run reply-all-guardrail` runs the tests.
