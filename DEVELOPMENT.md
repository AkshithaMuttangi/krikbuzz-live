# Krikbuzz Live — Developer Setup & Operations Guide

Step-by-step guide for setting up, running, testing, debugging, and modifying Krikbuzz Live locally. Every command matches an actual script in [package.json](./package.json).

---

## 1. Prerequisites

| Tool | Notes |
| --- | --- |
| **Node.js** | Developed and tested on `v24.13.0` (modern LTS Node 20+/22+/24+ supported; `package.json` uses `"type": "module"`). |
| **npm** | Tested on `11.6.2`. |
| **Git** | Required for cloning and version control. |
| **PostgreSQL** | Recommended: free cloud database on [Neon](https://neon.tech) (or a local PostgreSQL instance). |
| **Google Gemini API Key** | Optional for offline development/testing; required for live Gemini commentary, chat moderation, and Ask the Match phrasing. |

---

## 2. Clone & Install

```bash
git clone https://github.com/AkshithaMuttangi/krikbuzz-live.git
cd krikbuzz-live
npm install
```

---

## 3. Configure `.env`

Create a local `.env` from the committed template:

```bash
# macOS / Linux / Git Bash
cp .env.example .env

# Windows PowerShell
Copy-Item .env.example .env
```

Never commit `.env` (it is already listed in `.gitignore`).

### A. Neon PostgreSQL Connection String (`DATABASE_URL`)
1. Sign in at [neon.tech](https://neon.tech) and create a project on the Free plan.
2. Copy the **Connection String** from the Neon dashboard (pooled or direct URL both work):
   ```text
   DATABASE_URL=postgresql://USER:PASSWORD@ep-your-project.region.aws.neon.tech/neondb?sslmode=verify-full
   ```
   *(Neon URLs with `?sslmode=require` also work; `pg` emits a deprecation warning recommending `sslmode=verify-full` for future `pg` v9 compatibility.)*
3. For a local PostgreSQL server without TLS, append `?sslmode=disable` (or connect via `localhost` / `127.0.0.1`).

### B. Generate `JWT_SECRET`
The server refuses to start without `JWT_SECRET`. Generate a strong random secret:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Paste the output into `.env`:
```text
JWT_SECRET=<generated-hex-string>
```

### C. Configure `GEMINI_API_KEY`
1. Generate an API key in [Google AI Studio](https://aistudio.google.com/).
2. Paste it into `.env` (backend only — **never** prefix with `VITE_`):
   ```text
   GEMINI_API_KEY=<your-gemini-key>
   GEMINI_MODEL=gemini-3.5-flash-lite
   AI_TIMEOUT_MS=5000
   ```
3. To develop with zero Gemini usage, leave `GEMINI_API_KEY=` empty. Commentary and Ask the Match will use deterministic fallbacks, and chat moderation will use the deterministic safety filter.

### D. Optional Simulator Controls
```text
SIM_ENABLED=true          # Set false to drive deliveries manually via Admin controls
SIM_INTERVAL_MS=2500      # Raise (e.g. 6000) to lower simulated delivery frequency
SIM_OVERS_PER_INNINGS=6
```

---

## 4. Database Migration & Seeding

Initialize all 7 PostgreSQL tables, indexes, constraints, the `demo` match, and the seeded admin/fan accounts:

```bash
# Run directly against TypeScript source
npm run db:migrate:dev

# Or run compiled migration (after npm run build)
npm run db:migrate
```

Both commands are **idempotent** (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `ON CONFLICT DO NOTHING`). Running them multiple times will not duplicate rows or delete match history.

*(The server also runs `initDatabase()` automatically on startup.)*

---

## 5. Run the Development Server

```bash
npm run dev
```

- Runs `dev:server` (`tsx watch server/index.ts`) on **`http://localhost:4000`** (`ws://localhost:4000/ws`)
- Runs `dev:client` (`vite`) on **`http://localhost:5173`**
- Vite proxies `/api` and `/ws` to `http://localhost:4000` (see `vite.config.ts`).

To run only one side:
```bash
npm run dev:server
npm run dev:client
```

---

## 6. Production Build & Start

```bash
npm run build   # Runs build:client (vite build) + build:server (tsc -p tsconfig.server.json)
npm start       # Runs node dist-server/index.js
```

On Render (with `NODE_ENV=production` set in environment variables), use:
```bash
npm ci --include=dev && npm run build
```
so `vite`, `typescript`, and `@tailwindcss/vite` (`devDependencies`) are installed during the build step.

---

## 7. Typecheck & Tests

```bash
# Typecheck frontend (tsconfig.json) and backend (tsconfig.server.json)
npm run typecheck

# Run all 8 Vitest suites against embedded WASM PostgreSQL (@electric-sql/pglite)
npm test
```

To run the test suite against a dedicated **live** PostgreSQL / Neon test branch (do **not** point at a production database):
```bash
# PowerShell
$env:TEST_DATABASE_URL = 'postgresql://USER:PASSWORD@HOST/testdb?sslmode=verify-full'
npm test

# bash
TEST_DATABASE_URL="postgresql://USER:PASSWORD@HOST/testdb?sslmode=verify-full" npm test
```

---

## 8. Common Setup Errors & Fixes

| Error | Cause | Fix |
| --- | --- | --- |
| `Missing required environment variable: JWT_SECRET` | `.env` missing or `JWT_SECRET` blank | Copy `.env.example` to `.env` and generate a secret (§3B). |
| `Missing required environment variable: DATABASE_URL` | `DATABASE_URL` unset | Add your Neon or local PostgreSQL connection string to `.env` (§3A). |
| `getaddrinfo ENOTFOUND ep-...neon.tech` | No internet/DNS, VPN block, or mistyped hostname | Verify network access and re-copy the host from the Neon dashboard. |
| `password authentication failed for user ...` | Wrong password or unencoded special chars in URL | Reset password in Neon or URL-encode special characters (`@`, `:`, `/`, `?`, `#`). |
| `vite: not found` during Render build | `NODE_ENV=production` caused `npm ci` to skip `devDependencies` | Change Render Build Command to `npm ci --include=dev && npm run build`. |
| Vite `ECONNREFUSED` proxy errors on first second of `npm run dev` | Frontend booted ~1–3s before backend finished Neon TLS handshake | Harmless on startup — wait 2–3s and refresh. |
| `[ai] Gemini ... 404 ... no longer available` | Outdated `GEMINI_MODEL` in `.env` | Set `GEMINI_MODEL=gemini-3.5-flash-lite` in `.env`. |
| `[ai] Gemini ... 429 quota/rate limit; backing off` | Free-tier Gemini quota exhausted | Normal backoff kicks in (`10s` → `5m`). Pause simulator or raise `SIM_INTERVAL_MS`. Commentary & Ask fall back; chat moderation returns `503` (fail-closed). |
| `Chat moderation is temporarily unavailable` (`503`) | Gemini is configured but in backoff / unreachable | Wait for backoff to clear, check `GEMINI_API_KEY` quota, or unset `GEMINI_API_KEY` for offline deterministic mode. |
| `EBUSY` on Windows during `npm install`/`uninstall` | Running `node`/`tsx` server holds a file lock | Stop `npm run dev` first (`Ctrl+C`), then retry. |

---

## 9. Database Inspection & Troubleshooting

- **Neon SQL Editor (read-only checks):**
  ```sql
  SELECT
    (SELECT COUNT(*) FROM users) AS users_count,
    (SELECT COUNT(*) FROM matches) AS matches_count,
    (SELECT COUNT(*) FROM balls) AS balls_count,
    (SELECT COUNT(*) FROM commentary) AS commentary_count,
    (SELECT COUNT(*) FROM predictions) AS predictions_count,
    (SELECT COUNT(*) FROM chat_messages) AS chat_count;

  SELECT seq, innings, over_number, ball_number, runs, extras, extra_type, is_wicket, is_legal, batter, bowler
  FROM balls
  WHERE match_id = 'demo'
  ORDER BY seq DESC
  LIMIT 10;
  ```
- **Inspect live server AI diagnostics** (no secrets exposed):
  ```bash
  curl http://localhost:4000/api/matches
  ```
  Check `meta.aiEnabled`, `meta.aiModel`, `meta.aiStats` (`inBackoff`, `backoffRemainingMs`, `geminiCallsMade`, `cacheHits`, `skippedNonMilestone`), and `meta.connectedClients`.
- **Health endpoint:**
  ```bash
  curl http://localhost:4000/api/health
  # Expected: {"status":"ok"}
  ```

---

## 10. Safely Modifying & Verifying Changes

1. Make minimal, focused edits in `src/` or `server/`.
2. Never change `server/routes.ts` paths, WebSocket event names, or database constraints without updating tests and documentation.
3. Run the verification trio before committing:
   ```bash
   npm run typecheck && npm test && npm run build
   ```
4. Check `git status` and `git diff` to ensure `.env`, `DEMO_CREDENTIALS.md`, `data/`, `dist/`, and `dist-server/` remain excluded.
