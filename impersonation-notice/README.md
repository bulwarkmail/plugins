# Impersonation notice

Persistent top-of-app banner shown while a Stalwart master-user impersonation session is active. Pairs with Bulwark's built-in `/api/auth/impersonate` JWT route.

Needs Bulwark Mail 1.24.0 or later.

## What it does

When the active session is an impersonation, the plugin renders a strip across the very top of the app, above the navigation rail, sidebar and content, showing the mailbox being viewed and an optional "Back to platform" button.

Bulwark tells the plugin so directly; a username in Stalwart's master-user syntax `<target>%<master>` (someone signing in with it on the login page) counts too. Detection is automatic; admins only configure the platform return URL and the banner text. The strip is the app's own one-line info bar in the warning tone, so it follows light, dark and custom themes. Its text is in the user's language.

On a phone the strip stays one line: it says "Viewing alice@example.org" and puts its buttons into one menu.

## Returning to your own account

On Bulwark releases after 1.21.0, when the admin was signed in to the webmail before the handoff, the banner also has a **Return to my account** button. It ends the impersonation (the app password at Stalwart is deleted, as on sign-out) and signs back in to the accounts that were open before. The webmail keeps that session on its own server; the plugin only learns whether a return is possible (the `canReturn` slot prop) and asks for it with `api.user.returnToOwnAccount()`. When nothing is left to return to, the button is not shown, and if the session is gone by the time it is clicked, the webmail signs out instead. While the plugin draws this button, Bulwark leaves out its own return strip.

## How a platform hands users in

```
GET https://webmail.example.com/api/auth/impersonate?token=<HS256 JWT>
```

The server-side route (built into Bulwark) verifies the JWT, uses the master credentials once to create an app password for the target mailbox, signs in with it, and 303-redirects to `/`. The plugin then surfaces the impersonation status to the user.

The cryptographic configuration (signing secret, master credentials) lives in the Bulwark process environment, not in admin config. See the "Server-side configuration" section of the plugin admin page.

## Admin settings

On the plugin's page in the admin dashboard:

| Setting | Default | Notes |
| --- | --- | --- |
| Platform address (`returnUrl`) | _empty_ | An `https://` address, opened in a new tab by "Back to platform", which also signs out of the impersonated session. Empty hides the button. |
| Button label (`returnLabel`) | _empty_ | Empty shows "Back to platform" in each user's language. |
| Role after the mailbox (`actorRoleLabel`) | _empty_ | For example "as Platform Admin": "You are viewing alice@example.org as Platform Admin". Empty shows none. |

All settings are organisation-wide. The banner reads them with `api.config.get`, which needs no permission, and picks up a change without a reload (`api.config.onChange`).

## Permissions

- `account:read` — receive the session username and whether it is an impersonation (the banner slot's `username` and `impersonated` props)
- `auth:emit` — sign out when "Back to platform" is clicked
- `auth:impersonation-return` (optional, Bulwark releases after 1.21.0) — the "Return to my account" button: the `canReturn` prop and `api.user.returnToOwnAccount()`
- `ui:app-top-banner` — render the strip

## Building

From the repository root: `node scripts/build.mjs impersonation-notice` writes `impersonation-notice/impersonation-notice.zip`.
