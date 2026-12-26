# KRIKBUZZ LIVE — Real-Time Cricket Match Centre

Full-stack real-time cricket match centre featuring an always-running demo match (`demo`), WebSocket delivery with zero-gap/zero-duplicate reconnect replay, JWT authentication with role-based access control, over-run predictions with transactional scoring and a live leaderboard, rate-limited fan chat with AI moderation, non-blocking AI commentary per ball, and a PostgreSQL-grounded "Ask the Match" assistant.

Designed to run on **Render Free + Neon PostgreSQL Free** with zero persistent disk required.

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

  subgraph DB["Neon PostgreSQL (pg Pool + SSL)"]
    Tables["users · matches · match_state · balls · predictions · chat_messages · commentary"]
  end

  UI -->|HTTP + Bearer JWT| API
  WSClient <-->|WebSocket JSON| WSHub
  API --> Auth
  API --> Pred
  API --> Chat
  API --> AI
  Sim -->|1. Persist tx (FOR UPDATE)| Tables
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
- **Database:** PostgreSQL (`pg` Pool with TLS/SSL for Neon; tested against WASM PostgreSQL `@electric-sql/pglite` or live `TEST_DATABASE_URL`)
- **Auth:** JWT (`jsonwebtoken`), password hashing (`bcryptjs`)
- **AI:** Google Gemini via official `@google/genai` SDK (backend only) with deterministic fallback
- **Testing:** Vitest, Supertest, `ws` client (including 50-simultaneous-client & restart persistence tests)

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
Set your required variables:
- `DATABASE_URL` — your Neon PostgreSQL connection string (`postgresql://...?sslmode=require`). See [DATABASE_MIGRATION.md](./DATABASE_MIGRATION.md).
- `JWT_SECRET` — strong random secret (server refuses to start if missing).
- `GEMINI_API_KEY` — optional; enables live Gemini commentary, moderation, and Ask the Match.

### 3. Initialize / migrate the database (optional — also runs automatically on boot)
```bash
npm run db:migrate:dev
```

### 4. Run in development (backend + frontend concurrently)
```bash
npm run dev
```
- Frontend: `http://localhost:5173` (proxies `/api` and `/ws` to backend)
- Backend API: `http://localhost:4000`
- WebSocket: `ws://localhost:4000/ws?matchId=demo`

### 5. Production build & start (Render Free compatible)
```bash
npm ci --include=dev && npm run build
npm start
```
Express serves the built React app from `dist/` along with `/api` and `/ws` on `PORT`.

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `4000` | HTTP + WebSocket server port (auto-set by Render) |
| `DATABASE_URL` | *(required)* | PostgreSQL / Neon connection string (TLS enabled automatically for hosted DBs) |
| `JWT_SECRET` | *(required)* | Secret used to sign/verify JWTs (server refuses to start if unset) |
| `JWT_EXPIRES_IN` | `7d` | JWT expiration window |
| `DEMO_ADMIN_NAME` | `Match Admin` | Seeded admin display name |
| `DEMO_ADMIN_EMAIL` | `admin@krikbuzz.live` | Seeded admin email (override in production) |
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
| `CORS_ORIGIN` | dev: `http://localhost:5173`, prod: *(empty)* | Allowed comma-separated origins (empty in prod = same-origin only) |

## Database Schema

Initialized automatically on startup (and via `npm run db:migrate`) in `server/db.ts`:
- `users` (`id`, `name`, `email UNIQUE`, `password_hash`, `role CHECK IN ('fan','admin')`, `created_at TIMESTAMPTZ`)
- `matches` (`id`, `team_a`, `team_b`, `status`, `current_innings`, `batting_team`, `bowling_team`, `runs`, `wickets`, `legal_balls`, `created_at TIMESTAMPTZ`)
- `match_state` (striker, non-striker, bowler, innings-1 summary, target, `paused BOOLEAN`)
- `balls` (`is_wicket BOOLEAN`, `is_legal BOOLEAN`, `UNIQUE(match_id, seq)`)
- `predictions` (`scored BOOLEAN`, `UNIQUE(user_id, match_id, innings, over_number)`)
- `chat_messages`
- `commentary` (`UNIQUE(ball_id)`)

Seeding uses `ON CONFLICT (...) DO NOTHING` so repeated startups never duplicate admin, fan, or `demo` rows.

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

### Zero-gap, duplicate-free replay (`server/ws.ts`)
1. Parse `matchId` and optional `since`.
2. **Synchronously** register the socket in `replaying = true` mode before any async DB query so concurrent live balls buffer.
3. Query PostgreSQL for all balls with `seq > since` ordered `ASC`.
4. Send replayed balls while updating per-client `lastSentSeq`.
5. Flush buffered live events sorted `ASC`, discarding any `seq <= lastSentSeq`.
6. Flip `replaying = false` for seamless live streaming.
7. Heartbeat `ping`/`pong` every 25s reaps dead connections.

## Testing

```bash
npm run typecheck
npm test
```

By default `npm test` runs against embedded real WASM PostgreSQL (`@electric-sql/pglite`). To run against a live Neon database branch, set `TEST_DATABASE_URL`:
```bash
TEST_DATABASE_URL="postgresql://...?sslmode=require" npm test
```

## Scaling & Notes
- **Render Free + Neon Free:** Works with zero persistent disk; all data persists across deploys and cold starts.
- **Single instance recommended:** WebSocket rooms and per-user chat rate-limit windows are in-memory. To scale horizontally across multiple Node instances, back WS rooms and rate limits with Redis.
