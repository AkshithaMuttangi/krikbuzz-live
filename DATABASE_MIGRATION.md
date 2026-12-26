# Database Migration Guide — SQLite to Neon PostgreSQL

Krikbuzz Live has been migrated from local SQLite (`better-sqlite3`) to **PostgreSQL (`pg`)** so it runs cleanly on **Render Free** with **Neon PostgreSQL Free** and **zero persistent disk required**.

## What Changed

| Area | Before (SQLite) | After (PostgreSQL) |
| --- | --- | --- |
| Driver | `better-sqlite3` (sync, local file) | `pg` (`Pool`, async, TLS/SSL for Neon) |
| Config env var | `DB_PATH=./data/krikbuzz.db` | `DATABASE_URL=postgresql://...?sslmode=require` |
| Placeholders | `?` | `$1, $2, ...` |
| Booleans | `INTEGER` (`0`/`1`) | Native `BOOLEAN` (`FALSE`/`TRUE`) |
| Timestamps | `TEXT` | Native `TIMESTAMPTZ` (serialized to ISO strings in API responses) |
| Upserts / ignores | `INSERT OR IGNORE` | `INSERT ... ON CONFLICT (...) DO NOTHING` |
| Unique violation | `SQLITE_CONSTRAINT_UNIQUE` | PostgreSQL error code `23505` |
| Aggregates | `SUM(bool_int)` | `COUNT(*) FILTER (WHERE ...)` + `Number(...)` cast so JSON fields remain numbers |
| Transactions | Sync `db.transaction()` | Async `db.withTransaction()` (`BEGIN` / `COMMIT` / `ROLLBACK` + `client.release()`) |
| Concurrency | SQLite file lock | Row-level locking (`SELECT ... FOR UPDATE`) + per-match promise mutex in simulator |
| WebSocket replay | Sync SQLite query | Async PG query with **synchronous** buffer registration before first `await` |
| Migrations CLI | Auto-init only | Auto-init on boot **and** standalone `npm run db:migrate` |

## Files Updated / Added
- `package.json` & `package-lock.json` — replaced `better-sqlite3` / `@types/better-sqlite3` with `pg` / `@types/pg` and devDependency `@electric-sql/pglite` for local WASM PostgreSQL tests.
- `server/config.ts` — replaced `dbPath` with required `databaseUrl` (`DATABASE_URL`).
- `server/db.ts` — PostgreSQL `Pool`, Neon-compatible SSL auto-detection, `withTransaction`, `initSchema`, idempotent `seedInitialData`, `isUniqueViolation`, `toIsoString`.
- `server/migrate.ts` — standalone idempotent schema + seed script (`npm run db:migrate`).
- `server/types.ts` — updated boolean row types (`is_wicket`, `is_legal`, `scored`, `paused`) and `TIMESTAMPTZ` types.
- `server/auth.ts`, `server/predictions.ts`, `server/chat.ts`, `server/ai.ts`, `server/matchQueries.ts`, `server/simulator.ts`, `server/ws.ts`, `server/routes.ts`, `server/index.ts` — fully migrated to async PostgreSQL queries and transactions.
- `tests/test-helper.ts`, `tests/*.test.ts`, `tests/persistence.test.ts` — updated for async PostgreSQL. Uses `TEST_DATABASE_URL` (live Neon/PG) when set, or embedded real WASM PostgreSQL (`@electric-sql/pglite`) by default.

## Setting Up Neon PostgreSQL Free (3 Minutes)

1. Go to [neon.tech](https://neon.tech) and create a free account.
2. Click **New Project** (choose a region closest to your Render service).
3. Copy the **Connection String** from the Neon dashboard:
   ```
   postgresql://USER:PASSWORD@ep-your-project.region.aws.neon.tech/neondb?sslmode=require
   ```
   - Neon works with both the direct and pooled (`-pooler`) URLs.
4. Set `DATABASE_URL` in your local `.env` file (never commit `.env`!):
   ```env
   DATABASE_URL=postgresql://USER:PASSWORD@ep-your-project.region.aws.neon.tech/neondb?sslmode=require
   ```
5. Initialize and verify tables + seed data (optional — the server also runs this automatically on boot):
   ```bash
   npm run build
   npm run db:migrate
   ```
   Running `npm run db:migrate` repeatedly is completely safe (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `ON CONFLICT DO NOTHING`).

## Deploying on Render Free (No Persistent Disk Needed)

1. Create or open your **Render Free Web Service** (`Runtime: Node`).
2. **Build Command:**
   ```bash
   npm ci --include=dev && npm run build
   ```
3. **Start Command:**
   ```bash
   npm start
   ```
4. **Health Check Path:** `/api/health`
5. **Environment Variables:**
   - `NODE_ENV=production`
   - `DATABASE_URL=<your Neon connection string with ?sslmode=require>`
   - `JWT_SECRET=<64+ char random secret>`
   - `GEMINI_API_KEY=<your Gemini API key>`
   - `GEMINI_MODEL=gemini-3.5-flash-lite`
   - `DEMO_ADMIN_EMAIL=<private admin email>`
   - `DEMO_ADMIN_PASSWORD=<strong unique admin password>`
   - `SIM_ENABLED=true`
   - `SIM_INTERVAL_MS=2500`
   - `SIM_OVERS_PER_INNINGS=6`
   - `CORS_ORIGIN=https://<your-service>.onrender.com` (or blank for same-origin only)
6. **Do NOT add `PORT` or `DB_PATH`**, and you no longer need a paid Render Disk.

## SSL Behaviour

`shouldUseSsl()` in `server/db.ts`:
- Disables SSL only when `sslmode=disable` or hostname is `localhost` / `127.0.0.1` / `::1`.
- Enables full TLS certificate verification (`{ rejectUnauthorized: true }`) for Neon and all hosted PostgreSQL endpoints.

## Running Tests Against Live Neon / PostgreSQL

By default `npm test` uses real embedded WASM PostgreSQL (`@electric-sql/pglite`) so tests run hermetically without external credentials:
```bash
npm test
```

To verify directly against a live Neon branch (recommended with a dedicated test branch/DB, not production data):
```bash
# PowerShell
$env:TEST_DATABASE_URL = 'postgresql://...?sslmode=require'
npm test
```

## Notes for Render Free Sleep/Wake
- Render Free spins down idle web services after ~15 minutes of inactivity. When a new request arrives, Render wakes the service, `server/index.ts` reconnects to Neon (`DATABASE_URL`), runs idempotent `initDatabase()`, resumes the `demo` simulator, and preserves **all** users, match scores, balls, predictions, leaderboard points, chat history, and commentary from Neon.
