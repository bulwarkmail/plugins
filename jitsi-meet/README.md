# Jitsi Meet Plugin

Adds **Add Jitsi meeting** to the calendar event form and **Join as moderator** to the event's details. Meeting URLs are generated server-side by a sidecar service, which handles room name generation, optional JWT signing, and user authentication via OIDC.

Needs Bulwark Mail 1.24.0 or later.

## Architecture

The plugin has two parts:

- **Client** (`src/`): declares the two buttons as data (`api.ui.setActions` on `calendar-event-actions` and `calendar-event-detail`), which the calendar draws itself, on phones too. The calendar shows Add only on an event without a meeting link and Join only on an event whose link is on your Jitsi server (`notMeetingLink`, `hasMeetingLink`). On click it sends an authenticated `POST /api/jitsi` request to the sidecar; Add answers the form with `{ virtualLocation }`.
- **Server sidecar** (`server/`) — A Node.js HTTP service that verifies the user's OIDC Bearer token, generates a unique Jitsi room name, and, with JWT auth, signs a short-lived moderator token for the organizer when they join.

## Setup

### 1. Deploy the Sidecar

The sidecar runs as a separate service. Build and run with Docker:

```bash
cd server
docker build -t jitsi-meet-sidecar .
docker run -d \
  -e OIDC_ISSUER_URL=https://zitadel.example.com \
  -e JITSI_URL=https://meet.example.com \
  -e JITSI_JWT_SECRET=your-jitsi-jwt-secret \
  -p 3001:3001 \
  jitsi-meet-sidecar
```

#### Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `OIDC_ISSUER_URL` | **Yes** | OIDC issuer URL (e.g. your Zitadel instance). Bearer tokens are verified by calling its userinfo endpoint (found through `/.well-known/openid-configuration`). |
| `OIDC_AUDIENCE` | No | The client ID Bulwark Mail signs in with at your identity provider. The sidecar then accepts only access tokens issued for it. See [Sign-in requirement](#sign-in-requirement). |
| `JITSI_URL` | **Yes** | Base URL of your Jitsi Meet instance (e.g. `https://meet.example.com`). |
| `JITSI_JWT_SECRET` | No | HMAC-SHA256 secret for signing Jitsi room JWTs. Only needed when your Jitsi instance uses JWT authentication. See [Moderator rights](#moderator-rights). |
| `PORT` | No | Port the sidecar listens on (default: `3001`). |

### 2. Configure Reverse Proxy

The sidecar must be reachable at `/api/jitsi` on the same origin as Bulwark Mail. The plugin cannot make network requests itself: it calls `api.http.post('/api/jitsi', ...)`, and the webmail sends that same-origin request for it with the signed-in user's `Authorization` header. The manifest's `apiPostPaths` allows exactly this path. A reverse proxy in front of both the webmail and the sidecar routes this path to the sidecar while everything else goes to the webmail.

For example, with nginx:

```nginx
server {
    listen 443 ssl;
    server_name mail.example.com;

    # Jitsi sidecar — must come before the catch-all
    location /api/jitsi {
        proxy_pass http://jitsi-sidecar:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Bulwark Mail (Next.js)
    location / {
        proxy_pass http://bulwark-webmail:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

In Docker Compose, both services share a network so the proxy can reach them by service name:

```yaml
services:
  webmail:
    image: bulwark-webmail
    # ...

  jitsi-sidecar:
    build: ./jitsi-meet/server
    environment:
      - OIDC_ISSUER_URL=https://zitadel.example.com
      - JITSI_URL=https://meet.example.com
      # - OIDC_AUDIENCE=bulwark-client-id
      # - JITSI_JWT_SECRET=your-secret

  nginx:
    image: nginx
    ports:
      - "443:443"
    volumes:
      - ./nginx.conf:/etc/nginx/conf.d/default.conf
    depends_on:
      - webmail
      - jitsi-sidecar
```

The key point is that the browser never contacts the sidecar directly. It only sees `mail.example.com/api/jitsi`, and the reverse proxy forwards that request (including the `Authorization` header) to the sidecar internally.

### Sign-in requirement

The sidecar accepts only `Authorization: Bearer` tokens, which it verifies against `OIDC_ISSUER_URL`. That header is only sent when users sign in to Bulwark Mail with OAuth/OIDC. With password login the webmail sends Basic credentials instead, the sidecar answers 401, and the button shows an error. Use this plugin only on deployments where users sign in through your OIDC provider.

Without `OIDC_AUDIENCE`, the sidecar accepts an access token your identity provider issued to any of its applications, so each of them can ask for meeting links, moderator links included, for the user who signed in there. Set `OIDC_AUDIENCE` to Bulwark Mail's client ID to accept only its tokens. The access token then has to be a JWT whose `aud`, `azp` or `client_id` is that ID. Some providers issue opaque access tokens unless told otherwise (in Zitadel, the application's token settings); with those the sidecar answers 401 to everyone.

### 3. Install the Plugin

Upload or deploy `jitsi-meet` through Admin → Plugins. No plugin configuration is needed; all settings are handled by the sidecar's environment variables.

### 4. Use

Open a calendar event form without a meeting link: **Add Jitsi meeting** sits under the meeting link field. Clicking it:

1. Asks first when the event's location holds a web address
2. Sends the event title to the sidecar with the user's OIDC Bearer token
3. The sidecar verifies the token and generates a room name
4. The meeting link is filled into the form; saving the event sends it

When the server has no sidecar behind `/api/jitsi`, the button says so in plain words and names the administrator as the one to set it up.

The link in the event is the plain room link, such as `https://meet.example.com/planning-1a2b3c4d-…`. It goes to every attendee with the invitation, so it never carries a token.

### Moderator rights

With `JITSI_JWT_SECRET` set, the room name ends in a tag made from the organizer's OIDC subject and the secret. **Join as moderator** in the event's details joins that room. The plugin learns your Jitsi server's address from the first link the sidecar gives it and keeps it with the account's settings; until then Join shows on every event with a meeting link and says so when the link isn't a Jitsi room made here. It asks the sidecar for a link with a Jitsi JWT for the organizer alone (their name and email, `moderator: true`, valid for one hour) and opens the meeting in a new tab. That link is never written into the event. The sidecar refuses it to anyone else, attendees who sign in to the same webmail included.

Attendees join with the plain link, so your Jitsi instance has to let people without a token in. With docker-jitsi-meet that is `ENABLE_GUESTS=1` next to the JWT settings: guests wait until someone with a token, such as the organizer, has joined.

Events made with version 1.3.1 or earlier carry the organizer's token in their link (`?jwt=…`). That token expired 24 hours after it was made; to send attendees the clean link, delete the `?jwt=…` part from the event's meeting link and save it. **Join as moderator** asks the sidecar for the room without the old token. Rooms made before 1.4.0 have no tag, so nobody can join those as moderator through the button.

## Building

From the repository root: `node scripts/build.mjs jitsi-meet` writes `jitsi-meet/jitsi-meet.zip`.

## Permissions

- `calendar:read`: the event's title and meeting link, when a button is clicked
- `ui:calendar-action`: the buttons in the event form and the event's details
- `http:post`: the authenticated request to the sidecar through the webmail
