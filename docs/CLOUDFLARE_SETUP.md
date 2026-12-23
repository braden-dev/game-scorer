# Cloudflare lobby setup

Use this when you want a server to keep the table alive during a host disconnect. The scorebook can stay on Supabase and the website can stay on GitHub Pages. The local demo needs only two tabs at the same origin.

[Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) starts at **$5 USD per account per month**. Usage above included allowances can cost more. The Worker uses one [SQLite Durable Object](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) per room and [hibernating WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/).

## 1. Test locally

Use Node.js 22.19+ and run these commands from the repository root.

```sh
npm ci
cd workers/lobby-worker
npm ci
npm test
npm run dev
```

In another terminal at the repository root, start Vite with the local Worker.

```sh
VITE_LOBBY_DEFAULT=worker VITE_LOBBY_WORKER_URL=http://localhost:8787 npm run dev
```

Open `http://localhost:5173/lobby` in two tabs. Create a room, join from the other tab and submit a score. Reload the guest tab and verify the same seat returns. A Worker room code begins with S through Z or 2 through 7.

## 2. Deploy the lobby

1. Select the Cloudflare account and Workers plan you intend to use. In `workers/lobby-worker/wrangler.toml`, change `name` if needed. Keep the `LOBBIES` binding, `GameLobbyDO` class and `new_sqlite_classes` migration together.
2. Replace the development value of `ALLOWED_ORIGINS` with your exact frontend origins, separated by commas. For a site at `https://example.github.io/game-scorer/`, the origin is `https://example.github.io`. Include each production domain you use. Omit paths, trailing slashes and wildcards.
3. Run the following from `workers/lobby-worker`. Confirm the intended account with `whoami` before deploying.

```sh
npx wrangler login
npx wrangler whoami
npm run dry-run
npm run deploy
```

4. Copy the HTTPS origin printed by Wrangler. Check the endpoint, replacing the example hostname with your deployment.

```sh
curl -fsS https://game-scorer-lobby.example.workers.dev/v1/health
```

Expect `{"ok":true,"version":1}`. A health response alone does not exercise browser access. Test a real room from the deployed frontend after the next step.

## 3. Configure the frontend build

Set both **public build variables** and rebuild. Use the Worker origin alone. The client adds the API path and selects WSS.

```dotenv
VITE_LOBBY_DEFAULT=worker
VITE_LOBBY_WORKER_URL=https://game-scorer-lobby.example.workers.dev
```

For GitHub Pages, add both values in repository Actions variables and pass each variable into the Vite build step's `env` block. Keep the existing `BUILD_BASE`. For Cloudflare Pages, use the project's build variables. Never put a Cloudflare API token, Supabase service-role key or database password in any `VITE_*` variable.

Existing codes always route by their first character. With no Worker selected, the app prefers configured Supabase Realtime and otherwise uses local tabs. Supabase Realtime needs no new lobby tables. Apply the scorebook game-type migration separately to publish Custom and Yacht games to the database. Older databases keep those games queued locally.

## 4. Optional Cloudflare Pages and custom domain

1. In **Workers & Pages**, create a Pages project from the Git repository. Use the repository root, `dist` as output and `npm run build && npm run assert:build` as the build command.
2. Set `DEPLOY_TARGET=cloudflare-pages` and `BUILD_BASE=/`. Include the two lobby variables above. To keep scorebook sync, also copy the public `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` values. Redeploy after changing build variables.
3. Add your project’s `https://<project>.pages.dev` origin to the Worker allowlist and redeploy the Worker. Test a direct reload at `/lobby/<code>?view=tv`. The build intentionally omits a top-level `404.html` so [Pages can serve the SPA fallback](https://developers.cloudflare.com/pages/configuration/serving-pages/).
4. Open the Pages project’s **Custom domains** tab and add the domain first. For an apex domain, use Cloudflare nameservers. For a subdomain with external DNS, add the CNAME to `<project>.pages.dev` after associating it in Pages. See [Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/).
5. Add the custom HTTPS origin to `ALLOWED_ORIGINS`, redeploy the Worker, and verify creation, guest join and host refresh at the new domain. Browser storage is origin-specific. Export local-only history before moving the site and finish active rooms on their original origin.

## Access and operating limits

Anyone with the code can join as a guest. Origin checks protect browser access but cannot authenticate a person. Treat the link as an invitation, avoid sensitive player names and use Cloudflare rate limits for a public deployment. The server checks seat and host permissions on every command. Credentials are scoped to a browser tab. Each WebSocket needs a fresh one-time ticket. A disconnected host has 45 seconds to return before another connected player can become host. Rooms expire after 24 hours of inactivity.
