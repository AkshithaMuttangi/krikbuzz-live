# KRIKBUZZ LIVE — Real-Time Cricket Match Centre

Full-stack real-time cricket match centre featuring an always-running demo match (`demo`), WebSocket delivery with zero-gap/zero-duplicate reconnect replay, JWT authentication with role-based access control, over-run predictions with transactional scoring and a live leaderboard, rate-limited fan chat with AI moderation, non-blocking AI commentary per ball, and a SQLite-grounded "Ask the Match" assistant.

## Architecture

```mermaid
flowchart LR
  subgraph Client["React + Vite + TypeScript"]
    UI["Pages & Match Centre UI"]
    WSClient["useMatchStream (since cursor + dedupe)"]
  end

  subgraph Server["Node.js + Express + ws"]
    API["REST API (/api/*)"]
    Auth["JWT + bcryptjs + RBAC"]
    Sim["Match Simulator (every 2.5s)"]
    WSHub["WebSocket Hub (/ws?matchId&since)"]
    AI["Gemini Service (@google/genai + fallback)"]
    Pred["Predictions & Transactional Scorer"]
    Chat["Fan Chat (5 msg / 10s + Moderation)"]
  end

  subgraph DB["SQLite (better-sqlite3, WAL)"]
    Tables["users · matches · match_state · balls · predictions · chat_messages · commentary"]
  end

  UI -->|HTTP + Bearer JWT| API
  WSClient <-->|WebSocket JSON| WSHub
  API --> Auth
  API --> Pred
  API --> Chat
  API --> AI
  Sim -->|1. Persist tx| Tables
  Sim -->|2. Score over tx| Pred
  Sim -->|3. Immediate broadcast| WSHub
  Sim -.->|4. Async non-blocking| AI
  AI -.->|commentary event| WSHub
  WSHub -->|Replay seq > since| Tables
  Chat --> Tables
  Chat -->|chat event| WSHub
  Pred --> Tables
```

## Tech Stack

- **Frontend:** React 19, Vite 6, TypeScript, Tailwind CSS v4, React Router 7, Lucide React
- **Backend:** Node.js, Express 5, TypeScript, native WebSocket (`ws`)
- **Database:** SQLite (`better-sqlite3`) with WAL mode, foreign keys, and SQL transactions
- **Auth:** JWT (`jsonwebtoken`), password hashing (`bcryptjs`)
- **AI:** Google Gemini via official `@google/genai` SDK (backend only) with deterministic fallback
- **Testing:** Vitest, Supertest, `ws` client (including 50-simultaneous-client test)

## Quick Start

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Set `GEMINI_API_KEY` if you want live Gemini commentary, moderation, and Ask the Match verbalization. When omitted, deterministic fallbacks keep every feature working without breaking the live feed.

### 3. Run in development (backend + frontend concurrently)
```bash
npm run dev
```
- Frontend: `http://localhost:5173` (proxies `/api` and `/ws` to backend)
- Backend API: `http://localhost:4000`
- WebSocket: `ws://localhost:4000/ws?matchId=demo`

### 4. Production build & start (single server)
```bash
npm run build
npm start
```
Express serves the built React app from `dist/` along with `/api` and `/ws` on `http://localhost:4000`.

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `4000` | HTTP + WebSocket server port |
| `DB_PATH` | `./data/krikbuzz.db` | Persistent SQLite database path |
| `JWT_SECRET` | dev secret | Secret used to sign/verify JWTs (set securely in production) |
| `JWT_EXPIRES_IN` | `7d` | JWT expiration window |
| `DEMO_ADMIN_NAME` | `Match Admin` | Seeded admin display name |
| `DEMO_ADMIN_EMAIL` | `admin@krikbuzz.live` | Seeded admin email |
| `DEMO_ADMIN_PASSWORD` | `AdminPass!2026` | Seeded admin password (override in production) |
| `DEMO_FAN_NAME` | `Arjun Fan` | Seeded demo fan display name |
| `DEMO_FAN_EMAIL` | `fan@krikbuzz.live` | Seeded demo fan email |
| `DEMO_FAN_PASSWORD` | `FanPass!2026` | Seeded demo fan password |
| `SIM_ENABLED` | `true` | Auto-start the `demo` match simulator on boot |
| `SIM_INTERVAL_MS` | `2500` | Milliseconds between simulated deliveries |
| `SIM_OVERS_PER_INNINGS` | `6` | Overs per innings before innings/cycle transition |
| `GEMINI_API_KEY` | *(empty)* | Google Gemini API key (backend only) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model ID |
| `AI_TIMEOUT_MS` | `5000` | Timeout before falling back deterministically |

