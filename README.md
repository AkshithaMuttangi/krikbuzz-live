# Krikbuzz Live

Real-time cricket match centre with an always-running demo match (`demo`), sequence-based WebSocket streaming and reconnect replay, JWT auth with `fan`/`admin` RBAC, over-run predictions, live leaderboard, rate-limited fan chat with AI moderation, milestone-gated Gemini commentary, and a PostgreSQL-grounded **Ask the Match** assistant.

- **Repository:** https://github.com/AkshithaMuttangi/krikbuzz-live
- **Live URL:** *Pending deployment verification*

---

## Features

| Feature | Status | Notes |
| --- | --- | --- |
| Demo match simulator (`demo`) | Done | Continuous 6-over innings cycles, legal/illegal delivery rules |
| Live scoreboard & ball feed | Done | Score, overs, RR, target, batters, bowler, last 6, current over |
| WebSocket & replay recovery | Done | `/ws?matchId=demo&since=<seq>`, zero-gap/duplicate replay, 25s heartbeat |
| Auth & RBAC | Done | `bcryptjs`, required `JWT_SECRET`, server-enforced `fan`/`admin` roles |
| Predictions & leaderboard | Done | `0-5`, `6-10`, `11+`, locks on over start (`409`), `10`/`3`/`0` transactional scoring |
| Fan chat & moderation | Done | 5 msgs/10s/user (`429`), regex (`422`), Gemini + cache, fail-closed `503` |
| Gemini commentary & Ask AI | Done | Milestone-only commentary + 8s cooldown; SQL-grounded Ask (9 intents) + fallback |
| Admin simulator controls | Done | `step`, `pause`, `resume`, `set_interval` (`403` for fans) |
| Multi-match UI / Redis scaling | Not yet | Single `demo` match, in-memory rooms/caches/rate limits (1 instance) |

---

## Tech Stack

- **Frontend:** React 19, Vite 6, TypeScript, Tailwind CSS v4, React Router 7, Lucide React
- **Backend:** Node.js, Express 5, TypeScript, native `ws`
- **Database:** PostgreSQL (`pg.Pool` + TLS for Neon); `@electric-sql/pglite` for local tests
- **Auth & AI:** `jsonwebtoken`, `bcryptjs`, Google Gemini (`@google/genai`, `gemini-3.5-flash-lite`)
- **Testing:** Vitest, Supertest, `ws` client

---

## Architecture

```mermaid
flowchart TB
  Browser["Browser (React 19 + Vite + Tailwind)"]

  subgraph Server["Single Node.js Service (Express 5 + ws)"]
    Static["Static SPA (dist/)"]
    API["REST API (/api/*)"]
    Auth["JWT + bcryptjs + RBAC"]
    Sim["Simulator (FOR UPDATE + mutex)"]
    Pred["Predictions & Leaderboard"]
    Chat["Fan Chat (5/10s + Moderation)"]
    WS["WebSocket Hub (/ws?matchId&since)"]
    AI["Gemini Service (@google/genai + Cache + Backoff)"]
  end

  PG["Neon PostgreSQL (pg.Pool + TLS)"]
  Gemini["Google Gemini API"]

  Browser -->|GET /| Static
  Browser -->|HTTP + Bearer JWT| API
  Browser <-->|WSS JSON| WS
  API --> Auth
  API --> Pred
  API --> Chat
  API --> Sim
  Sim -->|1. Persist tx| PG
  Sim -->|2. Score over| Pred
  Sim -->|3. Broadcast ball| WS
  Sim -.->|4. Async milestone| AI
  Pred --> PG
  Pred -->|leaderboard| WS
  Chat --> AI
  Chat --> PG
  Chat -->|chat| WS
  WS -->|Replay seq > since| PG
  AI -.->|HTTPS| Gemini
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for detailed component flows, ER schema, concurrency guarantees, and trade-offs, and [AI_USAGE.md](./AI_USAGE.md) for the Gemini architecture and chronological AI usage log.

---

## Quick Start & Installing Dependencies

```bash
# 1. Clone the repository
git clone https://github.com/AkshithaMuttangi/krikbuzz-live.git
cd krikbuzz-live

# 2. Install dependencies (frontend + backend in one package.json)
npm install

# 3. Configure environment variables
cp .env.example .env      # fill DATABASE_URL, JWT_SECRET, optional GEMINI_API_KEY

# 4. Initialize PostgreSQL schema & idempotent seed data
npm run db:migrate:dev

# 5. Start development servers (frontend :5173, backend :4000)
npm run dev
```

Clean install, production build & start:

```bash
npm ci --include=dev && npm run build
npm start
```

### Key Environment Variables (`.env.example`)

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | — | Neon / PostgreSQL connection string |
| `JWT_SECRET` | Yes | — | JWT signing secret (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`) |
| `GEMINI_API_KEY` | No | *(empty)* | Backend-only Gemini key (deterministic fallbacks if unset) |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Gemini model ID |
| `DEMO_ADMIN_EMAIL` / `DEMO_ADMIN_PASSWORD` | Prod | dev defaults | Rotate to unique values before production deploy |
| `SIM_ENABLED` / `SIM_INTERVAL_MS` | No | `true` / `2500` | Simulator auto-start & interval (ms) |
| `CORS_ORIGIN` | No | dev: `:5173`, prod: empty | Comma-separated origins (empty in prod = same-origin) |

