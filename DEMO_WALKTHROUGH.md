# Krikbuzz Live — Evaluator Demo Walkthrough (20 Minutes)

A practical, step-by-step live demonstration guide using the **actual routes, labels, and behaviors** in this repository. It is also optimized to stay well inside a **~16-request Gemini API budget** (~5 planned calls total).

## Window Setup (Before Starting)
- **Left window (normal browser) — Fan:** Open `http://localhost:5173/` (or your deployed URL once live).
- **Right window (Incognito/private browser) — Admin:** Log in at `/login` with the admin account (credentials kept privately in local gitignored `DEMO_CREDENTIALS.md` / Render env vars), navigate to `/match/demo`, and click **Pause** inside the orange **Admin Simulator Controls** bar so background ticks don't consume Gemini quota during narration.
  - *Why two separate browser profiles?* JWTs are stored in `localStorage` (`krikbuzz_token`), so two tabs in the same profile share one session.

---

## Suggested Timing & Flow

| Time | Section | Route(s) | Est. Gemini Calls |
| --- | --- | --- | --- |
| `00:00–02:00` | 1. Introduction & Match Listing | `/` | `0` |
| `02:00–04:00` | 2. Architecture Overview | `README.md` / `ARCHITECTURE.md` | `0` |
| `04:00–06:00` | 3. Fan Signup / Login & Role Enforcement | `/signup`, `/login`, `/match/demo` | `0` |
| `06:00–08:30` | 4. Live Match Centre, Scoreboard & WebSocket Sync | `/match/demo` (2 tabs) | `0` |
| `08:30–11:00` | 5. Predictions, Locking & Leaderboard | `/predictions`, `/leaderboard`, `/profile` | `0` |
| `11:00–13:30` | 6. Fan Chat, Moderation & Rate Limiting | `/chat` | `1–2` |
| `13:30–16:00` | 7. Ask the Match (Grounded AI & Refusal) | `/ask` | `2` |
| `16:00–18:00` | 8. Admin Controls & Cricket Legality Rules | `/match/demo` (Fan + Admin side-by-side) | `1` |
| `18:00–19:30` | 9. Error Handling, Fallbacks & Persistence | `/match/does-not-exist`, `/profile` | `0` |
| `19:30–20:00` | 10. Wrap-Up & Q&A | `/match/demo` | `0` |
| **Total** | | | **`4–5 calls`** |

---

## 1. Introduction (`00:00–02:00`) — Route: `/`
- Show the **KRIKBUZZ LIVE** header, hero section, **Live Matches** card (`ID: demo`, live score, overs, run rate, cycle/innings, `Enter Match Centre`), and 4 feature shortcut cards (`Over Predictions`, `Live Leaderboard`, `Moderated Chat`, `Ask the Match`).
- Highlight the three core engineering goals: zero-gap WebSocket replay, deterministic cricket/prediction accounting in PostgreSQL, and quota-safe, hallucination-free Gemini integration.

