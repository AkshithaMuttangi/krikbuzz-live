# KRIKBUZZ LIVE — 20-Minute Technical Walkthrough Guide

Use this structure to walk reviewers through the codebase, live demo, engineering trade-offs, and test suite.

## 1. Opening & Architecture Overview (2 min)
- Show `README.md` Mermaid diagram.
- Explain single-repository full-stack setup: React/Vite frontend + Express 5 + native `ws` + **Neon PostgreSQL** (`pg` Pool with SSL) + Gemini (`@google/genai`) with deterministic fallbacks — running on Render Free with no persistent disk.
- Highlight why every ball is persisted *before* broadcast and why AI commentary runs asynchronously.

## 2. Code Walkthrough — Key Files (6 min)
1. **`server/db.ts` & `server/migrate.ts`** (1 min)
   - Show the PostgreSQL schema (`users`, `matches`, `match_state`, `balls`, `predictions`, `chat_messages`, `commentary`) with `BOOLEAN`, `TIMESTAMPTZ`, `UNIQUE`, `CHECK`, foreign keys, and indexes.
   - Highlight `ON CONFLICT DO NOTHING` idempotent seeding and `withTransaction()` (`BEGIN`/`COMMIT`/`ROLLBACK`).
2. **`server/auth.ts`** (1 min)
   - `bcryptjs` password hashing, JWT signing (strict `JWT_SECRET`, no hardcoded fallback), `requireAuth` and `requireAdmin` middleware.
   - Show that `signup` hardcodes `'fan'` and catches PG unique violation `23505`.
3. **`server/simulator.ts` & `server/cricketRules.ts`** (1.5 min)
   - Atomic PostgreSQL transaction using `SELECT ... FOR UPDATE` + per-match promise mutex so `seq` stays strictly monotonic under concurrent ticks/admin triggers.
   - Wides/no-balls do not increment `legal_balls`; byes/leg-byes do.
4. **`server/ws.ts`** (1.5 min)
   - Walk through the 6-step zero-gap, duplicate-free reconnect algorithm: synchronous `replaying = true` buffer registration *before* the async PG replay query -> replay `seq > since` -> flush buffer with `seq > lastSentSeq` -> live mode.
   - 25s ping/pong heartbeat for reaping dead sockets.
5. **`server/predictions.ts`** (0.5 min)
   - Lock check on first delivery of target over (`409`).
   - Transactional `scoreCompletedOver` with `FOR UPDATE` and `WHERE id = $3 AND scored = FALSE` double-score guard.
6. **`server/ai.ts` & `server/matchQueries.ts`** (0.5 min)
   - Non-blocking commentary using *only* single-delivery facts.
   - Deterministic PostgreSQL fact extraction (`COUNT(*) FILTER (WHERE ...)`) before Gemini verbalization; clear refusal for unsupported questions.

## 3. Live Demo (7 min)
1. Open `http://localhost:4000` (or `5173` in dev) -> Home shows always-live `demo` match.
2. Enter **Live Match Centre** -> show real-time scoreboard, batters, bowler, last 6, current over, ball feed, and async AI commentary arriving cleanly.
3. Open **Predictions** -> sign in as fan, predict next over (`0-5`, `6-10`, or `11+`), show pending lock state, then show points awarding automatically when the over finishes.
4. Open **Fan Chat** -> send a normal cheer (`201` + live WS broadcast), send an abusive message (`422` blocked, never stored), send 6 rapid messages (`429` rate limit).
5. Open **Ask the Match** -> ask *"What is the current score?"* and *"Who is the top scorer?"* (DB-grounded facts), then ask an unsupported question (clear refusal).
6. Log in as **Admin** (`admin@krikbuzz.live` / `AdminPass!2026`) -> show the Admin Simulator Control bar (`Step Ball`, `+6`, `Wicket`, `Wide`, `Pause/Resume`) and note fans get `403` on the backend.
7. Briefly demonstrate WS reconnect recovery (toggle offline/reconnect or hit `/api/matches/demo/balls?since=5`).

## 4. Automated Test Suite (3 min)
Run `npm test` and explain what each test verifies:
- `auth.test.ts` — exact health contract, signup/login, RBAC (`401`/`403`/`200`).
- `live-feed.test.ts` — illegal deliveries, over roll-over, run rate, `since` history.
- `websocket.test.ts` — monotonic `seq`, `since=5` replay with concurrent live balls, **50 simultaneous clients** receiving every ball in order.
- `predictions.test.ts` — locking, duplicates, 10/3/0 scoring with extras, double-score prevention.
- `chat.test.ts` — persistence, WS broadcast, `422` moderation, `429` per-user rate limit.
- `ai.test.ts` — non-blocking commentary order, DB-grounded answers, unsupported refusal.

## 5. Scaling & Production Decisions (2 min)
- Single-node SQLite -> PostgreSQL for multi-instance writes.
- In-memory WS rooms -> Redis Pub/Sub adapter behind sticky/stateless LB.
- In-memory chat rate limiter -> Redis sliding-window counter.
- Gemini key kept strictly server-side; timeouts + deterministic fallbacks prevent cascading outages.