*Evaluator/demo credentials are not committed; share privately (local notes live in gitignored `DEMO_CREDENTIALS.md`).*

---

## API & WebSocket

| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | `{ "status": "ok" }` |
| `POST` | `/api/auth/signup` / `/login` | Public | Register fan / login, returns `{ token, user }` |
| `GET` | `/api/auth/me` | JWT | Current user from PostgreSQL |
| `GET` | `/api/matches` / `/:id` | Public | Match list (+ `meta.aiStats`) / scoreboard detail |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Balls with `seq > since` ascending |
| `POST` / `GET` | `/api/matches/:id/predictions` | JWT | Submit (`409` duplicate/locked) / list user predictions |
| `GET` | `/api/matches/:id/leaderboard` | Public | Ranked leaderboard |
| `GET` / `POST` | `/api/matches/:id/chat` | Public / JWT | History / post (`429` rate limit, `422` blocked, `503` AI outage) |
| `POST` | `/api/matches/:id/ask` | Public | SQL-grounded Q&A (`supported: false` if unmapped) |
| `POST` | `/api/matches/:id/simulate` | Admin | `step`, `pause`, `resume`, `set_interval` |

**WebSocket (`/ws?matchId=demo&since=<seq>`):** Emits `ball`, `commentary`, `chat`, `leaderboard`, and `sim_status`. On connect, registers in buffer mode *before* querying PostgreSQL for `seq > since`, replays ascending, flushes deduplicated live events, then switches to live streaming.

---

## AI & Security Highlights

- **Commentary:** Fires async *after* ball broadcast, only for wickets, `4`, `6`, and `no_ball` (8s cooldown + `UNIQUE(ball_id)`). Deterministic template fallback for all other balls.
- **Ask the Match:** Runs deterministic PostgreSQL queries first across 9 intents; Gemini only verbalizes verified JSON facts (60s cache). Unmapped questions refuse locally with 0 AI calls.
- **Moderation:** Regex filter (`422`) → 10-min cache → Gemini JSON classifier → fail-closed `503` if Gemini is unavailable/in backoff (`10s → 5m` exponential backoff).
- **Security:** No hardcoded `JWT_SECRET`, `bcryptjs` (cost 10), server-side RBAC, redacted API logs, strict prod CORS, `1mb` JSON limit, secrets excluded via `.gitignore`.

---

## Testing

```bash
npm run typecheck
npx vitest run --maxWorkers=2
npm run build
```

Verified: **0 typecheck errors**, **8/8 suites (30/30 tests)** on embedded PostgreSQL (`@electric-sql/pglite`, incl. 50-client WS fan-out, AI backoff/caching, and restart persistence), and clean production build (`dist/` + `dist-server/`). Pass `TEST_DATABASE_URL` to test against a dedicated live Postgres branch.

---

## Deploy (Render Free + Neon Free)

- **Build Command:** `npm ci --include=dev && npm run build`
- **Start Command:** `npm start`
- **Health Check:** `/api/health` · **Instances:** `1` (no persistent disk needed)
- **Env:** `NODE_ENV=production`, `DATABASE_URL`, strong `JWT_SECRET`, `GEMINI_API_KEY`, unique `DEMO_ADMIN_EMAIL`/`DEMO_ADMIN_PASSWORD`, optional `CORS_ORIGIN`.

---

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) — Diagrams, data model, concurrency & trade-offs
- [DEVELOPMENT.md](./DEVELOPMENT.md) — Setup, Neon/env config & troubleshooting
- [AI_USAGE.md](./AI_USAGE.md) — Full chronological AI usage log & data handling
- [DEMO_WALKTHROUGH.md](./DEMO_WALKTHROUGH.md) — 20-minute quota-aware demo script
- [DEMO_CHECKLIST.md](./DEMO_CHECKLIST.md) — Pre-demo & submission checklist
- [DATABASE_MIGRATION.md](./DATABASE_MIGRATION.md) — SQLite → Neon PostgreSQL migration notes
- [TECHNICAL_EXPLANATION.md](./TECHNICAL_EXPLANATION.md) — File-by-file technical talking points

---

## AI Disclosure & Author

Google Gemini (`gemini-3.5-flash-lite`) powers runtime commentary, moderation, and Ask the Match phrasing; ChatGPT and Antigravity assisted development, testing, and documentation (see [AI_USAGE.md](./AI_USAGE.md)).

**Author:** Akshitha Muttangi · [github.com/AkshithaMuttangi/krikbuzz-live](https://github.com/AkshithaMuttangi/krikbuzz-live)
