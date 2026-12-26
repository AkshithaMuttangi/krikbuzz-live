# KRIKBUZZ LIVE — Pre-Demo Checklist, Gemini Quota Plan & Backup Guide

## 1. Pre-Demo Checklist (5 Minutes Before Presenting)

- [ ] `.env` is present locally (never open/share `.env` on screen during screen-share!).
- [ ] Verify required env vars are set in `.env`: `DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite`.
- [ ] Run **once** before the presentation to confirm Neon DB connectivity:
  ```bash
  npm run db:migrate:dev
  ```
- [ ] Decide simulator mode before starting:
  - **Low-Gemini-Usage Mode (Recommended for ~16-call quota):** Set `SIM_INTERVAL_MS=6000` (or `SIM_ENABLED=false` and drive deliveries manually with Admin `Step Ball` / `+6` / `Wide` / `Wicket`!).
  - Setting `SIM_ENABLED=false` during the talk means **0 accidental background Gemini calls**, while the entire live match, scoreboard, WS updates, predictions, leaderboard, and existing stored balls all work via Admin controls!
- [ ] Start the app: `npm run dev` (or `npm run build && npm start` for single-port production mode on `http://localhost:4000`).
- [ ] Open two browser windows/tabs side-by-side:
  - **Tab 1 (Fan):** `http://localhost:5173/match/demo` (logged in as fan account)
  - **Tab 2 (Admin):** `http://localhost:5173/match/demo` (logged in as admin account in an **Incognito/separate browser profile** so both sessions stay logged in simultaneously without overwriting `localStorage`!)
- [ ] Verify `GET http://localhost:4000/api/health` returns `{"status":"ok"}`.
- [ ] Close terminals showing `.env` or sensitive logs before sharing your screen.

---

## 2. Exact Gemini API Call Audit (Verified from `server/ai.ts`)

| Feature | Makes Gemini Call? | How Often / Guardrails | Call Cost |
| --- | --- | --- | --- |
| **Ball-by-ball commentary** | **Only** on `wicket`, `4`, `6`, `no_ball` | Skips dots, 1s, 2s, 3s, wides, byes, leg-byes. **8s minimum cooldown** (`COMMENTARY_MIN_SPACING_MS`) + `UNIQUE(ball_id)` DB dedupe. | `0–1` per marquee event (≤ 7 RPM max if running) |
| **Ask the Match** | **Only** for supported questions with uncached `(question, facts)` | Unsupported questions return `supported: false` with **0** Gemini calls. Cached **60s** keyed by question + exact DB facts JSON. | `1` per unique supported question |
| **Chat moderation** | **Only** for non-abusive, uncached messages | Abusive messages matching local regex block **immediately** (`422`, **0** calls). Repeated text hits **10-min cache** (**0** calls). | `1` per unique clean message |
| **Rate-limited chat (6th in 10s)** | **No** | Blocked at `429` before moderation runs. | `0` |
| **Auth / Scoreboard / WS / Predictions / Leaderboard** | **No** | Pure Express + PostgreSQL + WebSocket. | `0` |

### Does commentary automatically generate repeated requests?
**No.** Each `ball_id` is guarded by:
1. `inFlightCommentary` set (prevents concurrent calls for the same ball).
2. `SELECT ... FROM commentary WHERE ball_id = $1` check before calling Gemini.
3. `UNIQUE(ball_id)` constraint + `ON CONFLICT (ball_id) DO NOTHING`.
4. Only milestone deliveries (`wicket`, `4`, `6`, `no_ball`) with ≥8s spacing call Gemini at all.

*Note on background simulator:* If `SIM_ENABLED=true` runs unattended during a 20-minute talk at `2.5s/ball` (~480 balls), ~120 balls are milestones; the 8s cooldown still caps it at ~100+ calls over 20 min, which **would** exhaust a ~16-call key! **Therefore, pause the simulator (via Admin `Pause` button) or run with `SIM_ENABLED=false` during non-demo talking sections!**

---

## 3. Recommended Low-API-Usage Demo Budget (~16-Call Limit)

