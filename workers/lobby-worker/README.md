# Game Scorer lobby Worker

This package bundles the same plain JavaScript reducer and scoring rules as the app. Keep it inside the repository so Wrangler can follow imports into `../../src`. It needs Node.js 22.19 or later and its own lockfile.

```sh
cd workers/lobby-worker
npm ci
npm test
npm run dev
```

The test command builds with `npm run dry-run` and uses workerd through Miniflare. It exercises real WebSockets, SQLite storage, hibernation, host promotion, ticket consumption, alarms and expiry. Local development accepts the two Vite origins listed in `wrangler.toml`. For production, follow [Cloudflare setup](../../docs/CLOUDFLARE_SETUP.md) before running `npm run deploy`.

## Wire protocol

- `GET /v1/health` returns the protocol version. A browser origin must match `ALLOWED_ORIGINS`. Health also works without an Origin header.
- `POST /v1/rooms` accepts JSON game settings and players. A supplied six-character code must belong to the Worker partition. Omit the code for random allocation.
- `POST /v1/rooms/:code/join` accepts a name and optional spectator flag, or a saved `resume` object with roomId, memberId and token. A room code grants guest access. Only the original resume token can reclaim that membership.
- Both POSTs grant a member-specific handle and a single-use ticket lasting 30 seconds. Open `/v1/rooms/:code/ws?ticket=…` over WSS from the same origin. A new ticket replaces the earlier ticket for that member. Never put the persistent resume token into a URL or logs.
- The first message is a complete snapshot for that member. Send commands from `makeCommand` in `src/lib/lobby/protocol.js`. The server uses the authenticated socket attachment to choose the actor. Replies include an acknowledgement by command id, a fresh view where applicable and live events. A lost connection requires a new join ticket. The text message `ping` receives `pong` during hibernation.

Each code maps to one SQLite-backed `GameLobbyDO`. Inactivity expires rooms after 24 hours. The host has 45 seconds to return before an available player can take over. The same alarm also handles the four-second auto-lock and ticket cleanup. The Worker never stores Supabase keys or writes to the scorebook. Only the browser host can pass a completed match to the application.
