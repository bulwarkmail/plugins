# External Mail Warning

> **Replaced by Bulwark.** From Bulwark 1.19, admins turn on an "External"
> label for mail from outside the organisation and a confirm before sending
> outside it in the admin panel, under Organisation > Security > External
> mail. They can be set per domain or group, and they work in Bulwark Lite.
> The plugin steps back per switch: with the confirm on it no longer asks
> before sending, with the label on it shows no notice and no new-mail
> toast (`api.host.features.externalRecipientWarning` and
> `externalSenderLabel`). To move over:
>
> 1. In Organisation > Security, click **Import from the plugin** to copy
>    the plugin's admin safe-domain list, then save.
> 2. Turn on the label, the confirm, or both.
> 3. Remove the plugin in Extensions > Plugins.
>
> Two things don't carry over: each user's own safe domains, and the notice
> for failed SPF, DKIM, DMARC or reverse DNS checks.

Asks before mail goes to recipients outside your organisation, with those
recipients listed, and puts a notice above mail from senders outside it.
Version 1.7 needs Bulwark 1.24.0 or later; older Bulwark versions keep
version 1.6.

## Safe domains

Three sources are merged:

1. The administrator's list, **Safe domains for everyone** on the plugin's
   admin page.
2. Each user's own list, **Safe domains** in the plugin's settings.
3. The domains of the user's sending addresses (and the From address of the
   message being sent), unless **Count the domains of my sending addresses
   as safe** is off.

A domain covers its subdomains: `example.com` also covers `eu.example.com`.
With no safe domain known at all, no sender counts as external, because
every one would.

## What it shows

- A notice above a message from a sender outside the safe domains.
- A notice when the message's sender checks failed (SPF, DKIM, DMARC or
  reverse DNS), also for safe domains. **Warn when sender checks fail**
  turns it off.
- Before sending: a confirm that lists the recipients outside the safe
  domains. **Also check Cc and Bcc** decides whether Cc and Bcc count.
- If you turn it on, a notification when mail from outside arrives.

## Permissions

- `email:read` and `ui:email-banner`: the notice in the reader.
- `email:send`: the confirm before sending.
- `identity:read`: the domains of your sending addresses.

## Build

From the repo root: `node scripts/build.mjs external-mail-warning`.
