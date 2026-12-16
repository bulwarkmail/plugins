# Outlook-style quote headers

Replaces the default reply/forward header in the Bulwark Mail composer with
the layout Outlook uses, including `To` and `Cc` and a long-form `Sent:`
date. The field names are in your language, as Outlook writes them, and the
time follows the 12 or 24 hour clock and the time zone set in the webmail.

Needs Bulwark Mail 1.24.0 or later.

## Before

Reply / Reply-all:
```
On May 16, 2026, John Smith <john@example.com> wrote:
> Quoted message
```

Forward:
```
---------- Forwarded message ----------
From: John Smith <john@example.com>
Date: May 16, 2026
Subject: Headers

> Quoted message
```

## After

```
─────────────────────────────────────────────
From:    John Smith <john@example.com>
Sent:    Friday, May 16, 2026 at 14:30
To:      Linus <linus@example.com>
Cc:      Others <others@example.com>
Subject: Headers

<original message follows, no blockquote indent>
```

## Settings

- **Use for**: Replies, Forwards, or Replies and forwards (the default).
- **Bold field names**: From, Sent, To, Cc and Subject in bold.
- **Line above the header**: a thin line between your text and the quoted message.

## How it works

The host fires the `onBuildQuoteHeader` transform hook when a reply/forward
composer is opened. This plugin returns a `{html, text, wrapInBlockquote: false}`
that replaces the host's default header. The original message is then spliced
in directly after, without a blockquote.

## Build

From the repository root: `node scripts/build.mjs outlook-style-headers` writes
`outlook-style-headers/outlook-style-headers.zip`; `npx vitest run outlook-style-headers` runs the tests.
