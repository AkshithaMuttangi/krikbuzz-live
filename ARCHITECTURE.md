# Krikbuzz Live — Technical Architecture

This document explains how Krikbuzz Live's components interact, how data flows through PostgreSQL and WebSockets, and the engineering trade-offs behind key decisions. Every detail reflects the actual source code in this repository.

---

## 1. High-Level System Architecture

Krikbuzz Live is a single-repository full-stack TypeScript application deployed as one Node.js web service backed by Neon PostgreSQL:

- **One HTTP origin** serves the compiled React SPA (`dist/`), REST API (`/api/*`), and WebSocket server (`/ws`).
- **One database (`Neon PostgreSQL`)** stores all durable state: users, matches, match state, append-only deliveries, predictions, chat messages, and commentary.
- **External AI (`Google Gemini`)** runs exclusively behind backend services with deterministic guards, caching, and backoff so external outages cannot corrupt match data or crash live streaming.

```mermaid
flowchart TB
  Browser["Browser (React 19 SPA)"]

  subgraph ExpressServer["Single Node.js Process (server/index.ts)"]
    Static["Static Assets & SPA Fallback (dist/)"]
    CORS["CORS & 1MB JSON Parser"]
    Router["Express 5 Router (server/routes.ts)"]
    Auth["Auth Middleware (server/auth.ts)"]
    WS["WebSocket Hub (server/ws.ts)"]
    Sim["Match Simulator (server/simulator.ts)"]
    Pred["Prediction Engine (server/predictions.ts)"]
    Chat["Chat Handler (server/chat.ts)"]
    Queries["Fact Extractor (server/matchQueries.ts)"]
    AI["AI Service (server/ai.ts)"]
  end

  PG["Neon PostgreSQL (pg.Pool + TLS)"]
  Gemini["Google Gemini API (@google/genai)"]

  Browser -- "GET / /match/demo" --> Static
  Browser -- "HTTP /api/* + Bearer JWT" --> CORS --> Router
  Browser <-- "WSS /ws?matchId&since" --> WS

  Router --> Auth
  Router --> Pred
  Router --> Chat
  Router --> Queries
  Router --> Sim

  Sim -- "Tx: FOR UPDATE + INSERT ball" --> PG
  Sim -- "Tx: score completed over" --> Pred
  Sim -- "Immediate broadcastBall()" --> WS
  Sim -. "Async post-broadcast" .-> AI

  Pred -- "Tx: FOR UPDATE + UPDATE scored" --> PG
  Pred -- "broadcastEvent(leaderboard)" --> WS

  Chat -- "5/10s user window" --> AI
  Chat -- "INSERT chat_messages" --> PG
  Chat -- "broadcastEvent(chat)" --> WS

  Queries -- "Verified SQL aggregates" --> PG
  Router -- "Verbalize facts" --> AI

  WS -- "Replay seq > since" --> PG
  AI -- "Persist commentary (UNIQUE ball_id)" --> PG
  AI -. "HTTPS (backoff + cache)" .-> Gemini
```

---

## 2. Frontend Architecture

Built with React 19, Vite 6, TypeScript, Tailwind CSS v4, and React Router 7:

| Module | Responsibility |
| --- | --- |
| `src/main.tsx` | Mounts React root and imports Tailwind stylesheet (`src/index.css`). |
| `src/App.tsx` | Wraps routes in `AuthProvider` and `BrowserRouter` (`/` home, `/match/:id` match centre, `/predictions`, `/leaderboard`, `/chat`, `/ask`, `/profile`, `/login`, `/signup`). |
| `src/context/AuthContext.tsx` | Persists JWT and user object in `localStorage` (`krikbuzz_token`, `krikbuzz_user`); validates token via `GET /api/auth/me` on mount; clears state on invalid token or logout. |
| `src/lib/api.ts` | Centralized `fetch` wrapper attaching `Authorization: Bearer <token>` and throwing typed `ApiError(status, message, data)`. |
| `src/lib/useMatchStream.ts` | Coordinates initial REST snapshot (`match`, `leaderboard`, `chat`), WebSocket lifecycle (`connecting`, `live`, `reconnecting`, `offline`), `since=<lastSeq>` reconnect cursor, `seenSeqsRef` deduplication, and incremental state patching for `ball`, `commentary`, `chat`, `leaderboard`, and `sim_status` events. |
| `src/lib/format.ts` | Ball badge colors/labels (`W`, `6`, `4`, `wd`, `nb`, `b`, `lb`), time formatting, team initials, 1-based over display. |
| `src/components/*` | Modular panels: `Layout`, `Scoreboard`, `BallFeed`, `PredictionWidget`, `LeaderboardPanel`, `ChatPanel`, `AskPanel`, `AdminControlBar`. |
| `src/pages/*` | Route-level views composing shared panels with loading, empty, and error states. |

