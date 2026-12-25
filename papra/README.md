# Papra

Attach documents from [Papra](https://papra.app/) to the message you are writing, and save attachments and whole messages to Papra.

## What it does

- **From Papra** in the composer's Attach menu opens a list of your documents, newest first, with their date and tags. Type to search names and text with Papra's own search, switch organization when you are in more than one, open a document in Papra, tick documents and click Attach: they go into the message you are writing. The documents you saw last show at once while the list asks Papra for the current ones.
- **Save to Papra** in an attachment's menu, and **Save message to Papra** in the message's More menu (the whole message as an `.eml` file). With one organization the file goes straight there; with several, a dialog asks which one, starting with the one picked last. Messages in team and shared mailboxes are read from that mailbox.
- **Settings > Add-ons > Papra**: Connect while no account is connected, and the organization to start with when there are several. The choice follows the account to other browsers where Bulwark syncs plugin settings.

### Size limit

Files go through the browser: the plugin downloads a document from Papra through the webmail's proxy and uploads it to the mail server, and the other way round for Save to Papra. Anything over 25 MB is refused before it is downloaded, with a message that names the file and says to attach it from the computer instead.

## Setting it up

Each user connects their own Papra account in Settings > Add-ons > Papra, or the first time they use one of its entries. The API key is typed into Bulwark's own Connect dialog and kept on the webmail server; the plugin never sees it. In Papra, an API key is made under Settings > API keys.

Once connected, the account shows under Connected accounts on the same page, with Disconnect. Disconnecting removes the key from Bulwark only: it stays in Papra, and the plugin says so. Delete it in Papra if nothing else uses it. Removing the plugin does the same.

The administrator can enter the server URL in the plugin's admin settings so users don't have to type it. Papra can sit under a path (`https://example.com/papra`) when the administrator enters that URL; a server a user types must serve Papra at the root of its address.

A Papra server on a private address (a LAN IP, a `.lan` or Docker host name) must be listed in the webmail's `PLUGIN_PROXY_PRIVATE_ORIGINS`, or the webmail refuses to connect to it.

### API key permissions

| Papra permission | Why |
| --- | --- |
| `organizations:read` | Checking the key when connecting, and the list of organizations. |
| `documents:read` | Listing, searching and attaching documents. |
| `documents:create` | Save to Papra. |

Tags come with the documents, so `tags:read` is not needed. The plugin never changes or deletes anything in Papra.

## Permissions

| Permission | Why |
| --- | --- |
| `http:proxy` | Every call to Papra goes through the webmail's server proxy, which adds the API key. |
| `email:read` | The Save to Papra entries on attachments and in the message toolbar, and the subject for the `.eml` file name. |
| `email:blob-read` | The bytes of the attachment or of the whole message to upload. |
| `email:blob-write` | Uploads a document to the mail server to attach it. |
| `ui:composer-toolbar` | From Papra in the composer's Attach menu. |
| `ui:toolbar` | Save message to Papra with the message's actions. |
| `ui:settings-section` | Connect and the organization in Settings. |

Credential: `personal` (user), sent as `Authorization: Bearer <key>`.

## Privacy

Nothing goes to Papra without a user action. Saving sends the one attachment, or the whole message, to the organization picked. Browsing sends the search text to the user's own Papra server. The plugin stores the organization picked last, and in this browser the names, dates, tags and ids of the newest documents and the organizations it showed last (no files), so the list draws at once; they go with Disconnect, with the plugin and with sign-out.

Needs Bulwark 1.24.0 or later.
