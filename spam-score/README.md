# Spam Score

Adds the spam verdict to a message's details, under **Authentication &
security**: Clean, Suspicious or Spam, read from the message's spam filter
headers. The details already show the score and the AI verdict; this row says
what they mean against the filter's threshold.

- **Spam verdict**: Clean, Suspicious (within 40% of the threshold) or Spam,
  with the score and the threshold ("Suspicious, score 4.6 of 5"). A message
  whose SPF, DKIM or DMARC check failed reads as suspicious whatever its score
  ("Suspicious: SPF and DMARC failed"). Only checks the webmail trusts count:
  results the receiving server wrote, not ones a sender put in the message.
- **Filter action**: Rspamd's action when it took one (add header, reject).

The rows are drawn by Bulwark like the panel's own (`onEmailDetailRows`), in
the reader and on phones. When the details show no Authentication & security
block for a message, the rows stand at the bottom under **Spam check**.

Headers read: `X-Spam-Status`, `X-Spam-Score`, `X-Spam-Flag`,
`X-Rspamd-Score`, `X-Spamd-Result`, `X-Rspamd-Action` (or `X-Spam-Action`),
`X-Spam-AI` and `X-Spam-LLM`.

## Settings

| Setting | Default | Effect |
| --- | --- | --- |
| Show it for clean mail too | on | Off: the row shows only for suspicious mail and spam. |

## Permissions

- `email:read`: the message's headers and sender checks.
- `ui:email-details`: the rows in the message details.

Needs Bulwark 1.24.0 or later.

## Build

From the repo root: `node scripts/build.mjs spam-score`.
