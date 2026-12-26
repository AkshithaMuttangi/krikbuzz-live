# KRIKBUZZ LIVE — 20-Minute Technical Walkthrough Guide

Use this structure to walk reviewers through the codebase, live demo, engineering trade-offs, and test suite.

## 1. Opening & Architecture Overview (2 min)
- Show `README.md` Mermaid diagram.
- Explain single-repository full-stack setup: React/Vite frontend + Express 5 + native `ws` + SQLite (`better-sqlite3` in WAL mode) + optional Gemini (`@google/genai`) with deterministic fallbacks.
- Highlight why every ball is persisted *before* broadcast and why AI commentary runs asynchronously.

## 2. Code Walkthrough — Key Files (6 min)
1. **`server/db.ts`** (1 min)
   - Show the 6 required tables (`users`, `matches`, `balls`, `predictions`, `chat_messages`, `commentary`) + `match_state`.
   - Call out `UNIQUE(match_id, seq)`, `UNIQUE(user_id, match_id, innings, over_number)`, `UNIQUE(ball_id)`, foreign keys, and indexes.
2. **`server/auth.ts`** (1 min)
   - `bcryptjs` password hashing, JWT signing, `requireAuth` and `requireAdmin` middleware.
   - Show that `signup` hardcodes `'fan'` and never trusts client-supplied roles.
3. **`server/simulator.ts` & `server/cricketRules.ts`** (1.5 min)
   - Atomic SQLite transaction updating `balls`, `matches`, and `match_state`.
   - Wides/no-balls do not increment `legal_balls`; byes/leg-byes do.
   - Monotonic `seq` and monotonic `innings` across repeatable cycles so prediction history never collides.
4. **`server/ws.ts`** (1.5 min)
   - Walk through the 6-step zero-gap, duplicate-free reconnect algorithm (`replaying = true` buffer -> SQLite `seq > since` -> replay -> flush buffer with `seq > lastSentSeq` -> live mode).
   - 25s ping/pong heartbeat for reaping dead sockets.
5. **`server/predictions.ts`** (0.5 min)
   - Lock check on first delivery of target over (`409`).
   - Transactional `scoreCompletedOver` with `WHERE id = ? AND scored = 0` double-score guard.
6. **`server/ai.ts` & `server/matchQueries.ts`** (0.5 min)
   - Non-blocking commentary using *only* single-delivery facts.
   - Deterministic SQLite fact extraction before Gemini verbalization; clear refusal for unsupported questions.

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
