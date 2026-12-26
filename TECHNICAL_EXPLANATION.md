# KRIKBUZZ LIVE — Technical Explanation (For Q&A & Walkthrough)

This document accurately reflects the **actual current implementation** in this repository (migrated from local SQLite to **Neon PostgreSQL** via `pg`).

---

## 1. React Frontend Architecture
- **Entry & Routing:** [App.tsx](file:///c:/Users/akshi/krikbuzz-live/src/App.tsx) wraps the app in `AuthProvider` and `BrowserRouter` with 9 pages:
  - `/` (`HomePage`), `/match/:id` (`MatchCentrePage`), `/predictions` (`PredictionsPage`), `/leaderboard` (`LeaderboardPage`), `/chat` (`ChatPage`), `/ask` (`AskPage`), `/profile` (`ProfilePage`), `/login` (`LoginPage`), `/signup` (`SignupPage`).
- **Styling:** Tailwind CSS v4 in [index.css](file:///c:/Users/akshi/krikbuzz-live/src/index.css) with reusable dark sports dashboard classes inside `@layer components` (`.kb-card`, `.kb-card-subtle`, `.kb-input`, `.kb-btn-primary`, `.kb-btn-secondary`) so responsive utility classes like `hidden sm:inline-flex` always take precedence.
- **API Client:** [api.ts](file:///c:/Users/akshi/krikbuzz-live/src/lib/api.ts) attaches `Authorization: Bearer <JWT>` from `localStorage` (`krikbuzz_token`) and throws typed `ApiError(status, message, data)` so components cleanly handle `401`, `403`, `409`, `422`, `429`, and `503`.
- **Auth State:** [AuthContext.tsx](file:///c:/Users/akshi/krikbuzz-live/src/context/AuthContext.tsx) validates any stored JWT via `GET /api/auth/me` on mount and logs out automatically if invalid/expired.
- **Real-Time Stream Hook:** [useMatchStream.ts](file:///c:/Users/akshi/krikbuzz-live/src/lib/useMatchStream.ts) manages initial REST snapshot fetch, WebSocket connection (`wss:` on HTTPS, `ws:` on HTTP), automatic reconnect with `since=<lastSeq>`, deduplication via `seenSeqsRef`, and live patching of `commentary`, `chat`, `leaderboard`, and `sim_status` events.
- **Key Components:**
  - [Layout.tsx](file:///c:/Users/akshi/krikbuzz-live/src/components/Layout.tsx) — sticky header, nav links, role badge, mobile bottom navigation bar.
  - [Scoreboard.tsx](file:///c:/Users/akshi/krikbuzz-live/src/components/Scoreboard.tsx) — team totals, overs, RR, innings/cycle, target chase banner, last 6, current over, current batters & bowler, `WS LIVE` indicator.
  - [BallFeed.tsx](file:///c:/Users/akshi/krikbuzz-live/src/components/BallFeed.tsx) — chronological ball timeline paired with async commentary.
  - [PredictionWidget.tsx](file:///c:/Users/akshi/krikbuzz-live/src/components/PredictionWidget.tsx), [LeaderboardPanel.tsx](file:///c:/Users/akshi/krikbuzz-live/src/components/LeaderboardPanel.tsx), [ChatPanel.tsx](file:///c:/Users/akshi/krikbuzz-live/src/components/ChatPanel.tsx), [AskPanel.tsx](file:///c:/Users/akshi/krikbuzz-live/src/components/AskPanel.tsx), [AdminControlBar.tsx](file:///c:/Users/akshi/krikbuzz-live/src/components/AdminControlBar.tsx).

---

## 2. Express Backend & API Routes
- **Server Bootstrap:** [index.ts](file:///c:/Users/akshi/krikbuzz-live/server/index.ts) loads config, initializes PostgreSQL, sets strict CORS (`allowedOrigins` or `false` in production when unset), mounts `/api`, attaches `/ws` to the same HTTP server, serves the built React app from `dist/` with SPA fallback, and starts the `demo` simulator if `SIM_ENABLED=true`.
- **Router:** [routes.ts](file:///c:/Users/akshi/krikbuzz-live/server/routes.ts) defines all REST endpoints:
  - `GET /api/health` → exact `{ "status": "ok" }`
  - `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`
  - `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=<seq>`
  - `POST /api/matches/:id/predictions`, `GET /api/matches/:id/predictions`, `GET /api/matches/:id/leaderboard`
  - `GET /api/matches/:id/chat`, `POST /api/matches/:id/chat`
  - `POST /api/matches/:id/ask`
  - `POST /api/matches/:id/simulate` (admin-only)

---

## 3. Database Schema & Persistence (Neon PostgreSQL)
> *Note: Earlier prototype documentation referenced SQLite (`better-sqlite3`). The current codebase runs on **Neon PostgreSQL** via `pg.Pool` so it persists cleanly on Render Free without a persistent disk.*

- **Driver & Pooling:** [db.ts](file:///c:/Users/akshi/krikbuzz-live/server/db.ts) creates a `pg.Pool` (max 10 connections), auto-enables TLS (`{ rejectUnauthorized: true }`) for Neon/hosted Postgres, and exposes `withTransaction()` (`BEGIN` / `COMMIT` / `ROLLBACK` + client release).
- **Standalone Migration:** [migrate.ts](file:///c:/Users/akshi/krikbuzz-live/server/migrate.ts) (`npm run db:migrate` / `npm run db:migrate:dev`) runs idempotently (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `ON CONFLICT DO NOTHING`).
- **Tables (7 total):**
  1. `users` (`id`, `name`, `email UNIQUE`, `password_hash`, `role CHECK IN ('fan','admin')`, `created_at TIMESTAMPTZ`)
  2. `matches` (`id`, `team_a`, `team_b`, `status`, `current_innings`, `batting_team`, `bowling_team`, `runs`, `wickets`, `legal_balls`, `created_at TIMESTAMPTZ`)
  3. `match_state` (FK `match_id`, `striker`, `non_striker`, `current_bowler`, `next_batter_index`, `bowler_index`, `target`, `innings_one_*`, `overs_per_innings`, `last_result`, `paused BOOLEAN`, `updated_at TIMESTAMPTZ`)
  4. `balls` (`id`, `match_id`, `seq`, `innings`, `over_number`, `ball_number`, `runs`, `extras`, `extra_type`, `total_runs`, `is_wicket BOOLEAN`, `is_legal BOOLEAN`, `batter`, `bowler`, `dismissal_type`, `created_at TIMESTAMPTZ`, **`UNIQUE(match_id, seq)`**)
  5. `predictions` (`id`, `user_id`, `match_id`, `innings`, `over_number`, `bucket CHECK IN ('0-5','6-10','11+')`, `points`, `actual_runs`, `scored BOOLEAN`, `created_at TIMESTAMPTZ`, **`UNIQUE(user_id, match_id, innings, over_number)`**)
  6. `chat_messages` (`id`, `user_id`, `match_id`, `text`, `created_at TIMESTAMPTZ`)
  7. `commentary` (`id`, `ball_id UNIQUE`, `text`, `created_at TIMESTAMPTZ`)
- **Indexes:** `idx_balls_match_seq`, `idx_balls_match_innings_over`, `idx_predictions_match_over`, `idx_predictions_match_user`, `idx_chat_match_created`, `idx_commentary_ball`.

---

## 4. JWT Authentication, bcrypt Hashing & RBAC
- **Implementation:** [auth.ts](file:///c:/Users/akshi/krikbuzz-live/server/auth.ts)
- **Strict Secret:** [config.ts](file:///c:/Users/akshi/krikbuzz-live/server/config.ts) throws immediately on startup if `JWT_SECRET` is missing — there is no hardcoded fallback.
- **Password Hashing:** `bcryptjs` with salt rounds `10` on signup and seeding; `bcrypt.compare` on login.
- **Role Enforcement:**
  - `signup` hardcodes `'fan'` and ignores any `role` passed in the JSON body; catches PostgreSQL unique violation `23505` (`409`).
  - `requireAuth` verifies the bearer token and reloads the current user from PostgreSQL.
  - `requireAdmin` enforces `req.user.role === 'admin'` (`403` for fans, `401` if unauthenticated). Frontend hiding of `AdminControlBar` is purely UX; security lives on the server.

---

## 5. WebSocket Broadcasting & Reconnection Replay
- **Implementation:** [ws.ts](file:///c:/Users/akshi/krikbuzz-live/server/ws.ts)
- **Event Types:**
  - `ball` (strictly monotonic `seq`, sent immediately after DB commit)
  - `commentary` (sent asynchronously after ball broadcast)
  - `chat` (separate event type for moderated fan messages)
  - `leaderboard` (sent after an over completes and predictions score)
  - `sim_status` (sent on admin pause/resume)
- **Zero-Gap / Zero-Duplicate Reconnect Algorithm (`/ws?matchId=demo&since=<seq>`):**
  1. Parse `matchId` and optional `since`.
  2. **Synchronously** register the socket with `replaying = true` *before* any async DB `await` so live deliveries arriving mid-query buffer safely.
  3. Query PostgreSQL: `SELECT ... FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`.
  4. Send missed balls while tracking per-client `lastSentSeq`.
  5. Sort and flush buffered live events, discarding any `seq <= lastSentSeq`.
  6. Set `replaying = false` for seamless live delivery.
- **Health:** 25-second `ping`/`pong` heartbeat terminates dead sockets.

---

## 6. Cricket Rules & Match Simulator
- **Rules:** [cricketRules.ts](file:///c:/Users/akshi/krikbuzz-live/server/cricketRules.ts)
  - Wides and no-balls: `isLegal = false` (do **not** increment `legal_balls`, do **not** count toward the 6 legal balls of an over).
  - Byes and leg-byes: `isLegal = true` (count as legal balls, add extras to team total, not charged to bowler).
  - `runRate = runs / (legalBalls / 6)` (rounded to 2 decimals); `formatOvers(14) -> "2.2"`.
  - Buckets: `0-5`, `6-10`, `11+`. Scoring: exact `10`, adjacent `3`, miss `0`.
- **Simulator:** [simulator.ts](file:///c:/Users/akshi/krikbuzz-live/server/simulator.ts)
  - Runs `SELECT ... FOR UPDATE` on `matches` and `match_state` inside `withTransaction()`, plus a per-match in-process promise mutex (`stepQueues`) so concurrent admin steps and timer ticks can never collide on `seq`.
  - Rotates strike on odd runs and end of over; cycles bowlers; transitions innings after 6 overs, 10 wickets, or target chased; increments `current_innings` monotonically across cycles so `(user_id, match_id, innings, over_number)` stays permanently unique without deleting history.

---

## 7. Prediction Locking & Transactional Scoring
- **Implementation:** [predictions.ts](file:///c:/Users/akshi/krikbuzz-live/server/predictions.ts)
- **Locking:** Rejects submissions with `409` if `innings < current_innings`, if any ball exists in `(match_id, innings, over_number)`, or if the match has passed that over.
- **Uniqueness:** Enforced in PostgreSQL via `UNIQUE(user_id, match_id, innings, over_number)` (`23505` → `409`).
- **Scoring:** `scoreCompletedOver()` locks unscored rows (`FOR UPDATE`), sums `total_runs` (including all extras) from `balls`, updates with `WHERE id = $3 AND scored = FALSE` inside one transaction (preventing double scoring), and broadcasts the updated `leaderboard` event over WebSocket.

---

## 8. Chat Moderation & Rate Limiting
- **Implementation:** [chat.ts](file:///c:/Users/akshi/krikbuzz-live/server/chat.ts) + [ai.ts](file:///c:/Users/akshi/krikbuzz-live/server/ai.ts)
- **Rate Limit:** Per-authenticated-user sliding window (`5 messages / 10s` → HTTP `429` + `Retry-After` header). Keyed by `user.id`, not IP.
- **Moderation Layers:**
  1. Immediate deterministic regex filter (blocks profanity/threats/harassment with **`422`** and `0` Gemini calls).
  2. Bounded TTL cache (`10 min`, max `200` entries) for repeated normalized messages (`0` Gemini calls on cache hits).
  3. Gemini JSON classifier (`{"allowed": true/false}`).
  4. **Fail-closed safety:** If `GEMINI_API_KEY` is configured and Gemini is unavailable (`429`, backoff, timeout, or invalid response), `chat.ts` returns **HTTP `503`** (`retryable: true`) and never persists or broadcasts the unverified message.

---

## 9. Gemini AI Integration & Quota Protection
- **Implementation:** [ai.ts](file:///c:/Users/akshi/krikbuzz-live/server/ai.ts) & [matchQueries.ts](file:///c:/Users/akshi/krikbuzz-live/server/matchQueries.ts)
- **Model:** Configurable via `GEMINI_MODEL` (default `gemini-3.5-flash-lite`) via official `@google/genai` SDK (backend only).
- **Commentary (`generateAndStoreCommentary`):**
  - Persists and broadcasts the `ball` **before** commentary runs.
  - Passes *only* single-delivery facts (no player names/totals invented).
  - Calls Gemini **only** for meaningful events (`wicket`, `4`, `6`, `no_ball`) with an 8s minimum spacing cooldown; dots, singles, 2s, 3s, wides, byes, and leg-byes use instant deterministic templates.
  - Deduplicated in-flight (`inFlightCommentary`) and in PostgreSQL (`UNIQUE(ball_id)`).
- **Ask the Match (`extractGroundedFacts` + `verbalizeGroundedAnswer`):**
  - Deterministic PostgreSQL queries compute facts *first* (`last_delivery`, `previous_over`, `top_scorer`, `most_wickets`, `currently_batting`, `<batter> runs`, `wickets_fallen`, `run_rate`, `current_score`).
  - Unsupported questions immediately return `supported: false` without calling Gemini (`0` AI calls).
  - Responses cached for 60s keyed by `(normalized question + facts JSON)`.
  - Falls back to the exact verified PostgreSQL fact sentence if Gemini is in backoff/unavailable.
- **Exponential Backoff:** On `429` / `5xx` / timeout, backs off starting at `10s`, doubling up to `5 min` (respecting Google's `retryDelay` hint), logging once per backoff window with the API key redacted.

---

## 10. Environment Variables, Security & Deployment Architecture
- **Required secrets:** `DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY` (all backend-only; `.env` and `DEMO_CREDENTIALS.md` are `.gitignore`d; zero references in `src/` or `dist/`).
- **Production CORS:** [config.ts](file:///c:/Users/akshi/krikbuzz-live/server/config.ts) & [index.ts](file:///c:/Users/akshi/krikbuzz-live/server/index.ts) restrict production origins to explicit `CORS_ORIGIN` entries (`origin: false` when unset for same-origin serving).
- **Render Free Deployment:**
  - Build: `npm ci --include=dev && npm run build`
  - Start: `npm start` (`node dist-server/index.js`)
  - Health check: `/api/health`
  - Database: Neon PostgreSQL Free (zero persistent disk needed; data survives Render Free sleep/wake restarts).
