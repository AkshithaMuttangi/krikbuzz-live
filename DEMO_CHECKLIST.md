# Krikbuzz Live — Pre-Submission & Pre-Demo Checklist

Statuses below reflect **verified evidence** in this repository and environment. Items that require manual action or a deployed public URL are explicitly marked **`Pending`**.

---

## 1. Functional & Technical Verification Checklist

| Item | Status | Evidence / Notes |
| --- | --- | --- |
| Application starts successfully | **Verified (local)** | Verified via `npm run dev` (`:5173` / `:4000`) and production-mode smoke test (`node dist-server/index.js`). |
| Database connection works | **Verified (live Neon)** | Connected over TLS to Neon PostgreSQL (`pg.Pool`). |
| Migrations complete & idempotent | **Verified (live Neon)** | `npm run db:migrate:dev` executed twice cleanly (`users=2, matches=1, balls=0` on initial seed; zero duplicates). |
| Admin and fan authentication work | **Verified** | `tests/auth.test.ts` (8/8) + live Neon signup/login verified for both roles. |
| Role-based permissions are enforced | **Verified** | Fan `POST /api/matches/demo/simulate` returns `403`; unauthenticated returns `401`; admin returns `200`. |
| Match simulation works | **Verified** | Legal vs illegal delivery math, overs, run rate, strike rotation, innings transitions verified via tests & live Neon. |
| Live updates work across browser tabs | **Verified** | Two browser tabs stayed synchronized (`WS LIVE`, identical `seq #` and deliveries). |
| Predictions and leaderboard work | **Verified** | Bucket validation, duplicate `409`, locking `409`, transactional `10`/`3`/`0` scoring, live Neon auto-scoring verified. |
| Chat and moderation work | **Verified** | Persisted history, WS `"chat"` broadcast, `422` local abuse block, `429` 5/10s per-user rate limit, `503` fail-closed outage handling verified. |
| Gemini integration & fallback behavior work | **Verified** | New key verified with 1 live `Ask the Match` call (`provider: "gemini"`). Prior `429` verified backoff, deterministic commentary/Ask fallbacks, and fail-closed `503` chat moderation. |
| WebSocket reconnection works | **Verified** | `tests/websocket.test.ts` verified `since=5` replay with concurrent live balls (zero gaps/duplicates) + 50 simultaneous clients. |
| Mobile layout works | **Verified (local)** | Checked `390×844` on logged-out `/` (`Sign Up` hidden, zero overflow) and logged-in `/match/demo` (zero overflow, bottom nav docked). |
| No unexpected console errors | **Verified (local)** | Zero unexpected console errors or HTTP 4xx/5xx during browser QA (outside intentional `404`/`422`/`429`/`503` tests). |
| No secrets exposed | **Verified** | `.env` & `DEMO_CREDENTIALS.md` ignored; zero secret hits in tracked files, `dist/`, or Git history (`4` commits scanned prior to push). |
| Production build succeeds | **Verified** | `npm run build` outputs `dist/` and `dist-server/` cleanly. |
| Deployment health endpoint works | **Verified (local)** / **Pending (deployed)** | Local `GET /api/health` returns `200 {"status":"ok"}`. Deployed URL not yet verified. |
| Live app works in Incognito browser | **Pending** | Must be tested once deployed on Render using a fresh Incognito window. |

---

## 2. Submission Requirements Checklist

| # | Requirement | Status | Notes |
| --- | --- | --- | --- |
| 1 | GitHub repository is public | **Pending (manual check)** | Confirm visibility in GitHub Settings → General for `https://github.com/AkshithaMuttangi/krikbuzz-live`. |
| 2 | Repo creation date satisfies challenge eligibility | **Pending (manual check)** | Confirm creation timestamp on GitHub (not verifiable from offline sandbox). |
| 3 | No secrets in repository or Git history | **Verified** | `.env`, `DEMO_CREDENTIALS.md` ignored; zero `DATABASE_URL` / `GEMINI_API_KEY` / `JWT_SECRET` leaks in tracked files or commit diffs. |
| 4 | Live application works in Incognito browser | **Pending** | Test your deployed Render URL in a fresh Incognito window after deploy. |
| 5 | `README.md` has setup, `.env.example`, login notes, feature status & AI disclosure | **Verified** | Rewritten with full tables, Mermaid diagram, API/WS reference, security notes, and links to all docs. |
| 6 | `ARCHITECTURE.md` has diagram, data model & trade-offs | **Verified** | Includes flowchart + ER diagram + WS sequence diagram, schema/indexes, concurrency, and engineering trade-offs. |
| 7 | Exact required API endpoints & tool names match original challenge brief | **Pending (manual check)** | No original challenge brief file exists in the workspace, so exact external-brief compliance cannot be confirmed automatically. Endpoints documented strictly from [server/routes.ts](./server/routes.ts). |

---

## 3. Pre-Demo Environment & Gemini Quota Precautions

- [ ] Ensure `.env` has `DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, and `GEMINI_MODEL=gemini-3.5-flash-lite`.
- [ ] **Never open `.env` or `DEMO_CREDENTIALS.md` while screen-sharing.**
- [ ] Run `npm run db:migrate:dev` once before starting to verify Neon connectivity.
- [ ] Start with **`SIM_ENABLED=false`** (or click **Admin → Pause** immediately) to avoid consuming a ~16-call Gemini quota during narration.
- [ ] Keep **2 separate browser contexts** ready (normal window = Fan, Incognito = Admin).
- [ ] Planned Gemini budget during [DEMO_WALKTHROUGH.md](./DEMO_WALKTHROUGH.md): **4–5 calls total** (1–2 chat, 2 Ask the Match, 1 milestone `+6` commentary; `422` abusive chat, rate-limit cached repeats, unsupported Ask question, and `Wide`/dot/single balls cost **0** calls).

---

## 4. Backup Plan (Real App Functionality Only)

| Scenario | Recovery Action |
| --- | --- |
| **Gemini quota hits `429`** | Show exponential backoff handling live: commentary & Ask the Match continue deterministically (`via fallback`) from PostgreSQL, and chat moderation fails safely (`503`). |
| **Internet / Neon unreachable** | Walk through architecture diagrams in [ARCHITECTURE.md](./ARCHITECTURE.md) and source files (`server/ws.ts`, `server/simulator.ts`, `server/predictions.ts`, `server/ai.ts`). |
| **Simulator looks paused/stopped** | Open Admin window → click **Resume** or trigger deliveries manually via **Step Ball**, **+6**, **Wide**, **Wicket**. |
| **WebSocket disconnects** | Wait 1–2s for `useMatchStream.ts` to auto-reconnect with `?since=<lastSeq>` and replay missed balls ascending without duplicates. |
| **App needs restart** | Restart with `npm run dev` (or `npm start`). All Neon PostgreSQL data and valid JWTs persist across restarts. |
| **Login fails / demo account missing** | Double-check private credentials in local `DEMO_CREDENTIALS.md` or Render env vars; run `npm run db:migrate:dev` to idempotently re-seed missing accounts without deleting data; or register a fresh fan via `/signup`. |
