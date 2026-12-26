# Krikbuzz Live

A full-stack, real-time cricket match centre featuring an always-running demo match (`demo`), sequence-based WebSocket streaming with gapless reconnect replay, JWT authentication with role-based access control, over-run predictions with transactional scoring, a live leaderboard, rate-limited fan chat with AI moderation, milestone-gated Gemini commentary, and a PostgreSQL-grounded **Ask the Match** assistant.

- **GitHub Repository:** https://github.com/AkshithaMuttangi/krikbuzz-live
- **Live Application:** *Pending deployment / incognito browser verification*

---

## Table of Contents

1. [Project Overview & Objectives](#1-project-overview--objectives)
2. [Feature Status](#2-feature-status)
3. [Technology Stack](#3-technology-stack)
4. [System Architecture](#4-system-architecture)
5. [Prerequisites & Installation](#5-prerequisites--installation)
6. [Environment Configuration](#6-environment-configuration)
7. [Database Setup & Migration](#7-database-setup--migration)
8. [Local Development](#8-local-development)
9. [Test & Demo Accounts](#9-test--demo-accounts)
10. [API Reference](#10-api-reference)
11. [WebSocket Protocol & Reconnection](#11-websocket-protocol--reconnection)
12. [AI Design & Usage](#12-ai-design--usage)
13. [Database Schema Overview](#13-database-schema-overview)
14. [Testing & Actual Results](#14-testing--actual-results)
15. [Deployment (Render Free + Neon Free)](#15-deployment-render-free--neon-free)
16. [Security Considerations](#16-security-considerations)
17. [Known Limitations & Engineering Trade-offs](#17-known-limitations--engineering-trade-offs)
18. [Documentation Map](#18-documentation-map)
19. [AI Assistance Disclosure](#19-ai-assistance-disclosure)
20. [Author & Project Information](#20-author--project-information)

---

## 1. Project Overview & Objectives

Krikbuzz Live models the engineering challenges of a live sports companion product rather than a static UI mockup:

- **Reliable live delivery:** Every delivery is persisted to PostgreSQL inside a transaction *before* it is broadcast over WebSocket, and reconnecting clients replay missed deliveries strictly in ascending sequence order without gaps or duplicates.
- **Correct cricket rules:** Distinguishes legal deliveries (dots, 1–6, wickets, byes, leg-byes) from illegal deliveries (wides, no-balls), calculates overs and run rate correctly, rotates strike, cycles bowlers, and transitions innings across repeatable match cycles.
- **Transactional fan competition:** Fans predict over-run buckets (`0-5`, `6-10`, `11+`) before an over begins; predictions lock on the first delivery of the target over and settle once in a PostgreSQL transaction with row locking (`FOR UPDATE`).
- **Grounded, quota-safe AI:** Gemini (`gemini-3.5-flash-lite`) verbalizes *verified* PostgreSQL facts for Ask the Match, moderates chat with fail-closed safety during outages, and only runs commentary on meaningful match events (wickets, fours, sixes, no-balls) with spacing, caching, and exponential backoff.

---

## 2. Feature Status

Statuses reflect verified behavior in the current repository:

| Feature | Status | Notes |
| --- | --- | --- |
| Cricket match simulation (`demo`) | Implemented & verified | Runs automatically (`SIM_ENABLED=true`, default 2.5s interval), repeatable 6-over innings cycles with monotonic `seq` and `innings`. |
| Live scoreboard & ball-by-ball updates | Implemented & verified | Team score, overs, run rate, target chase banner, batters, bowler, last 6 deliveries, current over, recent feed. |
| WebSocket communication (`/ws`) | Implemented & verified | Native `ws` server with `ball`, `commentary`, `chat`, `leaderboard`, and `sim_status` events; 25s ping/pong heartbeat. |
| Historical replay & reconnection | Implemented & verified | Buffer → PostgreSQL replay (`seq > since`) → dedupe → live switch; verified with `since=5` concurrent live balls and 50 simultaneous clients. |
| JWT authentication & role-based access | Implemented & verified | `bcryptjs` (cost 10), strict required `JWT_SECRET`, server-enforced `fan` / `admin` roles; client-supplied roles ignored on signup. |
| Fan predictions & automatic scoring | Implemented & verified | `0-5`, `6-10`, `11+` buckets; `UNIQUE(user_id, match_id, innings, over_number)`; locks on first ball (`409`); exact `10`, adjacent `3`, miss `0`. |
| Leaderboard | Implemented & verified | Ranked live from PostgreSQL with exact/adjacent breakdown and WS push after over settlement. |
| Real-time fan chat | Implemented & verified | Authenticated POST, persisted history, WS `"chat"` event broadcast, per-user rate limit (`5 msgs / 10s` → `429`). |
| AI chat moderation | Implemented & verified | Local regex safety filter (`422`), 10-min cache, Gemini JSON classifier, fail-closed `503` when Gemini is unavailable/in backoff. |
| Gemini-powered commentary | Implemented & verified | Async post-broadcast; milestone-only (`wicket`, `4`, `6`, `no_ball`) with 8s spacing + `UNIQUE(ball_id)` + deterministic fallback for all other balls / backoff. |
| Ask the Match (DB-grounded Q&A) | Implemented & verified | 9 supported SQL query intents + clear refusal (`supported: false`) for unsupported questions; 60s cache; deterministic fallback during backoff. |
| Admin controls (`/api/matches/:id/simulate`) | Implemented & verified | Admin-only `step` (with optional `forceOutcome`/`count`), `pause`, `resume`, `set_interval`; returns `403` for fans. |
| Multi-match creation UI | Not implemented | Application centers on the seeded `demo` match (routes accept `:id` for extensibility). |
| Ask the Match "runs needed for target" intent | Not implemented | Not matched by a dedicated regex in `server/matchQueries.ts`; `What is the current score?` includes `Target: <N>.` during Innings 2. |
| Redis-backed horizontal scaling | Not implemented | WS rooms, simulator mutex, AI caches/backoff, and chat rate limits are in-memory (single-instance deployment). |
| Live deployed Render URL verification | Pending | Not yet verified in an incognito browser against a live public URL. |

---

## 3. Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, Vite 6, TypeScript, Tailwind CSS v4, React Router 7, Lucide React |
| **Backend** | Node.js (tested on v24.13.0), Express 5, TypeScript, `tsx` (dev runner), `dotenv`, `cors` |
| **Database** | PostgreSQL via `pg` (`Pool` with TLS/SSL for Neon PostgreSQL Free); WASM PostgreSQL (`@electric-sql/pglite`) for hermetic local tests |
| **Real-Time** | Native WebSocket library (`ws` v8) on server + browser `WebSocket` API in `useMatchStream` |
| **Authentication** | JSON Web Tokens (`jsonwebtoken` v9) and `bcryptjs` password hashing |
| **AI** | Google Gemini API via official `@google/genai` SDK (default model `gemini-3.5-flash-lite`, backend only) |
| **Testing** | Vitest v3, Supertest v7, `ws` client |
| **Deployment Target** | Single Node.js service on Render Free (serving built `dist/` + `/api` + `/ws`) + Neon PostgreSQL Free |

---

## 4. System Architecture

```mermaid
flowchart LR
  subgraph Client["React + Vite Frontend"]
    Pages["Pages (Home, Match Centre, Predictions, Leaderboard, Chat, Ask, Profile, Auth)"]
    Stream["useMatchStream (REST snapshot + WS since cursor)"]
  end

  subgraph Server["Node.js + Express 5 + ws"]
    API["REST API (/api/*)"]
    Auth["JWT + bcryptjs + RBAC"]
    Sim["Match Simulator (FOR UPDATE + mutex)"]
    WSHub["WebSocket Hub (/ws?matchId&since)"]
    Pred["Predictions & Settlement"]
    Chat["Fan Chat (5/10s + Moderation)"]
    AI["Gemini Service (@google/genai + Cache + Backoff)"]
  end

  subgraph DB["Neon PostgreSQL (pg Pool + SSL)"]
    Tables["users · matches · match_state · balls · predictions · chat_messages · commentary"]
  end

  Pages -->|HTTP + Bearer JWT| API
  Stream <-->|WebSocket JSON| WSHub
  API --> Auth
  API --> Pred
  API --> Chat
  API --> AI
  Sim -->|1. Persist tx| Tables
  Sim -->|2. Score completed over| Pred
  Sim -->|3. Immediate ball event| WSHub
  Sim -.->|4. Async milestone-gated| AI
  AI -.->|commentary event| WSHub
  WSHub -->|Replay seq > since| Tables
  Chat --> Tables
  Chat -->|chat event| WSHub
  Pred --> Tables
```

For deep component flows, concurrency guarantees, and trade-offs, see [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## 5. Prerequisites & Installation

- **Node.js** (developed and tested on `v24.13.0`; modern LTS Node 20+/22+/24+ supported)
- **npm** (tested on `11.6.2`)
- **PostgreSQL database** (recommended: [Neon PostgreSQL Free](https://neon.tech))
- **Google Gemini API key** (optional for offline development; required for live Gemini commentary, moderation, and Ask the Match verbalization)

```bash
git clone https://github.com/AkshithaMuttangi/krikbuzz-live.git
cd krikbuzz-live
npm install
```

---

## 6. Environment Configuration

Copy the template and fill in your local values (never commit `.env`):

```bash
cp .env.example .env
```

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | `4000` | HTTP and WebSocket server port (auto-injected by Render). |
| `NODE_ENV` | No | `development` | Runtime mode (`development`, `production`, `test`). |
| `DATABASE_URL` | **Yes** | *(none)* | PostgreSQL / Neon connection string. Server refuses to start if unset. |
| `TEST_DATABASE_URL` | No | *(none)* | Optional dedicated PostgreSQL URL for running Vitest against live Postgres instead of embedded PGlite. |
| `JWT_SECRET` | **Yes** | *(none)* | Signing secret for JWTs. Server refuses to start if unset (no hardcoded fallback). |
| `JWT_EXPIRES_IN` | No | `7d` | JWT expiration window. |
| `DEMO_ADMIN_NAME` | No | `Match Admin` | Display name for seeded admin account. |
| `DEMO_ADMIN_EMAIL` | No | `admin@krikbuzz.live` | Seeded admin email (override with a unique value in production). |
| `DEMO_ADMIN_PASSWORD` | No | `AdminPass!2026` | Seeded admin password (override with a strong unique password in production). |
| `DEMO_FAN_NAME` | No | `Arjun Fan` | Display name for seeded demo fan account. |
| `DEMO_FAN_EMAIL` | No | `fan@krikbuzz.live` | Seeded demo fan email. |
| `DEMO_FAN_PASSWORD` | No | `FanPass!2026` | Seeded demo fan password (override in production). |
| `SIM_ENABLED` | No | `true` | Auto-start the `demo` simulator on server boot. |
| `SIM_INTERVAL_MS` | No | `2500` | Milliseconds between simulated deliveries. |
| `SIM_OVERS_PER_INNINGS` | No | `6` | Overs per innings before innings/cycle transition. |
| `GEMINI_API_KEY` | No | *(empty)* | Backend-only Gemini API key. Never prefix with `VITE_`. |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Gemini model name passed to `@google/genai`. |
| `AI_TIMEOUT_MS` | No | `5000` | Request timeout before fallback / backoff triggers. |
| `CORS_ORIGIN` | No | dev: `http://localhost:5173`, prod: *(empty)* | Comma-separated allowed origins. Empty in production disables cross-origin access (same-origin only). |

See [DEVELOPMENT.md](./DEVELOPMENT.md) for step-by-step instructions on generating `JWT_SECRET` and obtaining a Neon URL.

---

## 7. Database Setup & Migration

Schema initialization and idempotent seeding (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `ON CONFLICT DO NOTHING`) run automatically on server boot and can also be invoked explicitly:

```bash
# Development (via tsx)
npm run db:migrate:dev

# Production (after npm run build)
npm run db:migrate
```

Running migrations repeatedly is safe and will not duplicate accounts or delete match history. See [DATABASE_MIGRATION.md](./DATABASE_MIGRATION.md) for background on the SQLite → Neon PostgreSQL migration.

---

## 8. Local Development

Start both backend (`http://localhost:4000`, `ws://localhost:4000/ws`) and Vite frontend (`http://localhost:5173`, proxying `/api` and `/ws`):

```bash
npm run dev
```

Or run them separately:

```bash
npm run dev:server
npm run dev:client
```

Production build and single-server startup:

```bash
npm run build
npm start
```

---

## 9. Test & Demo Accounts

On first boot, `seedInitialData()` in `server/db.ts` seeds one `admin` account (`DEMO_ADMIN_EMAIL` / `DEMO_ADMIN_PASSWORD`) and one `fan` account (`DEMO_FAN_EMAIL` / `DEMO_FAN_PASSWORD`).

- **Public repo policy:** Actual production or evaluator credentials are **not** published in this repository. They are supplied separately via a private channel (and local walkthrough notes live in the gitignored `DEMO_CREDENTIALS.md`).
- **Create a local fan account:** Open `/signup` or call `POST /api/auth/signup`. Signup always assigns `role: "fan"`.
- **Switch roles locally:** Use a normal browser window for a fan and an Incognito/private window for an admin so both `localStorage` sessions stay independent.

---

## 10. API Reference

All routes are defined in `server/routes.ts` and mounted under `/api`:

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Health check returning `{ "status": "ok" }`. |
| `POST` | `/api/auth/signup` | Public | Register a new `fan` user; returns `201 { token, user }`, `409` on duplicate email. |
| `POST` | `/api/auth/login` | Public | Authenticate user; returns `200 { token, user }`, `401` on invalid credentials. |
| `GET` | `/api/auth/me` | Bearer JWT | Return the authenticated user reloaded from PostgreSQL. |
| `GET` | `/api/matches` | Public | List matches (including `demo`) plus `meta` (`aiEnabled`, `aiModel`, `aiStats`, `connectedClients`). |
| `GET` | `/api/matches/:id` | Public | Detailed scoreboard, current batters/bowler, batting/bowling cards, `lastSix`, `currentOver`, `recentBalls`. |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | All balls with `seq > since` ordered ascending by `seq`, joined with commentary. |
| `POST` | `/api/matches/:id/predictions` | Bearer JWT | Submit `{ innings, over, bucket }`; returns `201`, `400` invalid input, `409` duplicate or locked over. |
| `GET` | `/api/matches/:id/predictions` | Bearer JWT | Return the authenticated user's predictions for the match. |
| `GET` | `/api/matches/:id/leaderboard` | Public | Ranked leaderboard with total points, predictions count, exact count, adjacent count. |
| `GET` | `/api/matches/:id/chat` | Public | Fetch recent chat history (default limit `50`, max `100`). |
| `POST` | `/api/matches/:id/chat` | Bearer JWT | Post `{ text }` (≤300 chars); returns `201`, `429` rate limit, `422` blocked, `503` moderation unavailable. |
| `POST` | `/api/matches/:id/ask` | Public | Grounded Q&A `{ question }` (≤300 chars); returns `{ answer, supported, provider, facts }`. |
| `POST` | `/api/matches/:id/simulate` | Admin JWT | Control simulation (`step`, `pause`, `resume`, `set_interval`); `401` unauth, `403` fan. |

---

## 11. WebSocket Protocol & Reconnection

Connect to:

```text
ws://localhost:4000/ws?matchId=demo&since=<optional_last_seq>
```

*(In production over HTTPS, `src/lib/useMatchStream.ts` automatically connects with `wss://`.)*

### Server-to-Client Events

| Event `type` | Trigger | Key Fields |
| --- | --- | --- |
| `ball` | Immediately after DB commit (or during replay) | `seq`, `matchId`, `innings`, `over`, `ball`, `runs`, `extras`, `extraType`, `totalRuns`, `isWicket`, `isLegal`, `batter`, `bowler`, `dismissalType`, `createdAt` |
| `commentary` | Async after delivery broadcast | `matchId`, `ballId`, `seq`, `text`, `source`, `createdAt` |
| `chat` | After moderation passes and DB commit | `matchId`, `message: { id, text, user, createdAt }` |
| `leaderboard` | After a completed over settles predictions | `matchId`, `innings`, `over`, `actualRuns`, `leaderboard` |
| `sim_status` | Admin `pause` / `resume` | `matchId`, `paused`, `intervalMs` |

### Zero-Gap, Zero-Duplicate Replay Algorithm (`server/ws.ts`)

1. Parse `matchId` and optional non-negative integer `since`.
2. **Synchronously** register the client with `replaying = true` *before* any async PostgreSQL query so concurrent live `ball` events buffer in memory.
3. Query PostgreSQL for all balls with `seq > since` ordered `ASC` (or `MAX(seq)` for fresh clients without `since`).
4. Stream missed balls while updating per-client `lastSentSeq`.
5. Sort and flush buffered live events, discarding any event with `seq <= lastSentSeq`.
6. Flip `replaying = false` to transition cleanly to live delivery.

A 25-second `ping`/`pong` heartbeat terminates dead sockets.

---

## 12. AI Design & Usage

- **SDK & Model:** Official `@google/genai` SDK, backend only, default model `gemini-3.5-flash-lite`.
- **Non-blocking milestone commentary:** Balls persist and broadcast first. Only wickets, fours, sixes, and no-balls call Gemini (with 8s minimum spacing + `UNIQUE(ball_id)`); routine deliveries receive instant deterministic commentary.
- **Database-grounded Ask the Match:** `server/matchQueries.ts` computes facts deterministically from PostgreSQL before Gemini ever runs. Unsupported questions return `supported: false` with 0 API calls. Repeated `(question, facts)` pairs hit a 60s cache.
- **Fail-closed chat moderation:** Obvious abuse blocks immediately via regex (`422`, 0 API calls). Clean uncached messages pass through Gemini JSON classification (10-min cache). If `GEMINI_API_KEY` is configured and Gemini is unavailable/rate-limited, chat fails closed with `503` instead of silently allowing unverified messages.
- **Exponential backoff:** `429` / transient errors trigger exponential backoff (`10s` → `5m`, honoring Google's `retryDelay` hint) with a single redacted warning per window.

See [AI_USAGE.md](./AI_USAGE.md) for full transparency on both in-app AI and AI tools used during development.

---

## 13. Database Schema Overview

Initialized in `server/db.ts` (PostgreSQL):

| Table | Purpose | Key Constraints |
| --- | --- | --- |
| `users` | Registered fans and seeded admin/demo accounts | `id PK`, `email UNIQUE`, `role CHECK IN ('fan','admin')` |
| `matches` | Current match metadata and scoreboard totals | `id PK` (seeded `'demo'`) |
| `match_state` | Striker, non-striker, bowler, target, innings-1 summary, paused flag | `match_id PK FK -> matches(id) ON DELETE CASCADE` |
| `balls` | Append-only delivery log | `UNIQUE(match_id, seq)`, `FK -> matches(id)` |
| `predictions` | Fan over-run predictions and settled points | `UNIQUE(user_id, match_id, innings, over_number)`, `bucket CHECK IN ('0-5','6-10','11+')` |
| `chat_messages` | Persisted moderated fan chat | `FK -> users(id)`, `FK -> matches(id)` |
| `commentary` | One commentary line per ball | `ball_id UNIQUE FK -> balls(id) ON DELETE CASCADE` |

Indexes: `idx_balls_match_seq`, `idx_balls_match_innings_over`, `idx_predictions_match_over`, `idx_predictions_match_user`, `idx_chat_match_created`, `idx_commentary_ball`.

---

## 14. Testing & Actual Results

```bash
npm run typecheck
npm test
npm run build
```

Tests run against real embedded WASM PostgreSQL (`@electric-sql/pglite`) by default, or against a live PostgreSQL branch when `TEST_DATABASE_URL` is set.

| Suite | Tests | Scope |
| --- | --- | --- |
| `tests/auth.test.ts` | 8 | Exact `/api/health`, signup/login, duplicate `409`, spoofed role defense, fan `403` / admin `200` |
| `tests/live-feed.test.ts` | 4 | Demo match, monotonic `seq`, wides/no-balls/byes/leg-byes legality, run rate, over roll-over, `since` |
| `tests/websocket.test.ts` | 3 | Live ordering, `since=5` replay with concurrent balls, 50 simultaneous clients |
| `tests/predictions.test.ts` | 4 | Validation, duplicate `409`, locked over `409`, `10`/`3`/`0` scoring incl. extras, no double scoring |
| `tests/chat.test.ts` | 3 | Persistence + WS broadcast, `422` moderation rejection, `429` per-user 5/10s rate limit |
| `tests/ai.test.ts` | 3 | Non-blocking commentary ordering, DB-grounded Ask answers, unsupported refusal |
| `tests/ai-resilience.test.ts` | 3 | Milestone-only commentary, caching, `429` exponential backoff, fail-closed moderation |
| `tests/persistence.test.ts` | 2 | Idempotent repeated init/seeding, persistence across full server restarts |

Latest verified run (see final report for timestamped re-run): **`npm run typecheck` passed (0 errors), `npm test` passed 8/8 files (30/30 tests), `npm run build` passed (`dist/` + `dist-server/`).**

---

## 15. Deployment (Render Free + Neon Free)

1. Provision a free database on [Neon](https://neon.tech) and copy its TLS connection string (`?sslmode=require` or `?sslmode=verify-full`).
2. Create a **Web Service** on [Render](https://render.com) pointing to `https://github.com/AkshithaMuttangi/krikbuzz-live` (`branch: main`, `runtime: Node`, `instances: 1`).
3. Configure commands:
   - **Build Command:** `npm ci --include=dev && npm run build` (`--include=dev` is required when `NODE_ENV=production` so Vite/TypeScript build tools install)
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
4. Set environment variables (`NODE_ENV=production`, `DATABASE_URL`, strong random `JWT_SECRET`, `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite`, unique production `DEMO_ADMIN_EMAIL` / `DEMO_ADMIN_PASSWORD`, optional `CORS_ORIGIN`, `SIM_*`). Do **not** set `PORT` or `DB_PATH`.
5. Deploy and verify `/api/health`, `/match/demo` (`wss://`), auth, and restart persistence in an incognito browser.

---

## 16. Security Considerations

- **No hardcoded JWT fallback:** Server refuses to start without `JWT_SECRET`.
- **Server-side RBAC:** Client-supplied roles are ignored on signup; admin endpoints enforce `requireAuth` + `requireAdmin`.
- **Password hashing:** `bcryptjs` (salt rounds 10).
- **Secret isolation:** `DATABASE_URL`, `JWT_SECRET`, and `GEMINI_API_KEY` are read exclusively on the backend; error logs redact `GEMINI_API_KEY`.
- **Fail-closed moderation:** When Gemini is configured and unavailable, unverified chat returns `503` instead of silently persisting potentially abusive messages.
- **CORS & payload limits:** Production defaults to `origin: false` (same-origin only) unless `CORS_ORIGIN` is explicitly configured; JSON payload capped at `1mb`.
- **Ignored private files:** `.env`, `DEMO_CREDENTIALS.md`, `data/`, `dist/`, and `dist-server/` are listed in `.gitignore`.

---

## 17. Known Limitations & Engineering Trade-offs

- **Single-instance in-memory state:** WebSocket rooms, simulator mutexes, AI caches/backoff, and per-user chat rate limits live in Node memory. Scaling horizontally requires Redis (Pub/Sub for WS, shared rate-limit & cache stores).
- **Gemini free-tier quotas:** Continuous automated simulation can exhaust low-quota free keys. Milestone filtering, 8s spacing, caching, and exponential backoff mitigate this; pausing or slowing `SIM_INTERVAL_MS` is recommended during live demos.
- **Render Free spin-down:** Idle Render Free web services sleep after inactivity and cold-start on the next request; Neon PostgreSQL preserves all state across sleep/wake cycles.
- **Ask the Match intent coverage:** Uses deterministic regex matching in `server/matchQueries.ts` to guarantee zero-hallucination SQL grounding, at the cost of narrower natural-language phrasing (e.g. a dedicated `"runs needed to reach target"` matcher is not yet implemented).
- **JWT storage in `localStorage`:** Convenient for this MVP; production hardening could migrate to `HttpOnly`, `Secure`, `SameSite` cookies.

---

## 18. Documentation Map

- [ARCHITECTURE.md](./ARCHITECTURE.md) — Detailed system design, flows, schema, concurrency, and trade-offs.
- [DEVELOPMENT.md](./DEVELOPMENT.md) — Step-by-step developer setup, Neon configuration, and troubleshooting.
- [AI_USAGE.md](./AI_USAGE.md) — Transparency report for both in-app Gemini features and AI development tools.
- [DEMO_WALKTHROUGH.md](./DEMO_WALKTHROUGH.md) — Evaluator-friendly 20-minute walkthrough script and quota-aware demo sequence.
- [DEMO_CHECKLIST.md](./DEMO_CHECKLIST.md) — Pre-submission / pre-demo verification checklist and backup plan.
- [DATABASE_MIGRATION.md](./DATABASE_MIGRATION.md) — SQLite → Neon PostgreSQL migration notes.
- [TECHNICAL_EXPLANATION.md](./TECHNICAL_EXPLANATION.md) — Concise file-by-file technical talking points.

---

## 19. AI Assistance Disclosure

This project uses AI in two distinct ways, documented transparently in [AI_USAGE.md](./AI_USAGE.md):
1. **In-app AI:** Google Gemini (`@google/genai`, `gemini-3.5-flash-lite`) powers milestone cricket commentary, chat moderation, and grounded natural-language phrasing for Ask the Match.
2. **Development assistance:** AI coding assistants (including ChatGPT and Antigravity) supported planning, implementation, debugging, QA automation, and documentation. All code paths, schemas, tests, and builds were validated against the actual repository.

---

## 20. Author & Project Information

- **Author:** Akshitha Muttangi
- **Repository:** https://github.com/AkshithaMuttangi/krikbuzz-live
- **Project Name:** Krikbuzz Live
