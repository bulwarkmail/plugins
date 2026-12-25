# Libravatar avatars

Shows the [Libravatar](https://www.libravatar.org/) picture of people who have one, in the message
list and the reader. Libravatar is a federated Gravatar alternative. The plugin feeds the webmail's
avatar pipeline through the `onAvatarResolve` hook and leaves addresses another avatar plugin already
answered alone.

Needs Bulwark Mail 1.26.0 or later.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| Image size | 160 px | Size of the picture (16 to 512). Larger pictures look sharper on high-resolution screens. |
| Without a picture | The app's initials | What shows for an address without a Libravatar: the webmail's own initials, or one of Libravatar's generated images. |

A change applies at once, without reloading the page. Libravatar has no content rating.

## How it works

- SHA-256 of the address through Web Crypto; the request goes through the webmail (`api.http.fetch`)
  to `https://seccdn.libravatar.org`, Libravatar's central CDN. A browser can't do the DNS lookup
  that finds a domain's own Libravatar server, so domains that host their own and don't delegate to
  the CDN show no picture.
- With "The app's initials" a HEAD request checks that a picture exists (3 s at most).
- The webmail remembers the results per account: 7 days for a picture, 1 day for none. The plugin
  keeps them in memory only; a change of the settings starts afresh.

## Build

From the repository root: `node scripts/build.mjs libravatar` writes `libravatar/libravatar.zip`;
`npx vitest run libravatar` runs the tests.
