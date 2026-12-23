# Game Scorer

A tactile, multiplayer-ready tabletop scorekeeper for **Farkle**, **Dutch Blitz**, **3-13**, **Yacht Dice**, and **Any Game**. Works offline as an installable PWA, syncs to a shared cloud scorebook, and hosts real-time multi-device **Live Tables** with room codes, QR invites, and TV spectator mode.

## Highlights

- **Night Table & Scorepad themes** — warm walnut, felt play-mat, card stock, and brass default theme plus an optional ruled-paper **Scorepad** light theme, self-hosted **Fraunces** + **Rubik** typography, bespoke SVG game glyphs, and deterministic color+shape player tokens.
- **Choreographed motion & audio** — rolling odometer scores, FLIP rank-reorder with brass crown hand-off, spring bottom sheets, synthesized Web Audio effects, haptics, full **VictoryStage** podium + confetti + shareable PNG result cards, and first-class reduced-motion support.
- **Live Table multiplayer lobbies** — open a table with a 6-character code & local SVG QR code so everyone scores from their own phone:
  - **Self-score**, **Host-managed**, or **Open collaborative** modes with synchronized round **Reveal**
  - Live **Farkle Turn Tracker** broadcast ticker, hold-to-call **BLITZ!** / **I'm out!** alerts, ephemeral reactions, and **TV Spectator Mode** (`/lobby/:code?view=tv`)
  - **Three transports behind one protocol:** works immediately on GitHub Pages via **Supabase Realtime** (zero new SQL required), offline multi-tab **Local Demo** (`BroadcastChannel`), and an authoritative **Cloudflare Workers + SQLite Durable Object** (`workers/lobby-worker/`).
- **Five built-in games**:
  - **Farkle** — multi-roll Turn Tracker with exact multiset bust-risk odds, Hot Dice streaks, and configurable house rules.
  - **Dutch Blitz** — fast `+1`/`+5` card tapper, `0–10` Blitz pile rail, and full-screen "Count my pile" counter.
  - **3-13** — persistent flipping gold-foil Wild Card badge, 11-round progression rail (`3..K`), and card-hand penalty counter.
  - **Yacht Dice** — 5-dice picker that auto-scores all 13 categories, highlights your best 3 plays, tracks the upper-section `+35` bonus, and renders a full scorecard grid.
  - **Any Game** — universal scorekeeper with high/low scoring, target/rounds/manual finish, quick-start presets, and custom saved presets.
- **Data storytelling** — interactive **Score Race** SVG progression charts, mini sparklines, **Leaderboard** podium with filters, **Player Cards** (form strip, streaks, rivalries/nemesis/favorite victim), and **Game Night** session grouping.

## Running locally

```bash
npm install
npm run dev
```

For cloud scorebook sync and phone-to-phone Supabase Realtime lobbies, create an uncommitted `.env.local`:

```bash
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_…
```

Without these variables, the app runs 100% locally and offers **Local multi-tab demo** lobbies so you can test multiplayer across browser tabs offline.

### Cloud sync & secret boundaries

The shared scorebook is **public and editable** by anyone using the configured publishable key; edits apply immediately to a local cache and queue into an outbox for retry. Only `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and optional public lobby routing variables (`VITE_LOBBY_DEFAULT`, `VITE_LOBBY_WORKER_URL`) belong in frontend or GitHub Pages build settings. Never put a **service-role** key, **database password**, or other privileged credential in frontend code or `VITE_*` variables.

## Testing, icons & building

```bash
npm test                                    # Full unit + integration + lobby suite
npm --prefix workers/lobby-worker test      # Cloudflare Worker + Durable Object suite
npm run icons                               # Regenerate PWA PNGs from assets/*.svg
npm run build && npm run assert:build       # Root build verification
BUILD_BASE=/game-scorer/ npm run build && BUILD_BASE=/game-scorer/ npm run assert:build
```

## Database migration (for Yacht Dice & Any Game cloud sync)

Existing Supabase databases keep syncing Farkle, Dutch Blitz, and 3-13 automatically — new game types gracefully defer until you push the additive catalog migration:

```bash
npm run validate:migration
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db lint --linked
npx supabase db push --linked
```

## Cloudflare deployment (optional upgrade)

The app deploys to GitHub Pages automatically on push to `main` (`.github/workflows/deploy.yml`). Whenever you want authoritative edge WebSockets (Durable Objects) or a custom Cloudflare Pages domain on your Cloudflare Workers Paid plan, follow [docs/CLOUDFLARE_SETUP.md](./docs/CLOUDFLARE_SETUP.md).