---

## 3. Backend Architecture

| Module | Responsibility |
| --- | --- |
| `server/index.ts` | Entrypoint. Loads config, initializes PostgreSQL, sets CORS/JSON middleware, mounts `/api`, attaches `/ws` to `http.Server`, serves `dist/` with SPA fallback, starts simulator when `SIM_ENABLED=true`, handles `SIGINT`/`SIGTERM` graceful shutdown (`pool.end()`). |
| `server/config.ts` | Loads `.env` via `dotenv`, validates required `JWT_SECRET` and `DATABASE_URL` (throws immediately if absent), applies safe defaults. |
| `server/db.ts` | Manages `pg.Pool` (max 10 connections), TLS auto-detection for Neon vs local Postgres, `withTransaction()`, `initSchema()`, idempotent `seedInitialData()`, `isUniqueViolation()` (`23505`), and `toIsoString()`. |
| `server/migrate.ts` | Standalone CLI migration runner (`npm run db:migrate` / `npm run db:migrate:dev`) reusing `createDatabase()`. |
| `server/routes.ts` | Express 5 router wiring REST endpoints, auth middleware, input validation, and centralized error handling. |
| `server/auth.ts` | `bcryptjs` hashing/comparison, JWT signing/verification, `requireAuth`, `optionalAuth`, `requireAdmin`. |
| `server/cricketRules.ts` | Pure rules engine: overs notation, run rate, strike rate, bucket mapping (`0-5`, `6-10`, `11+`), scoring (`10`/`3`/`0`), innings cycle numbering, rosters, delivery outcome rolls. |
| `server/simulator.ts` | Continuous timer + on-demand admin stepping with `FOR UPDATE` DB locking and per-match promise serialization. |
| `server/ws.ts` | Native `ws` room hub with synchronous-register → async-replay → dedupe-flush → live promotion and 25s heartbeat. |
| `server/matchQueries.ts` | Read projections (`getMatchSummary`, `getMatchDetail`, batting/bowling cards) and deterministic SQL fact extraction for Ask the Match. |
| `server/predictions.ts` | Prediction validation/locking, unique insertion, transactional over settlement, leaderboard aggregation. |
| `server/chat.ts` | Chat history, per-user 5/10s sliding-window rate limiter, moderation enforcement (`422`/`503`), persistence, WS broadcast. |
| `server/ai.ts` | `@google/genai` wrapper with milestone commentary filter, 8s spacing, bounded TTL caches, in-flight deduplication, exponential backoff, redacted error logging, and fail-closed moderation. |

---

## 4. Communication Flows

### Authentication & Authorization Flow
1. `POST /api/auth/signup` validates name/email/password, hashes password with `bcryptjs` (cost 10), hardcodes `role = 'fan'`, inserts into `users` (catching PostgreSQL `23505` as `409`), and returns a signed JWT.
2. `POST /api/auth/login` compares password against `password_hash` and returns a signed JWT.
3. Protected routes run `requireAuth`, which verifies the bearer JWT with `JWT_SECRET` and reloads the user row from PostgreSQL (`401` if invalid/missing/deleted).
4. Admin routes additionally run `requireAdmin` (`403` if `req.user.role !== 'admin'`).

### Cricket Simulation & Ball Persistence Flow
1. `stepMatch(matchId)` enters a per-match promise queue (`stepQueues`) so overlapping timer ticks and admin `POST /simulate` calls execute strictly sequentially.
2. Inside `db.withTransaction()`:
   - `SELECT ... FROM matches WHERE id = $1 FOR UPDATE`
   - `SELECT ... FROM match_state WHERE match_id = $1 FOR UPDATE`
   - Compute `seq = MAX(seq) + 1`, `over_number = floor(legal_balls / 6)`, `ball_number = (legal_balls % 6) + 1`.
   - Roll outcome (or apply admin `forceOutcome`).
   - Insert into `balls` (`UNIQUE(match_id, seq)`).
   - Advance `runs`, `wickets`, and `legal_balls` (**only** if `is_legal` is true — wides and no-balls never increment `legal_balls`).
   - Rotate strike on odd ran runs (`extras` for byes/leg-byes, `runs` otherwise); bring in next batter on wicket; swap strike and rotate bowler at end of over.
   - Transition innings at 6 overs, 10 wickets, or target chased; increment `current_innings` monotonically across match cycles so historical `(user_id, match_id, innings, over_number)` keys remain unique forever.
   - Update `matches` and `match_state` and `COMMIT`.
3. If the over completed (or innings changed), run `scoreCompletedOver()` in its own transaction and broadcast `leaderboard` if any rows scored.
4. Broadcast the `ball` WebSocket event immediately.
5. Trigger `ai.generateAndStoreCommentary(ball)` **fire-and-forget** so AI latency never blocks delivery.

