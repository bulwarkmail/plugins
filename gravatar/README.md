# Gravatar avatars

Shows the Gravatar picture of people who have one, in the message list and the reader. It feeds the
webmail's avatar pipeline through the `onAvatarResolve` hook and leaves addresses another avatar
plugin already answered alone.

Needs Bulwark Mail 1.24.0 or later.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| Image size | 160 px | Size of the picture (16 to 512). Larger pictures look sharper on high-resolution screens. |
| Highest rating shown | Suitable for everyone | Pictures rated above this are not shown. |
| Without a picture | The app's initials | What shows for an address without a Gravatar: the webmail's own initials, or one of Gravatar's generated images. |

A change applies at once, without reloading the page.

## How it works

- SHA-256 of the address through Web Crypto; the request goes through the webmail (`api.http.fetch`,
  allowed for `https://gravatar.com` in `httpOrigins`).
- With "The app's initials" a HEAD request checks that a picture exists (3 s at most).
- The webmail remembers the results per account: 7 days for a picture, 1 day for none. The plugin
  keeps them in memory only; a change of the settings starts afresh.
- Lookups for the same address at the same time share one request.

## Build

From the repository root: `node scripts/build.mjs gravatar` writes `gravatar/gravatar.zip`;
`npx vitest run gravatar` runs the tests.