## 2. Architecture Overview (`02:00–04:00`) — Docs: `README.md` / `ARCHITECTURE.md`
- Show the Mermaid diagram in [README.md](./README.md#4-system-architecture).
- Emphasize: single Node service serving React `dist/` + `/api` + `/ws`, **Neon PostgreSQL** (`pg.Pool` with TLS), `FOR UPDATE` transactions, balls persisted & broadcast **before** async Gemini commentary runs.

## 3. Fan Signup / Login & RBAC (`04:00–06:00`) — Routes: `/signup`, `/login`
- **Fan window:** Click **Sign Up** → register a new fan (always assigned `role: "fan"` server-side regardless of request payload) → automatically redirects to `/match/demo`.
  - Confirm header displays the fan's name with **no** `ADMIN` badge and **no** **Admin Simulator Controls** bar.
- **Admin window:** Point to the **`ADMIN`** badge and orange **Admin Simulator Controls** bar.
- Explain: `POST /api/matches/demo/simulate` enforces `requireAuth` + `requireAdmin` on the server (`401` unauthenticated, `403` fan).

## 4. Live Match Centre & WebSocket Sync (`06:00–08:30`) — Route: `/match/demo`
- Show the **Scoreboard**: batting/bowling teams, score, overs, run rate, innings/cycle, target banner (in Innings 2), **Last 6 Deliveries**, **Current Over**, batters table (`*` striker, `R`, `B`, `4s/6s`, `SR`), bowler table (`O`, `R`, `W`, `ECON`), **`WS LIVE`** badge, and `seq #`.
- Show the **Ball-by-Ball Commentary** feed loaded directly from Neon PostgreSQL (zero Gemini calls to browse stored commentary).
- Open a second Fan tab on `/match/demo` to show synchronized `WS LIVE` updates and matching `seq #`.
- Briefly explain zero-gap reconnect recovery in [server/ws.ts](./server/ws.ts) (`?since=<lastSeq>` buffers live balls synchronously before the async PostgreSQL replay query, then flushes deduplicated events).

## 5. Predictions, Locking & Leaderboard (`08:30–11:00`) — Routes: `/predictions`, `/leaderboard`, `/profile`
- **Fan window:** Open **Predictions** (`/predictions`).
  - Select bucket **`6-10`** (`Steady over`) and click **`Predict 6-10 runs for Over X`**.
  - Show confirmation banner (`Locked in "6-10" for Over X!`), locked status card, and `Pending` row under **Your Predictions**.
  - *(Note: On the final over of an innings, the UI displays `Innings Ending` until the next innings starts.)*
- *(Optional live settlement with 0 Gemini calls):* Use **Admin → `Step Ball`** (or leave routine dots/1s) to finish the target over, then show **`Leaderboard`** (`/leaderboard`) updating live with exact (`10 pts`) / adjacent (`3 pts`) / miss (`0 pts`) scoring and **Profile** (`/profile`) displaying `Total Points`, `Predictions Made`, `Exact Hits (10 pts)`, and `Prediction History (demo)`.

## 6. Fan Chat, Moderation & Rate Limiting (`11:00–13:30`) — Route: `/chat`
- **Normal message (1 Gemini call):** Send `What a brilliant six!`
  - Confirm it renders with sender name and timestamp and broadcasts live to the Admin window via WebSocket `"chat"` event.
- **Abusive message (0 Gemini calls — local regex block):** Send `You are a fucking idiot go to hell`
  - Confirm alert: `Blocked by AI moderation: ...` (`HTTP 422`), never persisted or broadcast.
- **Optional subtle harassment (1 Gemini call — skip to save quota):** Send `You are disgusting and nobody likes you, shut up loser` → blocked by Gemini (`HTTP 422`).
- **Rate limiting (0 extra Gemini calls — hits 10-min moderation cache):** Rapidly send **`What a brilliant six!`** 6 times inside 10 seconds → first 5 succeed (`201`), 6th displays `Rate limited: Rate limit exceeded: max 5 messages per 10 seconds` (`HTTP 429`).

## 7. Ask the Match (`13:30–16:00`) — Route: `/ask`
- **Question 1 (1 Gemini call):** `What is the current score?` → shows `Verified Fact` badge + exact scoreboard numbers (includes `Target: <N>.` in Innings 2).
- **Question 2 (1 Gemini call):** `Who is the top scorer?` → exact batter, runs, balls, fours, sixes from PostgreSQL.
- **Unsupported question (0 Gemini calls):** `Who will win the 2031 World Cup on Mars?` → shows `Refused (No Data)` badge and refuses clearly without hallucinating.
- Mention other implemented SQL intents (`current run rate`, `wickets fallen`, `currently batting`, `most wickets`, `<batter> runs`, `previous over`, `last delivery`). *(Note: `"How many runs are needed to reach a target?"` is not currently a dedicated regex intent and returns `supported: false`.)*

## 8. Admin Controls & Cricket Rules (`16:00–18:00`) — Route: `/match/demo` (Side-by-Side)
- Point out **`PAUSED`** / **`Sim Paused`** badge synchronized across both windows.
- Click **`Wide`** *(0 Gemini calls)* → score increases by **+1**, **overs decimal stays unchanged**, amber `1wd` badge appears on both screens. Explain why wides and no-balls do not count as legal deliveries.
- Click **`+6`** *(1 Gemini call — milestone event)* → score jumps **+6** immediately over WebSocket, green `6` badge appears, async commentary attaches.
- Click **`Wicket`** *(0 calls if within 8s of `+6` due to spacing cooldown)* → wicket increments **+1**, orange **`W`** badge appears, next batter arrives.
- Click **`Resume`** briefly if you want to show auto-ticking, then **`Pause`** again to conserve Gemini quota.

## 9. Error States, Fallbacks & Persistence (`18:00–19:30`)
- Visit `/match/does-not-exist` → clean **`Match not found`** alert with **`Retry`** button (no crash).
- Explain fallback & fail-safe behavior from [DEMO_CHECKLIST.md](./DEMO_CHECKLIST.md):
  - On Gemini `429` / outage: exponential backoff activates, commentary & Ask the Match fall back deterministically (`via fallback`), and chat moderation fails closed (`503`, `Moderation unavailable: ...`).
- Briefly resize to mobile width (`390×844`) to show zero horizontal overflow and the docked 6-tab bottom navigation bar.
- Highlight Neon PostgreSQL persistence: all users, balls, commentary, predictions, and chat survive restarts and Render Free sleep/wake cycles.

## 10. Wrap-Up & Q&A (`19:30–20:00`)
- Keep `/match/demo` visible for questions.
- See [TECHNICAL_EXPLANATION.md](./TECHNICAL_EXPLANATION.md) for concise answers to architecture, security, and scaling questions.