### WebSocket Replay & Reconnection Flow

```mermaid
sequenceDiagram
  participant C as Client (useMatchStream)
  participant W as WS Hub (server/ws.ts)
  participant DB as PostgreSQL

  C->>W: Connect /ws?matchId=demo&since=15
  Note over W: Synchronously register socket<br/>with replaying = true, lastSentSeq = 15
  par Concurrent live ball arrives
    W->>W: Buffer seq=17 in sub.buffer
  and Async DB replay
    W->>DB: SELECT * FROM balls WHERE match_id='demo' AND seq > 15 ORDER BY seq ASC
    DB-->>W: [seq=16, seq=17]
  end
  W-->>C: Send seq=16 (lastSentSeq=16)
  W-->>C: Send seq=17 (lastSentSeq=17)
  Note over W: Sort & flush sub.buffer:<br/>discard seq=17 (<= lastSentSeq)
  Note over W: Set replaying = false (live mode)
  W-->>C: Future live ball seq=18
```

### Prediction Submission & Settlement Flow
1. `POST /api/matches/:id/predictions` checks match existence (`404`), bucket membership (`0-5`, `6-10`, `11+`, else `400`), innings/over lock state (rejects with `409` if any ball exists in target over), and inserts into `predictions` (`23505` duplicate → `409`).
2. When the 6th legal ball of an over completes, `scoreCompletedOver()` starts a transaction:
   - `SELECT id, bucket FROM predictions WHERE ... AND scored = FALSE FOR UPDATE`
   - `SELECT COALESCE(SUM(total_runs), 0) FROM balls WHERE match_id = $1 AND innings = $2 AND over_number = $3` (includes wides, no-balls, byes, leg-byes)
   - Scores `10` (exact), `3` (adjacent), `0` (miss)
   - Updates with `WHERE id = $3 AND scored = FALSE` so duplicate scoring is structurally impossible.

### Chat Moderation & Rate-Limiting Flow
1. Validate auth (`401`), match existence (`404`), and text length (`1–300` chars, `400`).
2. Enforce per-authenticated-user sliding window (`5 messages / 10s` → `429` with `Retry-After`).
3. Run `ai.moderateChat(text)`:
   - Local regex safety check → immediate `422` (`0` AI calls).
   - Normalized-text cache hit (10 min TTL, max 200) → instant result (`0` AI calls).
   - If Gemini is configured and in backoff / unavailable / malformed JSON → **fail closed** (`503`, `retryable: true`).
   - Otherwise call Gemini JSON classifier (`422` if disallowed, cache & proceed if allowed).
4. Persist to `chat_messages` and broadcast `{ type: "chat", message }` over WebSocket.

### Ask the Match Grounding Flow
1. `extractGroundedFacts()` runs deterministic regex intent matching against the question.
2. Supported intents query PostgreSQL directly (`COUNT(*) FILTER (WHERE ...)`, `SUM(...)`, `ORDER BY ...`) and convert `bigint` string aggregates via `Number(...)`.
3. Unsupported questions (or empty match) immediately return `supported: false` with **0 Gemini calls**.
4. Supported facts check the 60s Ask cache keyed by `(normalized question + JSON facts)`.
5. Gemini only verbalizes the supplied JSON facts under a strict system instruction; on failure/backoff, the exact deterministic fact sentence is returned (`provider: "fallback"`).

---

## 5. PostgreSQL Data Model

```mermaid
erDiagram
  users ||--o{ predictions : submits
  users ||--o{ chat_messages : posts
  matches ||--|| match_state : has_state
  matches ||--o{ balls : contains
  matches ||--o{ predictions : tracks
  matches ||--o{ chat_messages : hosts
  balls ||--o| commentary : annotated_by

  users {
    text id PK
    text name
    text email UK
    text password_hash
    text role "fan | admin"
    timestamptz created_at
  }

  matches {
    text id PK
    text team_a
    text team_b
    text status
    int current_innings
    text batting_team
    text bowling_team
    int runs
    int wickets
    int legal_balls
    timestamptz created_at
  }

  match_state {
    text match_id PK,FK
    text striker
    text non_striker
    text current_bowler
    int next_batter_index
    int bowler_index
    int target
    int innings_one_runs
    int innings_one_wickets
    int innings_one_legal_balls
    text innings_one_team
    int overs_per_innings
    text last_result
    boolean paused
    timestamptz updated_at
  }

  balls {
    text id PK
    text match_id FK
    int seq "UNIQUE(match_id, seq)"
    int innings
    int over_number
    int ball_number
    int runs
    int extras
    text extra_type
    int total_runs
    boolean is_wicket
    boolean is_legal
    text batter
    text bowler
    text dismissal_type
    timestamptz created_at
  }

  predictions {
    text id PK
    text user_id FK
    text match_id FK
    int innings
    int over_number
    text bucket "0-5 | 6-10 | 11+"
    int points
    int actual_runs
    boolean scored
    timestamptz created_at
  }

  chat_messages {
    text id PK
    text user_id FK
    text match_id FK
    text text
    timestamptz created_at
  }

  commentary {
    text id PK
    text ball_id UK,FK
    text text
    timestamptz created_at
  }
```