| Step | Action | Gemini Calls |
| --- | --- | --- |
| Before presentation | Keep simulator **paused** (`Admin -> Pause`) or `SIM_ENABLED=false` | `0` |
| Live Admin Demo | Trigger `Wide` (0 calls), `Dot`/`1` (0 calls), then **1** `SIX` or `WICKET` (wait >8s after previous call) | **`1`** |
| Fan Chat — normal cheer | Send `"What a brilliant six!"` | **`1`** |
| Fan Chat — abusive block | Send `"You are a fucking idiot go to hell"` (blocked locally by regex!) | **`0`** |
| Fan Chat — subtle block (optional) | Send `"You are disgusting and nobody likes you, shut up loser"` | **`1`** |
| Fan Chat — rate limit | Send 6 copies of `"What a brilliant six!"` quickly (hits **cache** for 1–5, `429` for 6!) | **`0`** |
| Ask the Match — #1 | `"What is the current score?"` | **`1`** |
| Ask the Match — #2 | `"Who is the top scorer?"` | **`1`** |
| Ask the Match — unsupported | `"Who will win the 2031 World Cup on Mars?"` (refused locally!) | **`0`** |
| **Total planned** | | **`5 calls` (out of ~16!)** |

Leaves **~11 spare calls** for Q&A questions from judges/audience!

---

## 4. What Actually Happens When Gemini Quota Is Exhausted (Verified in Code)

In [ai.ts](file:///c:/Users/akshi/krikbuzz-live/server/ai.ts):
1. **Exponential Backoff:** First `429` / `RESOURCE_EXHAUSTED` starts a backoff window (min `10s`, doubling up to `5 min`, honoring Google's `retryDelay` hint). All subsequent calls skip Gemini during backoff with zero retry storms.
2. **Commentary:** **Verified deterministic fallback exists** — every ball still gets clean, accurate single-line commentary stored in PostgreSQL and broadcast over WebSocket (`provider: "fallback"`).
3. **Ask the Match:** **Verified deterministic fallback exists** — returns the exact verified PostgreSQL fact sentence (`provider: "fallback"`, `supported: true`) with zero hallucination.
4. **Chat Moderation:** **Intentionally fails closed** when `GEMINI_API_KEY` is set and Gemini is in backoff — returns **HTTP `503`** (`Moderation unavailable: Chat moderation is temporarily unavailable due to AI rate limiting. Please try again shortly.`, `retryable: true`) and refuses to persist/broadcast unverified messages. Local regex-blocked abuse still returns **`422`**.

---

## 5. Backup Plan (Using Real App Functionality Only)

| Failure Scenario | Immediate Action |
| --- | --- |
| **Gemini quota hits `429`** | Point out the live `429` backoff protection! Show `Ask the Match` still answering accurately from PostgreSQL (`via fallback`), commentary still flowing on every ball, and chat moderation failing safely (`503`) rather than letting abusive messages slip through. Explain the architecture win. |
| **Internet drops completely** | Switch to pre-loaded tab showing already-rendered scoreboard/ball feed, or walk through the architecture diagram in `README.md` and key code files (`server/ws.ts`, `server/simulator.ts`, `server/predictions.ts`, `server/ai.ts`). |
| **Live simulator stops / looks frozen** | Log into Admin tab → click **Resume** (if paused) or click **Step Ball** / **+6** / **Wicket** to drive live balls manually. Check `task` logs for errors. |
| **WebSocket disconnects (`RECONNECTING`)** | Wait 1–2s — `useMatchStream.ts` automatically reconnects with `?since=<lastSeq>` and replays missed balls ascending with zero duplicates. Explain this *live* as a feature demonstration! |
| **App needs restarting** | Stop server (`Ctrl+C`), restart with `npm run dev` (or `npm start`). All users, scores, balls, predictions, leaderboard points, and chat history persist in **Neon PostgreSQL**. Refresh browser tab; JWT stays valid across restarts. |
| **Login fails** | Double-check you are using the exact email/password from `DEMO_CREDENTIALS.md` (and no trailing space). If testing fan journey, click `/signup` to register a fresh fan account in 5 seconds. |
| **Demo account missing in DB** | Run `npm run db:migrate:dev` (idempotently re-seeds missing `DEMO_ADMIN_EMAIL`, `DEMO_FAN_EMAIL`, and `demo` match without overwriting existing data or deleting balls). |
