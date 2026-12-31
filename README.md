<a href="https://livekit.io/">
  <img src="./.github/assets/livekit-mark.png" alt="LiveKit logo" width="100" height="100">
</a>

# LiveKit Meet

<p>
  <a href="https://meet.livekit.io"><strong>Try the demo</strong></a>
  •
  <a href="https://github.com/livekit/components-js">LiveKit Components</a>
  •
  <a href="https://docs.livekit.io/">LiveKit Docs</a>
  •
  <a href="https://livekit.io/cloud">LiveKit Cloud</a>
  •
  <a href="https://blog.livekit.io/">Blog</a>
</p>

<br>

LiveKit Meet is an open source video conferencing app built on [LiveKit Components](https://github.com/livekit/components-js), [LiveKit Cloud](https://cloud.livekit.io/), and Next.js. It's been completely redesigned from the ground up using our new components library.

![LiveKit Meet screenshot](./.github/assets/livekit-meet.jpg)

## Tech Stack

- This is a [Next.js](https://nextjs.org/) project bootstrapped with [`create-next-app`](https://github.com/vercel/next.js/tree/canary/packages/create-next-app).
- App is built with [@livekit/components-react](https://github.com/livekit/components-js/) library.

## Demo

Give it a try at https://meet.livekit.io.

## Dev Setup

Steps to get a local dev setup up and running:

1. Run `pnpm install` to install all dependencies.
2. Copy `.env.example` in the project root and rename it to `.env.local`.
3. Update the missing environment variables in the newly created `.env.local` file.
4. Run `pnpm dev` to start the development server and visit [http://localhost:3000](http://localhost:3000) to see the result.
5. Start development 🎉

## Standalone calls API

Deck can create scheduled LiveKit rooms without a database. Configure the server-only variables in
`.env.example`: `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `CALLS_API_KEY`,
`CALLS_LINK_SECRET` (at least 32 characters), `CALLS_PUBLIC_URL`, and the optional
`CALL_JOIN_GRACE_MINUTES` (default: `10`). None of these values is exposed to the browser.

### Create a room

`POST /api/rooms` requires `Authorization: Bearer <CALLS_API_KEY>` and a JSON body:

```json
{
  "title": "Project meeting",
  "startsAt": "2027-01-15T15:00:00.000Z",
  "endsAt": "2027-01-15T16:00:00.000Z"
}
```

The title must contain 1-120 characters. Both dates must be ISO-8601 date-times, `endsAt` must be
later than `startsAt`, and the call cannot last more than 12 hours.

A successful request returns `201`:

```json
{
  "roomName": "sala-<uuid>",
  "title": "Project meeting",
  "startsAt": "2027-01-15T15:00:00.000Z",
  "endsAt": "2027-01-15T16:00:00.000Z",
  "hostUrl": "https://calls.example.com/join/<hostCode>",
  "guestUrl": "https://calls.example.com/join/<guestCode>"
}
```

Each code has the form `c.<payload base64url>.<signature base64url>`. The decoded payload is:

```json
{
  "v": 1,
  "room": "sala-<uuid>",
  "role": "host",
  "title": "Project meeting",
  "nbf": 1768556400,
  "exp": 1768560000
}
```

`nbf` and `exp` are Unix timestamps in seconds. The signature is HMAC-SHA256 with
`CALLS_LINK_SECRET` over the exact string `calls-link:<payload base64url>`.

### Join a room

`POST /api/join` accepts either role code and an optional display name:

```json
{
  "code": "c.<payload>.<signature>",
  "name": "Ada"
}
```

The API verifies the signature and allows access from `nbf - grace` through `exp + grace`,
inclusive. It returns `200` with a LiveKit token valid for 15 minutes:

```json
{
  "serverUrl": "wss://livekit.example.com",
  "token": "<jwt>",
  "roomName": "sala-<uuid>"
}
```

Host tokens include `roomAdmin`; guest tokens do not. Participant identities are
`<role>-<uuid>`. If `name` is omitted or blank, the display name is `Anfitrión` for a host and
`Invitado` for a guest. The endpoint allows 20 attempts per IP every 5 minutes.

The `/join/[code]` client sends only codes beginning with `c.` to this endpoint. Existing two-part
hub codes continue to use `NEXT_PUBLIC_HUB_URL` and `POST /calls/join` unchanged.

### Errors

Error responses use `{ "error": { "code", "message" } }`; `UNAUTHORIZED` only includes `code`.

| Endpoint     | Status | Code               | Reason                                                 |
| ------------ | -----: | ------------------ | ------------------------------------------------------ |
| `/api/rooms` |    401 | `UNAUTHORIZED`     | Missing or incorrect bearer key                        |
| Both         |    400 | `VALIDATION_ERROR` | Invalid JSON, fields, dates, or duration               |
| `/api/join`  |    403 | `INVALID_CODE`     | Missing, malformed, or incorrectly signed code         |
| `/api/join`  |    403 | `CALL_ENDED`       | Current time is after the grace window                 |
| `/api/join`  |    429 | `RATE_LIMITED`     | More than 20 attempts from one IP in 5 minutes         |
| Both         |    500 | `INTERNAL_ERROR`   | Missing server configuration or token creation failure |

### Waiting room

The host link opens the room at any time until the window ends. A guest who
arrives before the window joins the waiting room: `/api/join` answers with
`"waiting": true` and a token without publish, subscribe or data permissions.
The host sees the waiting guests in the call and admits or rejects them:

```http
POST /api/admit
Content-Type: application/json

{"code": "c.<host code>", "identity": "guest-<uuid>", "action": "admit"}
```

`admit` grants the permissions; `reject` removes the guest from the room. Only
a host code is accepted (`403 INVALID_CODE` otherwise); a LiveKit failure
answers `502 LIVEKIT_ERROR`.

### Managed rooms (Deck «Salas»)

`POST /api/rooms` with `{"managed": true, "title", "access": "public|restricted|password", "expiresAt"?}`
creates a room without an event. Its links open now; on every join calls-deck asks
Deck (`DECK_URL`, same `CALLS_API_KEY`) at `POST /api/calls/rooms/check` whether the
room is still open, sends the guest's password if the room asks for one, and lets Deck
mark the room as used. In a `restricted` room every guest waits for the host.

### Docker

The multi-stage `Dockerfile` uses Node 22 and pnpm, builds Next.js in standalone mode, and starts
the production server on port `3000`:

```sh
docker build -t calls-deck .
docker run --rm -p 3000:3000 --env-file .env.local calls-deck
```