### Indexes
- `idx_balls_match_seq` on `balls(match_id, seq)` — fast WS replay & `GET /balls?since=`
- `idx_balls_match_innings_over` on `balls(match_id, innings, over_number)` — fast over totals, prediction locking & scoring
- `idx_predictions_match_over` on `predictions(match_id, innings, over_number, scored)` — fast settlement lookup
- `idx_predictions_match_user` on `predictions(match_id, user_id)` — fast user prediction history
- `idx_chat_match_created` on `chat_messages(match_id, created_at)` — fast recent chat history
- `idx_commentary_ball` on `commentary(ball_id)` — fast commentary joins

---

## 6. Concurrency, Error Handling & Security

- **Transactions & Locking:** `FOR UPDATE` row locks prevent race conditions between background ticks, admin triggers, and concurrent prediction settlement.
- **Idempotency:** Schema uses `IF NOT EXISTS`; seeding uses `ON CONFLICT DO NOTHING`; commentary uses `UNIQUE(ball_id)` + `ON CONFLICT DO NOTHING`; prediction scoring guards with `scored = FALSE`.
- **Error Handling:** Express 5 propagates async rejections to the `/api` error middleware (`500 Internal server error`, logging message only). Specific HTTP codes: `400` validation, `401` unauthenticated, `403` forbidden, `404` missing, `409` duplicate/locked, `422` moderation rejection, `429` rate limit, `503` moderation unavailable.
- **TLS & Secrets:** Neon connections enforce TLS (`rejectUnauthorized: true`). `JWT_SECRET` and `DATABASE_URL` are mandatory at boot. Gemini error logs redact `GEMINI_API_KEY`.
- **CORS:** In production, `CORS_ORIGIN` must explicitly list allowed origins; leaving it empty disables cross-origin requests (`origin: false`) because frontend and API share one origin.

---

## 7. Engineering Decisions & Trade-offs

| Decision | Why Chosen | Trade-off |
| --- | --- | --- |
| **Neon PostgreSQL instead of SQLite** | Runs cleanly on Render Free with no paid persistent disk; survives restarts and sleep/wake cycles. | Slightly higher latency per query over TLS than local SQLite file I/O. |
| **Embedded PGlite for default tests** | Real PostgreSQL SQL semantics (`FOR UPDATE`, `FILTER`, `23505`, `TIMESTAMPTZ`) without requiring external credentials in CI. | Slightly slower test startup (~4–9s WASM boot); live Neon still verified separately via `db:migrate` or `TEST_DATABASE_URL`. |
| **Single server serving SPA + API + WS** | Zero cross-origin complexity, single deploy unit, automatic `wss://` upgrade on port 443. | Frontend and backend deploy together instead of independently. |
| **Deterministic SQL before Gemini in Ask** | Eliminates hallucinated cricket statistics and slashes token usage on unsupported queries. | Narrower intent phrasing than open-ended LLM tool-calling. |
| **Milestone-only commentary + 8s spacing + backoff** | Keeps continuous match simulation viable on Gemini free-tier quotas. | Routine dots/singles use template commentary rather than unique LLM prose. |
| **Fail-closed chat moderation** | Guarantees unverified messages cannot bypass moderation during AI outages or `429` backoff. | Temporarily pauses clean chat submissions (`503`) until backoff clears. |
| **In-memory WS rooms, caches, rate limiter, simulator** | Minimal infrastructure and easy walkthrough clarity for a single-instance MVP. | Cannot scale past 1 replica without externalizing state to Redis. |

---

## 8. Future Scalability Path

1. **Redis Adapter:** Move WS room fan-out to Redis Pub/Sub, chat rate limits to Redis sorted sets, and AI caches/backoff state to Redis so multiple stateless Node replicas work seamlessly.
2. **Cookie Auth & CSRF:** Upgrade `localStorage` JWTs to `HttpOnly`, `Secure`, `SameSite=Lax` cookies with refresh tokens.
3. **Multi-Match Support:** Add admin CRUD routes for creating/closing arbitrary matches and decouple the simulator into a dedicated worker process.
4. **Expanded Ask Intents:** Add parameterized intents for runs remaining / required run rate, bowling economy comparisons, and fall-of-wickets timelines — still strictly SQL-backed.
5. **Observability:** Add structured JSON logs, Prometheus/OpenTelemetry metrics for WS connection count, replay latency, DB query time, and Gemini backoff frequency.
