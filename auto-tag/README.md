# Auto tag

Tags new mail as **Newsletter**, **Invoice** or **GitHub** while the webmail is open. The tags are
the app's own: they show in the message list and under Tags in the sidebar, and you can rename or
recolour them in Settings like any tag.

- Newsletter: mail with an unsubscribe link (the `List-Unsubscribe` header), from a sender with
  "newsletter" in its address, or with "weekly digest" or "monthly update" in the subject.
- Invoice: mail whose subject names an invoice, a receipt or an order confirmation.
- GitHub: mail from GitHub's notification address.

Each rule can be turned off in the plugin's settings. The first rule that matches tags the message.
Mail that arrives while no webmail tab is open is not tagged.

Removing the plugin removes the tags it added; the messages keep their keywords, as when you delete
a tag in Settings.

Needs Bulwark Mail 1.24.0 or later.

## How it works

- `activate` registers the tags with `api.keywords.add` (needs `settings:write`); tags that exist
  already are left as they are.
- `onNewEmailReceived` tries the rules that need only the subject and sender first; only when
  they found nothing does it read the `List-Unsubscribe` header with `api.email.getHeaders`. It
  tags with `api.email.setKeyword` (`$label:newsletter` and so on, needs `email:write`).
- `onUninstall` removes the tags with `api.keywords.remove`.

## Build

From the repository root: `node scripts/build.mjs auto-tag` writes `auto-tag/auto-tag.zip`;
`npx vitest run auto-tag` runs the tests.
