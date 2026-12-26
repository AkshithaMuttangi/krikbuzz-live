# AI Usage Log — Krikbuzz Live

This document is a transparent, engineering-focused **AI Usage Log** for **Krikbuzz Live** ([github.com/AkshithaMuttangi/krikbuzz-live](https://github.com/AkshithaMuttangi/krikbuzz-live)). It separates AI tools used **to build the project** from the Google Gemini AI features running **inside the application**, documents what was actually verified against source code, tests, database checks, and browser QA, and explicitly notes details that were not recorded or remain unverified.



## AI Tools Used

Three distinct roles are involved and should not be conflated:

- **ChatGPT (conversational development assistant):** Used for planning, architecture discussions, implementation guidance, debugging ideas, code review checklists, testing strategy, deployment planning, and documentation structure. Exact prompt transcripts and timestamps are not stored in this repository.
- **Antigravity (AI coding and repository-workflow assistant):** Used directly against the local workspace (`C:\Users\akshi\krikbuzz-live`) for repository inspection, code generation, SQLite → PostgreSQL migration, refactoring, AI quota/resilience engineering, security auditing, theme transformation, running compiler/test/build commands, automated browser QA, and documentation authoring.
- **Google Gemini via `@google/genai` (runtime application AI provider):** Integrated strictly on the backend to power milestone cricket commentary, chat moderation classification, and natural-language verbalization of verified PostgreSQL facts in Ask the Match.

**Developer responsibility:** AI tools accelerated planning, coding, verification, and documentation, while the developer directed requirements, supplied environment configuration and credentials (Neon PostgreSQL, `JWT_SECRET`, Gemini API key), approved architectural pivots (such as staying on Render Free with Neon PostgreSQL Free and transforming the accent palette to blue), committed changes, and remains responsible for reviewing, integrating, testing, and understanding the final application.

---

## Chronological Development Log

### Phase 1 — Project Planning and Architecture


- Defined Krikbuzz Live as a single-repository full-stack TypeScript application centered on an always-live demo cricket match (`demo`), avoiding split-repo deployment friction.
- Planned all core capabilities: live scoreboard and ball-by-ball commentary, native WebSocket streaming with sequence-based reconnect replay, JWT authentication with `fan`/`admin` RBAC, over-run predictions (`0-5`, `6-10`, `11+`) and leaderboard, rate-limited fan chat with AI moderation, Gemini commentary, database-grounded **Ask the Match**, and admin simulation controls.
- Selected stack: React 19, Vite 6, TypeScript, Tailwind CSS v4, React Router 7, Lucide React (`src/`), Express 5, TypeScript, native `ws` (`server/`), persistent relational storage (initially SQLite via `better-sqlite3`, later migrated to Neon PostgreSQL via `pg.Pool` in Phase 3), `jsonwebtoken`, `bcryptjs`, `@google/genai`, Vitest, and Supertest.
- Designed Express to serve the built React frontend from `dist/` in production with an SPA fallback excluding `/api` and `/ws`, enabling a single-origin HTTP/WebSocket deployment.

**AI Assistance**
- *ChatGPT:* Helped refine requirements, API contracts, evaluation milestones, and documentation standards (external prompt transcript not archived in repo).


**Developer Verification**
- Verified project structure and scripts in [package.json](./package.json) (`dev`, `dev:server`, `dev:client`, `build`, `build:client`, `build:server`, `start`, `typecheck`, `test`; `db:migrate` and `db:migrate:dev` added later in Phase 3).
- Confirmed Vite dev proxy forwards `/api` and `/ws` to `http://localhost:4000` in [vite.config.ts](./vite.config.ts).
- *Unverified externally:* Original external challenge brief file is not stored in the workspace, so line-by-line endpoint compliance against an external brief PDF/doc cannot be independently re-checked inside this repo.

**Engineering Decisions and Trade-offs**
- **Single repository & single production server:** Simplifies deployment and removes cross-origin WebSocket complexity, at the trade-off of deploying frontend and backend together.
- **Native `ws` instead of Socket.IO:** Keeps the JSON protocol lightweight, transparent, and explicit for sequence-based replay.

---

### Phase 2 — Backend Foundation
*Related commit anchor: `ab3cd20`.*

- Implemented Express 5 server bootstrap in [server/index.ts](./server/index.ts), centralized configuration loading in [server/config.ts](./server/config.ts), shared domain types in [server/types.ts](./server/types.ts), and API routing in [server/routes.ts](./server/routes.ts).
- Implemented exact health check `GET /api/health` returning `{"status":"ok"}`.
- Added strict JSON body parsing (`limit: '1mb'`), explicit HTTP status conventions (`200`, `201`, `400`, `401`, `403`, `404`, `409`, `422`, `429`, and later `503` for fail-closed moderation outages), and centralized `/api` error middleware returning `{ error: 'Internal server error' }`.
- Implemented native WebSocket hub in [server/ws.ts](./server/ws.ts) attached to the same `http.Server` instance at path `/ws`, with 25-second `ping`/`pong` heartbeat cleanup.

**AI Assistance**
- *ChatGPT:* Provided guidance on Express/TypeScript structuring and HTTP contract clarity.
- *Antigravity:* Authored the backend modules, Vite/TS dual config, and initial error-handling and heartbeat patterns.

**Developer Verification**
- Verified dual TypeScript typechecking (`npm run typecheck`: `tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.server.json`) passed with zero errors.
- Verified `GET /api/health` returned HTTP `200` with exact `{"status":"ok"}` both in automated tests and against running local servers.

**Engineering Decisions and Trade-offs**
- **Express 5:** Natively forwards rejected async route promises to error-handling middleware without repetitive `try/catch` boilerplate.
- **In-memory WS room map:** Straightforward and zero-dependency for single-instance deployment; would need Redis Pub/Sub to scale horizontally across multiple replicas.

---

### Phase 3 — Database and Persistence (SQLite → Neon PostgreSQL Migration)
*Related commit anchors: `ab3cd20` (initial SQLite), `84f1ebc` (`db connection setup done`), `f41be1e` (`api calling done along with db migration reasoning`).*

- Initially built with local SQLite (`better-sqlite3`, WAL mode, `DB_PATH=./data/krikbuzz.db`).
- When choosing to stay on **Render Free** (which does not include a persistent disk), migrated completely to **Neon PostgreSQL Free** using `pg.Pool` (`DATABASE_URL`).
- Removed `better-sqlite3` and `@types/better-sqlite3` from `package.json` and installed `pg`, `@types/pg`, and dev-only `@electric-sql/pglite` (real WebAssembly PostgreSQL for hermetic local tests).
- Rewrote [server/db.ts](./server/db.ts) with:
  - TLS auto-detection (`shouldUseSsl`): disables SSL only for `localhost`/`127.0.0.1`/`::1` or `sslmode=disable`; enforces `{ rejectUnauthorized: true }` for Neon and hosted PostgreSQL.
  - `withTransaction()` wrapper executing `BEGIN` → callback → `COMMIT` / `ROLLBACK` with `client.release()` in `finally`.
  - Schema using native PostgreSQL `BOOLEAN` (`is_wicket`, `is_legal`, `scored`, `paused`), `TIMESTAMPTZ`, `CHECK`, `UNIQUE`, foreign keys with `ON DELETE CASCADE`, and 6 indexes.
  - Idempotent seeding (`ON CONFLICT (email) DO NOTHING`, `ON CONFLICT (id) DO NOTHING`, `ON CONFLICT (match_id) DO NOTHING`).
- Created standalone migration entrypoint [server/migrate.ts](./server/migrate.ts) with scripts `npm run db:migrate` and `npm run db:migrate:dev`.
- Updated every SQL query across `auth.ts`, `matchQueries.ts`, `predictions.ts`, `chat.ts`, `ai.ts`, `simulator.ts`, `ws.ts`, and `routes.ts` to async `$1, $2, ...` placeholders, `COUNT(*) FILTER (WHERE ...)`, `Number(...)` casts on `bigint` aggregates, and `23505` unique-violation handling.
- Added `SELECT ... FOR UPDATE` row-level locking plus per-match in-process promise mutex (`stepQueues`) in [server/simulator.ts](./server/simulator.ts) to guarantee monotonic `seq` under concurrent ticks and admin steps.
- Updated [server/ws.ts](./server/ws.ts) so socket registration (`replaying = true`) happens **synchronously** before the async PostgreSQL replay query `await`.
- Documented the migration in [DATABASE_MIGRATION.md](./DATABASE_MIGRATION.md).

**AI Assistance**
- *ChatGPT:* Supported migration planning and reviewing Render Free vs persistent disk options.
- *Antigravity:* Audited every `better-sqlite3` reference, swapped npm dependencies, rewrote all backend database layers and tests to async PostgreSQL, added `server/migrate.ts` and `tests/persistence.test.ts`, and verified zero leftover `better-sqlite3`/`DB_PATH` code references.

**Developer Verification**
- Executed `npm run db:migrate:dev` **twice** against the live Neon database (`neondb`), confirming idempotency on initial seed (`users=2, matches=1, balls=0` on both runs, zero duplicates).
- Confirmed zero remaining occurrences of `better-sqlite3`, `sqlite`, `DB_PATH`, or `dbPath` across `package.json`, `package-lock.json`, `server/*.ts`, `src/**/*`, `tests/*.ts`, and `.env.example`.
- Replaced 4 stale `"SQLite"` UI copy strings with `"PostgreSQL"` in [src/components/AskPanel.tsx](./src/components/AskPanel.tsx), [src/pages/AskPage.tsx](./src/pages/AskPage.tsx), and [src/pages/HomePage.tsx](./src/pages/HomePage.tsx).
- Verified live Neon persistence across full backend restart: pre-restart snapshot (`seq #69`, `60/0`, leaderboard entries with `3` points each, 2 chat messages) persisted monotonically (`seq #91`, admin & both QA fan logins `200`, leaderboard and chat intact). A later restart after AI resilience updates likewise continued monotonically (`seq #161` → `#171`).
- Verified `tests/persistence.test.ts` (idempotent repeated init + restart persistence) on embedded WASM PostgreSQL (`@electric-sql/pglite`).
- *Unverified:* Running Vitest with `TEST_DATABASE_URL` directly against a live Neon test branch was intentionally skipped to avoid mutating the active live database.

**Engineering Decisions and Trade-offs**
- **Neon PostgreSQL over SQLite:** Eliminates paid Render persistent disk requirement and preserves state across Render Free sleep/wake cycles, at the trade-off of higher per-query network latency over TLS.
- **PGlite for default tests:** Executes real PostgreSQL SQL semantics (`FOR UPDATE`, `FILTER`, `23505`, `TIMESTAMPTZ`) hermetically without external credentials, at the trade-off of slower parallel WASM worker startup (requiring `--maxWorkers=2` on resource-constrained runs).
- **Harmless warning noted:** `pg` logs a deprecation warning for `sslmode=require`; switching connection strings to `sslmode=verify-full` silences it in future `pg` versions.

---

### Phase 4 — Authentication and Security
*Related commit anchors: `ab3cd20`, hardened during pre-deployment audit (`f41be1e` / `26bfcce`).*

- Implemented `POST /api/auth/signup`, `POST /api/auth/login`, and `GET /api/auth/me` in [server/auth.ts](./server/auth.ts).
- Passwords hashed with `bcryptjs` (salt rounds `10`) and verified with `bcrypt.compare`.
- Signup validates name (2–60 chars), email regex, and password (6–128 chars), **hardcodes role `'fan'`** (never trusts client-supplied role), and catches `23505` duplicate email (`409`).
- `requireAuth` extracts `Authorization: Bearer <token>`, verifies JWT with `JWT_SECRET`, and reloads the user record from PostgreSQL; `requireAdmin` returns `403` for non-admin roles.
- **Security hardening discovered & applied during audit:**
  - Initially `server/config.ts` contained a hardcoded fallback `JWT_SECRET`. Removed the fallback so `loadConfig()` throws immediately if `JWT_SECRET` (or `DATABASE_URL`) is missing.
  - Initially `server/index.ts` used `origin: true` with `credentials: true` in production. Tightened [server/config.ts](./server/config.ts) and [server/index.ts](./server/index.ts) so production allows only explicit comma-separated `CORS_ORIGIN` entries (or `origin: false` when unset for same-origin serving).
  - Redacted `config.geminiApiKey` inside AI error logs in [server/ai.ts](./server/ai.ts).
  - Added `DEMO_CREDENTIALS.md` to `.gitignore` alongside `.env`, `data/`, `dist/`, and `dist-server/`.

**AI Assistance**
- *ChatGPT:* Helped plan role-based access control and pre-deployment security checklist items.
- *Antigravity:* Implemented auth middleware, executed secret scans across committable files, `dist/`, and Git commit history, caught and fixed the hardcoded `JWT_SECRET` fallback and permissive production CORS, and verified JWT validity across restarts.

**Developer Verification**
- `tests/auth.test.ts` (8/8 passed): health contract, signup ignores spoofed `role: "admin"`, duplicate email `409`, login `200`, invalid password `401`, unauthenticated simulation `401`, fan simulation `403`, admin simulation `200`.
- Verified `loadConfig({ jwtSecret: '' })` throws, a token signed with `.env` `JWT_SECRET` verifies `200` after server restart, and a token signed with the old fallback secret returns `401`.
- Byte-level secret scans returned **`0` hits** for `DATABASE_URL`, `GEMINI_API_KEY`, `JWT_SECRET`, Neon hostname, and API-key regex patterns across public docs, frontend bundles (`dist/assets/*.js`), and Git history.
- *Honest security warning flagged:* Local `.env` demo passwords matched the documented development defaults in `server/config.ts` / `README.md` (`DEMO_ADMIN_PASSWORD`, `DEMO_FAN_PASSWORD`). Unique, strong passwords must be set in Render before production deployment.

**Engineering Decisions and Trade-offs**
- **JWT stored in `localStorage`:** Simple and reliable for this MVP (`src/context/AuthContext.tsx`); a future production hardening step would migrate to `HttpOnly`, `Secure`, `SameSite` cookies.

---

### Phase 5 — Cricket Simulation and Live Scoreboard
*Related commit anchors: `ab3cd20`, `f41be1e`.*

- Implemented pure cricket math and rosters in [server/cricketRules.ts](./server/cricketRules.ts) and the continuous simulator in [server/simulator.ts](./server/simulator.ts).
- Supports dots, `1`, `2`, `3`, `4`, `6`, wickets (`caught`, `bowled`, `lbw`, `caught behind`, `run out`), wides, no-balls, byes, and leg-byes.
- Enforces legal ball rules: wides and no-balls do **not** increment `legal_balls`; byes and leg-byes **do** count as legal deliveries and are not charged to bowler runs conceded.
- Handles strike rotation on odd ran runs and end of over, bowler cycling, innings transitions (after 6 overs, 10 wickets, or target chased), and repeatable match cycles with monotonically increasing `current_innings` so historical prediction keys never collide.
- Scoreboard APIs (`GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=<seq>`) implemented in [server/matchQueries.ts](./server/matchQueries.ts) and [server/routes.ts](./server/routes.ts).
- Admin simulation endpoint `POST /api/matches/:id/simulate` supports `step` (optional `count` 1–20 and `forceOutcome`), `pause`, `resume`, and `set_interval` (500–15000ms).
- Frontend streaming hook [src/lib/useMatchStream.ts](./src/lib/useMatchStream.ts) handles initial REST snapshot, `ws://`/`wss://` auto-selection, reconnect with `since=<lastSeq>`, deduplication via `seenSeqsRef`, and UI updates across [Scoreboard.tsx](./src/components/Scoreboard.tsx), [BallFeed.tsx](./src/components/BallFeed.tsx), and [AdminControlBar.tsx](./src/components/AdminControlBar.tsx).

**AI Assistance**
- *ChatGPT:* Helped review cricket scoring edge cases and admin demonstration sequences.
- *Antigravity:* Authored the rules engine, transactional simulator, WS replay algorithm, React Match Centre, and automated legality/replay tests.

**Developer Verification**
- `tests/live-feed.test.ts` (4/4 passed): demo match ID, legal vs illegal deliveries (`15` runs, `1` wicket, `5` legal balls = `0.5` overs, RR `18`), `since=3` ascending replay, over completion strictly after 6 legal balls.
- `tests/websocket.test.ts` (3/3 passed): live monotonic `seq`, reconnect with `since=5` while live balls fire concurrently (`[6..13]`, no gaps/duplicates), and **50 simultaneous clients** receiving `[14..18]` in exact order.
- Admin simulator controls verified in both browser QA (prior SQLite pass: `Pause`, `+6`, `Wide` leaving overs unchanged, `Wicket`, `Resume`) and live Neon API (`403` fan / `200` admin `+6`).
- Two-tab WebSocket synchronization verified in browser QA on live Neon (both tabs displayed `WS LIVE` and matching `seq #` / deliveries).

**Engineering Decisions and Trade-offs**
- **Monotonic `current_innings` across cycles:** Displays as `Innings 1` / `Innings 2` with `Cycle #N` while guaranteeing `UNIQUE(user_id, match_id, innings, over_number)` never collides and historical balls are never deleted.

---

### Phase 6 — Predictions and Leaderboard
*Related commit anchors: `ab3cd20`, `f41be1e`.*

- Implemented `POST /api/matches/:id/predictions`, `GET /api/matches/:id/predictions`, and `GET /api/matches/:id/leaderboard` in [server/predictions.ts](./server/predictions.ts).
- Buckets restricted to `'0-5'`, `'6-10'`, and `'11+'` (invalid bucket → `400`).
- Database uniqueness enforced by `UNIQUE(user_id, match_id, innings, over_number)` (`23505` → `409`).
- Locks predictions once `innings < current_innings`, once any delivery exists for `(match_id, innings, over_number)`, or if the match has moved past that over (`409`).
- `scoreCompletedOver()` locks unscored rows (`FOR UPDATE`), sums `total_runs` (including all extras) for the over, awards exact = `10`, adjacent = `3`, miss = `0`, updates with `WHERE id = $3 AND scored = FALSE` to prevent double scoring, and broadcasts a `leaderboard` WebSocket event.
- UI built in [src/components/PredictionWidget.tsx](./src/components/PredictionWidget.tsx), [src/components/LeaderboardPanel.tsx](./src/components/LeaderboardPanel.tsx), [src/pages/PredictionsPage.tsx](./src/pages/PredictionsPage.tsx), [src/pages/LeaderboardPage.tsx](./src/pages/LeaderboardPage.tsx), and [src/pages/ProfilePage.tsx](./src/pages/ProfilePage.tsx).

**AI Assistance**
- *ChatGPT:* Helped review locking semantics and edge cases around extras in over totals.
- *Antigravity:* Implemented transactional settlement, leaderboard SQL aggregation, UI widgets, and automated tests.

**Developer Verification**
- `tests/predictions.test.ts` (4/4 passed): invalid bucket `400`, valid submission `201`, duplicate `409`, locked after first delivery `409`, scoring exact=`10` / adjacent=`3` / miss=`0` including extras, and second invocation returning `scoredCount: 0`.
- Verified live on Neon PostgreSQL: both QA fans' predictions (`6-10` on Inn 2 Over 3, actual `15`) auto-scored `+3` points on the leaderboard and persisted across server restarts.
- Caught and fixed scoring badge wrapping (`Exact: 10 pts`, `Adjacent: 3 pts`) in [src/pages/LeaderboardPage.tsx](./src/pages/LeaderboardPage.tsx) using `whitespace-nowrap shrink-0`.

**Engineering Decisions and Trade-offs**
- **DB-enforced uniqueness + `scored = FALSE` guard:** Protects integrity even if two settlement calls race concurrently.

---

### Phase 7 — Fan Chat and Moderation
*Related commit anchors: `ab3cd20`, `f41be1e`.*

- Implemented `GET /api/matches/:id/chat` and `POST /api/matches/:id/chat` in [server/chat.ts](./server/chat.ts) and UI in [src/components/ChatPanel.tsx](./src/components/ChatPanel.tsx) / [src/pages/ChatPage.tsx](./src/pages/ChatPage.tsx).
- Validates non-empty message `<= 300` characters (`400`), enforces per-authenticated-user sliding-window rate limit (`5 messages / 10 seconds` → `429` with `Retry-After` header), runs layered moderation, persists approved messages, and broadcasts using separate WebSocket event type `"chat"`.
- Layered moderation in [server/ai.ts](./server/ai.ts):
  1. Immediate deterministic regex filter (blocks profanity, slurs, threats, self-harm, harassment, and obfuscated variants with `422` and `0` AI calls).
  2. Normalized-text TTL cache (`10 min`, max `200` entries).
  3. In-flight promise deduplication (`inFlightModeration`).
  4. Gemini JSON classifier (`{"allowed": true/false, "reason": "..."}`).
  5. **Fail-closed safety:** when `GEMINI_API_KEY` is configured and Gemini is in backoff, errors, times out, or returns malformed JSON, returns `unavailable: true` → HTTP `503` (`retryable: true`) and never persists or broadcasts the unverified message. (When `GEMINI_API_KEY` is unset offline, falls back to the regex filter.)
- Updated [src/components/ChatPanel.tsx](./src/components/ChatPanel.tsx) to render `503` clearly as `Moderation unavailable: ...` instead of mislabeling it as a policy block.

**AI Assistance**
- *ChatGPT:* Discussed safe moderation failure modes under quota outages.
- *Antigravity:* Built the rate limiter, moderation pipeline, fail-closed `503` handling, `ChatPanel` error display, and automated tests.

**Developer Verification**
- `tests/chat.test.ts` (3/3 passed): valid message persistence + WS `"chat"` broadcast, abusive message `422` never persisted, per-user 5/10s rate limit returning `429` while a second user still succeeds `201`.
- Verified live on Neon with Gemini in `429` backoff: abusive message returned `422`, benign unverified message returned **`503`** (`retryable: true`) and did not persist (`leakedIntoNeon: false`).
- Browser QA confirmed exact UI alert `Moderation unavailable: Chat moderation is temporarily unavailable due to AI rate limiting. Please try again shortly.` on `/chat`.

**Engineering Decisions and Trade-offs**
- **Fail-closed when Gemini is configured:** Prioritizes safety over chat availability during rate limits; trade-off is temporary inability to send uncached clean messages while backoff is active.
- **In-memory rate limiter:** Simple and accurate for a single Node instance; multi-instance scaling requires Redis.

---

### Phase 8 — Gemini AI Integration
*Related commit anchors: `ab3cd20`, `32ac459` (`gemini requests failed updt onw`), `4a8eef2` (`gemini requests verified`).*

- Integrated the official `@google/genai` SDK strictly server-side in [server/ai.ts](./server/ai.ts).
- **Issue caught & fixed (`32ac459` → `4a8eef2`):** The initial default model (`gemini-2.5-flash`) returned HTTP `404 NOT_FOUND` from Google (*"no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite"*). Updated default `GEMINI_MODEL` to **`gemini-3.5-flash-lite`** in [server/config.ts](./server/config.ts), `.env.example`, `.env`, and documentation, and added sanitized error logging so failures are never swallowed silently.
- **AI commentary:** Runs asynchronously *after* DB commit and WS ball broadcast; prompt passes only single-delivery facts (no player names/totals/external stats); stores one line per ball in `commentary` (`UNIQUE(ball_id)`); broadcasts separate WS `"commentary"` event.
- **Ask the Match:** [server/matchQueries.ts](./server/matchQueries.ts) runs deterministic PostgreSQL queries across 9 supported regex intents (`last_delivery`, `previous_over`, `top_scorer`, `most_wickets`, `currently_batting`, `<batter> runs`, `wickets_fallen`, `run_rate`, `current_score`). Unsupported questions return `supported: false` without calling Gemini. Gemini only verbalizes the supplied verified JSON facts under a strict anti-hallucination system instruction.
- **Diagnostics:** Added `ai.getDiagnostics()` exposed read-only via `GET /api/matches` under `meta.aiStats`.

**AI Assistance**
- *ChatGPT:* Helped clarify grounding principles to prevent AI hallucination on live stats.
- *Antigravity:* Diagnosed the `gemini-2.5-flash` `404` response safely (redacting the key), updated to `gemini-3.5-flash-lite`, implemented SQL fact extraction, and ran live verification across all three AI features.

**Developer Verification**
- Verified live `gemini-3.5-flash-lite` responses across all three features (`provider: "gemini"`): commentary, moderation allow, subtle harassment block (`"You are disgusting and nobody likes you, shut up loser"` → `allowed: false`), and Ask the Match.
- After the developer replaced the Gemini API key, verified **1 minimal** Ask the Match request against live Neon facts (`geminiCallsMade: 1`, `askProvider: "gemini"`, exact score `5/1 (1.2)` RR `3.75`).
- `tests/ai.test.ts` (3/3 passed): `ball` event precedes `commentary`, exact DB-grounded answers, unsupported question refusal.
- Confirmed singular/plural grammar fix in [server/matchQueries.ts](./server/matchQueries.ts) (`four`/`fours`, `six`/`sixes`, `run`/`runs`, `ball`/`balls`).

**Engineering Decisions and Trade-offs**
- **SQL-first grounding:** Eliminates hallucinated stats and saves tokens on unsupported queries, at the trade-off of narrower regex intent matching (notably, a dedicated `"runs needed to reach target"` matcher is not yet implemented, though `"What is the current score?"` includes `Target: <N>.` in Innings 2).

---

### Phase 9 — AI Resilience and Optimization
*Related commit anchor: `f41be1e`.*

- Triggered by encountering live Google **`429 RESOURCE_EXHAUSTED`** quota errors during continuous 2.5s simulator runs against Neon (~24 commentary requests/min exceeded free-tier quota).
- Implemented quota protection in [server/ai.ts](./server/ai.ts) without changing `gemini-3.5-flash-lite` or adding paid services:
  - **Milestone-only commentary (`isMeaningfulCommentaryEvent`):** Calls Gemini only for `wicket`, `4`, `6`, and `no_ball`; dots, singles, 2s, 3s, wides, byes, and leg-byes use instant deterministic templates.
  - **Minimum spacing cooldown:** `COMMENTARY_MIN_SPACING_MS = 8000` (8s) between Gemini commentary calls.
  - **In-flight deduplication:** `inFlightCommentary`, `inFlightModeration`, and `inFlightAsk`.
  - **Bounded TTL caches:** moderation cache (`10 min`, max `200`), Ask cache (`60s`, max `100`, keyed by normalized question + serialized verified facts JSON).
  - **Exponential backoff:** on `429` / `5xx` / timeout / network errors, starts at `10s`, doubles up to `5 min`, honors parsed Google `retryDelay` hints, logs once per backoff window, and resets on first successful call.
  - **Non-moderation fallbacks retained:** Commentary and Ask the Match degrade gracefully to deterministic outputs; chat moderation fails closed (`503`).
- Added [tests/ai-resilience.test.ts](./tests/ai-resilience.test.ts).

**AI Assistance**
- *ChatGPT:* Helped plan quota conservation strategies for the live demo.
- *Antigravity:* Designed and implemented milestone gating, spacing, caches, deduplication, backoff, `meta.aiStats`, `tests/ai-resilience.test.ts`, and verified live `429` backoff + fail-closed `503` behavior against Neon.

**Developer Verification**
- `tests/ai-resilience.test.ts` (3/3 passed): dots/singles/wides skipped (`skippedNonMilestone: 3`, `calls: 1`), repeated moderation/Ask hit cache (`cacheHits: 2`, `calls: 2`), `429` activates backoff and fails closed on moderation while commentary/Ask fall back deterministically.
- Live Neon run under `429` confirmed `skippedNonMilestone: 12`, `geminiCallsMade: 1`, `inBackoff: true`, `askStatus: 200` (`fallback`), abusive chat `422`, unverified chat `503`, `leakedIntoNeon: false`.
- *Unverified:* Automatic post-backoff recovery from real Google `429` back to `provider: "gemini"` was verified in unit tests via injected caller, not by waiting out an external Google quota reset.

**Engineering Decisions and Trade-offs**
- Keeps the demo playable on free-tier Gemini limits while never faking live AI or silently bypassing chat safety.

---

### Phase 10 — Testing, Browser QA, and Theme Transformation
*Related commit anchors: `ab3cd20`, `f41be1e`, `164083d` (`ref changed to blue`).*

- Built 8 Vitest integration suites covering auth, cricket rules, WebSocket replay & 50 simultaneous clients, predictions/scoring, chat/rate limit/moderation, AI grounding, AI resilience, and PostgreSQL idempotency/restart persistence.
- Performed multiple browser QA passes across all 9 routes plus `/match/does-not-exist` error state at desktop (`1280×800`) and mobile (`390×844`).
- **UI bugs caught & fixed during QA:**
  - Logged-out mobile header overflow (`Sign Up` stayed visible because `.kb-btn-primary` in `src/index.css` was unlayered, overriding Tailwind v4's `hidden sm:inline-flex`). Fixed by wrapping `.kb-*` classes inside `@layer components`.
  - Leaderboard scoring badge wrapping (`Exact: 10 pts`, `Adjacent: 3 pts`). Fixed with `whitespace-nowrap shrink-0`.
  - Singular/plural phrasing in Ask the Match. Fixed in `server/matchQueries.ts`.
- **Blue color theme transformation (`164083d`):** Replaced the initial emerald/sky accent palette across `index.html`, `src/index.css` (`@theme` + `:root` tokens), and all 17 frontend component/page/utility files with a cohesive blue dark-navy palette (`#2563EB`, `#3B82F6`, `#60A5FA`, `#1D4ED8`, `#0B1220`, `#111C30`, `#263B5C`), using `indigo-*` for secondary blue-family badges and preserving `orange-*`/`amber-*`/`rose-*` strictly for semantic events (wickets, admin controls, wides/no-balls, warnings, errors).

**AI Assistance**
- *ChatGPT:* Helped define QA scenarios and the blue theme specification.
- *Antigravity:* Wrote and ran Vitest suites, executed browser QA via browser subagent (desktop, mobile, two-tab sync, zero-API-call read-only blue-theme audit), fixed CSS/grammar defects, and applied the repository-wide blue palette transformation.

**Developer Verification**
- **`npm run typecheck`:** Passed (0 errors).
- **`npx vitest run --maxWorkers=2`:** Passed **8/8 test files, 30/30 tests** (20.74s). *(Note: running all 8 PGlite WASM workers simultaneously without `--maxWorkers=2` can hit transient hook timeouts under CPU contention on Windows.)*
- **`npm run build`:** Passed (`dist/` + `dist-server/`).
- **Leftover accent scan:** `0` matches for `emerald`, `teal`, `cyan`, `green`, `sky`, `#10b981`, `#34d399`, `#03150e`, `#06090f`, `#080d18` across `index.html` and `src/`.
- **Browser QA:** Verified all 9 routes, two-tab WS sync, mobile `390×844` zero horizontal overflow, `503` fail-closed alert, and blue visual consistency.
- *Unverified in browser:* Admin control bar visual colors after the blue theme pass (session was logged out during read-only visual audit).

---

### Phase 11 — Deployment and Infrastructure Preparation
*Related commit anchors: `f41be1e`, `26bfcce`.*

- Confirmed Render Free + Neon PostgreSQL Free deployment strategy (zero paid persistent disk required):
  - **Build Command:** `npm ci --include=dev && npm run build` *(caught and fixed the Render gotcha where `NODE_ENV=production` caused plain `npm ci` to skip `vite` / `typescript` devDependencies)*.
  - **Start Command:** `npm start` (`node dist-server/index.js`).
  - **Health Check Path:** `/api/health`.
  - **Instances:** `1`.
- Verified production-mode smoke test (`NODE_ENV=production`) serving `dist/index.html` on deep SPA route `/match/demo`, rejecting arbitrary cross-origin `Origin`, allowing configured `CORS_ORIGIN`, upgrading WebSocket at `/ws`, and returning `{"status":"ok"}`.
- Verified `server/db.ts` contains **zero** `DROP TABLE`, `TRUNCATE`, or `DELETE FROM` statements (non-destructive startup).

**AI Assistance**
- *ChatGPT:* Helped evaluate hosting options and Render environment preparation.
- *Antigravity:* Verified production-mode startup, diagnosed the `npm ci` `--include=dev` fix for Vite on Render, audited env vars, and authored deployment guides.

**Developer Verification**
- Local production-mode smoke test passed (`200` `/api/health`, `200` `/match/demo`, CORS enforcement, WS ball delivery).
- *Remaining manual verification (pending):* Confirming GitHub repository visibility (`Public`) and creation date, deploying live on Render with unique rotated `DEMO_ADMIN_PASSWORD` / `DEMO_FAN_PASSWORD`, and testing the deployed public URL in a fresh Incognito browser window.

---

### Phase 12 — Documentation and Finalization
*Related commit anchor: `26bfcce` (`docs added`), followed by this `AI_USAGE.md` expansion.*

- Authored/updated the full documentation set:
  - [README.md](./README.md)
  - [ARCHITECTURE.md](./ARCHITECTURE.md)
  - [DEVELOPMENT.md](./DEVELOPMENT.md)
  - [AI_USAGE.md](./AI_USAGE.md)
  - [DEMO_WALKTHROUGH.md](./DEMO_WALKTHROUGH.md)
  - [DEMO_CHECKLIST.md](./DEMO_CHECKLIST.md)
  - [DATABASE_MIGRATION.md](./DATABASE_MIGRATION.md)
  - [TECHNICAL_EXPLANATION.md](./TECHNICAL_EXPLANATION.md)
- Converted 29 local `file:///` links inside `TECHNICAL_EXPLANATION.md` to GitHub-relative `./...` links.
- Kept `DEMO_CREDENTIALS.md` local-only via `.gitignore`.

**AI Assistance**
- *ChatGPT:* Provided documentation structure and transparency checklist guidance.
- *Antigravity:* Drafted and cross-checked all Markdown files against live source code, ran automated link/Mermaid/secret scanners, and expanded this chronological log.

**Developer Verification**
- Automated Markdown link validator: `8/8` public `.md` files checked, `0` broken links, `0` `file:///` links.
- Mermaid header validator: `4/4` blocks valid (`README.md`: `flowchart LR`; `ARCHITECTURE.md`: `flowchart TB`, `sequenceDiagram`, `erDiagram`).
- Secret scans across docs, frontend bundle, and Git history: `0` leaks of `DATABASE_URL`, `GEMINI_API_KEY`, `JWT_SECRET`, Neon hostname, or API key patterns.

---

## In-App AI Architecture

The application's runtime AI is implemented exclusively in [server/ai.ts](./server/ai.ts) and [server/matchQueries.ts](./server/matchQueries.ts).

### AI Feature Overview

| Feature | Provider / Approach | Responsibility | Fallback |
| --- | --- | --- | --- |
| **Cricket commentary** | Google Gemini (`@google/genai`, `gemini-3.5-flash-lite`) — milestone events only (`wicket`, `4`, `6`, `no_ball`) with 8s cooldown | Generates one lively sentence from single-delivery facts only, stored once per `ball_id` and pushed asynchronously via WS `"commentary"` event | Deterministic delivery commentary template (`provider: "fallback"`) for routine balls, cooldowns, backoff, or missing key |
| **Ask the Match** | Deterministic PostgreSQL queries (`server/matchQueries.ts`) + Google Gemini (`gemini-3.5-flash-lite`) verbalization | Answers 9 supported intents from verified SQL facts; refuses unsupported questions locally (`supported: false`) | Exact verified PostgreSQL fact sentence (`provider: "fallback"`) when Gemini is unconfigured or in backoff |
| **Chat moderation** | Local regex safety filter + TTL cache + Google Gemini JSON classifier (`gemini-3.5-flash-lite`) | Blocks abusive, hateful, threatening, or harassing messages before DB insert/WS broadcast (`422`) | **Fail-closed `503`** (`unavailable: true`, `retryable: true`) when `GEMINI_API_KEY` is configured and unavailable/in backoff; deterministic regex filter only when `GEMINI_API_KEY` is unset offline |

### Configuration & Quota Safeguards
- **Model & timeout:** `GEMINI_MODEL` (default `gemini-3.5-flash-lite`) and `AI_TIMEOUT_MS` (default `5000ms`), loaded in [server/config.ts](./server/config.ts).
- **Backend-only key handling:** `GEMINI_API_KEY` is never exposed with a `VITE_` prefix, never returned in API JSON, never bundled into `dist/`, and redacted from warning logs via `raw.replaceAll(config.geminiApiKey, '[REDACTED]')`.
- **Caching & deduplication:**
  - `commentary`: `inFlightCommentary` set + PostgreSQL `UNIQUE(ball_id)` + `ON CONFLICT (ball_id) DO NOTHING`.
  - `moderation`: `10 min` TTL cache (max `200`, normalized lowercase text) + `inFlightModeration` map.
  - `ask`: `60s` TTL cache (max `100`, keyed by normalized question + serialized verified facts JSON) + `inFlightAsk` map.
- **Exponential backoff:** Triggered by `429`, `RESOURCE_EXHAUSTED`, `500`/`502`/`503`/`504`, timeouts, or network errors; starts at `10s`, doubles up to `5 min`, honors parsed `retryDelay` hints, logs once per window, and resets on success.
- **Ask the Match supported intents (9):** `last_delivery`, `previous_over`, `top_scorer`, `most_wickets`, `currently_batting`, `<batter> runs`, `wickets_fallen`, `run_rate`, and `current_score` (includes `Target: <N>.` during Innings 2).

### Responsible AI and Data Handling
- **Sent to Gemini (inspected directly in `server/ai.ts`):**
  - *Commentary:* Only single-ball numeric/type facts (`over`, `ball`, `runs`, `extras`, `extraType`, `totalRuns`, `isWicket`, `isLegal`, `dismissalType`). No player names, user info, or match history are sent.
  - *Ask the Match:* Only the user's question string and the JSON result of the matching PostgreSQL aggregate query (`facts`). No emails, tokens, passwords, or unrelated tables are sent.
  - *Chat moderation:* Only the submitted chat message text (`<= 300` chars). No sender name, email, user ID, or JWT is sent to Gemini.
- **Remains strictly on the backend:** `DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, password hashes, JWT tokens, user emails/IDs, prediction rows, and database connection details.
- **Known AI limitations:** Free-tier quota exhaustion triggers backoff; regex-based intent routing in Ask the Match excludes unmapped phrasings; offline regex-only moderation cannot catch nuanced semantic harassment; in-memory caches/backoff reset on process restart.

---

## Development AI Usage

To keep responsibilities clear:

- **ChatGPT** = external conversational assistant (planning, architecture discussions, review checklists, troubleshooting guidance).
- **Antigravity** = workspace-integrated AI coding and QA assistant (reading/editing code, migrations, running builds/tests, browser QA, secret/link scans, documentation).
- **Google Gemini** = runtime AI service invoked by the deployed Krikbuzz Live backend (`@google/genai`).

| Tool / Provider | Role | Primary Contributions | Verification Method |
| --- | --- | --- | --- |
| **ChatGPT** | Development assistant | Architecture planning, QA criteria, deployment planning, documentation framing | Author review; cross-checked against actual repository files *(external chat logs not stored in repo)* |
| **Antigravity** | Coding & workflow assistant | Full-stack implementation, SQLite → Neon migration, AI quota resilience, security fixes, blue theme, automated tests, browser QA, docs | `npm run typecheck`, `npx vitest run --maxWorkers=2` (30/30), `npm run build`, live Neon migrations & restart checks, browser QA, secret/link/Mermaid scans |
| **Google Gemini (`gemini-3.5-flash-lite`)** | In-app AI provider | Milestone commentary, chat moderation classification, grounded Ask the Match verbalization | Live API checks (verified `provider: "gemini"` and `429` backoff behavior) + injected-caller unit tests (`tests/ai-resilience.test.ts`) |