## Seeded Demo Credentials

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@krikbuzz.live` | `AdminPass!2026` |
| Fan | `fan@krikbuzz.live` | `FanPass!2026` |

> Note: Override `DEMO_ADMIN_PASSWORD` and `JWT_SECRET` in production deployments. Self-service signup (`POST /api/auth/signup`) always creates a `fan` user and ignores any client-supplied `role`.

## Database Initialization

On startup, `server/db.ts` automatically creates the database file (and parent directory) and initializes:
- `users` (`id`, `name`, `email UNIQUE`, `password_hash`, `role CHECK IN ('fan','admin')`, `created_at`)
- `matches` (`id`, `team_a`, `team_b`, `status`, `current_innings`, `batting_team`, `bowling_team`, `runs`, `wickets`, `legal_balls`, `created_at`)
- `match_state` (persisted striker, non-striker, bowler, innings-1 summary, target, paused flag)
- `balls` (`UNIQUE(match_id, seq)`)
- `predictions` (`UNIQUE(user_id, match_id, innings, over_number)`)
- `chat_messages`
- `commentary` (`UNIQUE(ball_id)`)

It also seeds the `demo` match and demo admin/fan accounts idempotently.

## API Documentation

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Returns `{ "status": "ok" }` |
| `POST` | `/api/auth/signup` | Public | Create fan account; returns `201 { token, user }` |
| `POST` | `/api/auth/login` | Public | Authenticate; returns `200 { token, user }` |
| `GET` | `/api/auth/me` | Bearer JWT | Return current authenticated user |
| `GET` | `/api/matches` | Public | List matches including `demo` |
| `GET` | `/api/matches/:id` | Public | Scoreboard, batters, bowler, last 6, current over, recent balls |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | All balls with `seq > since` ordered ASC |
| `POST` | `/api/matches/:id/predictions` | Bearer JWT | Submit prediction (`0-5`, `6-10`, `11+`); `409` if duplicate/locked |
| `GET` | `/api/matches/:id/predictions` | Bearer JWT | Current user's predictions for the match |
| `GET` | `/api/matches/:id/leaderboard` | Public | Ranked leaderboard |
| `GET` | `/api/matches/:id/chat` | Public | Recent chat history |
| `POST` | `/api/matches/:id/chat` | Bearer JWT | Post message; `429` if >5 msgs/10s, `422` if blocked by moderation |
| `POST` | `/api/matches/:id/ask` | Public | Database-grounded Q&A assistant |
| `POST` | `/api/matches/:id/simulate` | Admin JWT | Step/pause/resume/set_interval (`403` for fans) |

## WebSocket Protocol & Reconnection Algorithm

Endpoint: `/ws?matchId=demo&since=<seq>`

### Event types
- `ball` — `{ type: "ball", seq, matchId, innings, over, ball, runs, extras, extraType, totalRuns, isWicket, isLegal, batter, bowler, dismissalType, createdAt }`
- `commentary` — `{ type: "commentary", matchId, ballId, seq, text, source, createdAt }`
- `chat` — `{ type: "chat", matchId, message: { id, text, user, createdAt } }`
- `leaderboard` — `{ type: "leaderboard", matchId, innings, over, actualRuns, leaderboard }`

### Zero-gap, duplicate-free replay (`server/ws.ts`)
1. Parse `matchId` and optional `since`.
2. Register the socket in `replaying = true` mode so concurrent live deliveries are buffered.
3. Query SQLite for all balls with `seq > since` ordered `ASC`.
4. Send replayed balls while updating per-client `lastSentSeq`.
5. Flush buffered live events sorted `ASC`, discarding any `seq <= lastSentSeq`.
6. Flip `replaying = false` to transition cleanly into live streaming.
7. Heartbeat `ping`/`pong` every 25s removes dead connections.

## Prediction Scoring Algorithm

- Allowed buckets: `0-5`, `6-10`, `11+`
- One prediction per user per `(match_id, innings, over_number)` enforced by SQLite `UNIQUE` constraint.
- Predictions lock once the first delivery of the target over begins (`HTTP 409`).
- When the 6th legal delivery of an over completes, `scoreCompletedOver()` runs in a SQLite transaction:
  - Sums `total_runs` (including all wides, no-balls, byes, leg-byes) for that over.
  - Exact bucket = **10 points**, adjacent bucket = **3 points**, otherwise **0 points**.
  - `WHERE id = ? AND scored = 0` prevents double scoring.

## AI Grounding & Hallucination Prevention

1. **Non-blocking commentary:** Every delivery is persisted and broadcast over WebSocket *before* Gemini is called. Commentary generation runs asynchronously, uses only single-delivery facts (runs, extras, wicket, dismissal, over/ball), enforces `UNIQUE(ball_id)`, and emits a separate `commentary` event.
2. **Ask the Match:** `server/matchQueries.ts` runs deterministic SQLite queries for supported questions (top scorer, batter runs, most wickets, current score, run rate, wickets fallen, previous over, last delivery, current batters). Gemini only verbalizes the verified JSON facts returned by SQLite. Unsupported questions return a clear refusal (`supported: false`).
3. **Chat moderation:** Runs deterministic safety patterns immediately plus Gemini classification when `GEMINI_API_KEY` is configured. Rejected messages return `HTTP 422` and are never persisted or broadcast.

## Testing

```bash
npm run typecheck
npm test
```

Tests run against real ephemeral SQLite databases, Express HTTP servers, and WebSocket servers:
- `tests/auth.test.ts` — Health contract, signup/login, duplicate email, invalid password, spoofed role defense, fan 403 / admin 200 simulation
- `tests/live-feed.test.ts` — Monotonic `seq`, wides/no-balls/byes/leg-byes legality, run rate, over completion, `since` ball history
- `tests/websocket.test.ts` — Live ball order, reconnect replay with `since=5`, 50 simultaneous clients
- `tests/predictions.test.ts` — Valid/invalid buckets, duplicate 409, locked over 409, exact=10 / adjacent=3 / miss=0 scoring, idempotency
- `tests/chat.test.ts` — Persistence & WS broadcast, 422 moderation rejection, 429 per-user rate limit (5/10s)
- `tests/ai.test.ts` — Non-blocking commentary broadcast order, DB-grounded answers, unsupported question refusal

## Known Limitations & Scaling Considerations

- **Single-process SQLite & in-memory WS rooms:** Works cleanly on one Node instance. For horizontal scaling across multiple pods, migrate DB to PostgreSQL, replace in-memory rate-limit timestamps with Redis, and fan out WS events via Redis Pub/Sub.
- **Moderation fallback:** Without `GEMINI_API_KEY`, moderation relies on a deterministic keyword/pattern filter rather than semantic nuance (documented in `server/ai.ts`).
- **Continuous demo cycles:** Innings numbers increment monotonically (`1, 2, 3, 4...`) across repeatable match cycles so `seq` and `(user_id, match_id, innings, over_number)` remain permanently unique without deleting history.
