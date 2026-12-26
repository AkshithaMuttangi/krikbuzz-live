# AI Usage & Transparency Report

This document distinguishes clearly between:
- **Part A:** AI features running **inside** the Krikbuzz Live application.
- **Part B:** AI tools used **during development** of the repository.

No prompts, dates, API usage counts, or test outcomes are fabricated. Items verified directly in code/tests are distinguished from items requiring separate manual confirmation.

---

## Part A: AI Features Inside Krikbuzz Live

All live AI calls go through **`server/ai.ts`** using the official **`@google/genai`** SDK on the backend only. The API key (`GEMINI_API_KEY`) is never sent to or bundled in the frontend.

- **Default model:** `gemini-3.5-flash-lite` (configurable via `GEMINI_MODEL`). *(Earlier configuration defaulted to `gemini-2.5-flash`, which returned `404` for new users from Google's API and was updated to `gemini-3.5-flash-lite`.)*
- **Timeout:** `AI_TIMEOUT_MS` (default `5000ms`).

### 1. AI-Generated Cricket Commentary
- **Trigger:** Called asynchronously *after* each ball is committed to PostgreSQL and broadcast over WebSocket, so AI latency never blocks live delivery.
- **Grounding & prompt construction:** Passes **only** single-delivery facts (`over`, `ball`, `runs`, `extras`, `extraType`, `totalRuns`, `isWicket`, `isLegal`, `dismissalType`). System instruction forbids inventing player names, match totals, or external statistics. Output is capped at one short sentence.
- **Quota protection:** Only milestone deliveries (**wickets, fours, sixes, no-balls**) call Gemini, gated by an **8-second minimum spacing cooldown** (`COMMENTARY_MIN_SPACING_MS`). Dots, singles, doubles, threes, wides, byes, and leg-byes use instant deterministic templates.
- **Deduplication:** `inFlightCommentary` set prevents duplicate concurrent calls; `commentary.ball_id` has a `UNIQUE` constraint (`ON CONFLICT (ball_id) DO NOTHING`).
- **Fallback when unavailable:** Every ball always receives a deterministic commentary line describing its exact delivery facts (`provider: "fallback"`).

### 2. Ask the Match
- **Endpoint:** `POST /api/matches/:id/ask`
- **Grounding approach:** `server/matchQueries.ts` runs **deterministic PostgreSQL queries first** across 9 supported intents:
  1. Last delivery / previous ball
  2. Previous completed over (runs + wickets including extras)
  3. Top scorer in current innings
  4. Most wickets in current innings
  5. Who is currently batting / at the crease
  6. Specific batter's runs in the match
  7. Total wickets fallen
  8. Current run rate
  9. Current score (includes `Target: <N>.` during Innings 2)
- **Hallucination prevention:** System instruction states *"Answer using only the supplied verified match facts. Never invent players, scores, wickets, overs or results. If the requested information is missing, explicitly say you do not have enough match data."* Unsupported questions (or empty match) immediately return `supported: false` with **0 Gemini calls**.
- **Caching & deduplication:** 60-second bounded TTL cache (max `100` entries) keyed by normalized question + serialized verified facts JSON, plus `inFlightAsk` promise deduplication.
- **Fallback when unavailable:** Returns the exact verified PostgreSQL fact sentence (`provider: "fallback"`).

### 3. Chat Moderation
- **Endpoint:** `POST /api/matches/:id/chat`
- **Layered safety pipeline:**
  1. **Local deterministic regex filter:** Blocks obvious profanity, slurs, threats, self-harm phrases, and harassment immediately with **`HTTP 422`** (`0` Gemini calls).
  2. **Bounded TTL cache:** Normalized text cached for **10 minutes** (max `200` entries) so repeated messages use `0` extra Gemini calls.
  3. **In-flight deduplication:** `inFlightModeration` map shares pending calls for identical text.
  4. **Gemini classifier:** Requests strict JSON (`{"allowed": true}` or `{"allowed": false, "reason": "..."}`) allowing enthusiastic cricket banter while blocking abuse, hate speech, harassment, slurs, and threats.
- **Fail-closed safety when Gemini is unavailable:**
  - When `GEMINI_API_KEY` **is configured** and Gemini is in backoff, times out, errors, or returns malformed JSON, moderation **fails closed** (`allowed: false, unavailable: true`) → **`HTTP 503`** (`retryable: true`). Unverified messages are never persisted or broadcast.
  - When `GEMINI_API_KEY` **is not configured** (local offline development/tests), moderation falls back to the deterministic regex filter (documented limitation: cannot catch subtle semantic harassment without Gemini).

### 4. Rate Limiting, Quota Handling & Backoff
- **Exponential backoff (`server/ai.ts`):** On `429` / `RESOURCE_EXHAUSTED` / `5xx` / timeout / network failures, the service backs off starting at `10s`, doubling up to `5 min`, and honors any `retryDelay` value parsed from the error message.
- **Log hygiene:** Logs **once per backoff window** and redacts `GEMINI_API_KEY` from error messages before printing.
- **Self-recovery:** The first successful Gemini call after backoff expires resets `consecutiveFailures = 0` and `backoffUntilMs = 0`.
- **Diagnostics:** Non-secret counters are exposed via `GET /api/matches` under `meta.aiStats` (`configured`, `model`, `inBackoff`, `backoffRemainingMs`, `consecutiveFailures`, `moderationCacheSize`, `askCacheSize`, `geminiCallsMade`, `cacheHits`, `skippedNonMilestone`).

### 5. Limitations of In-App AI
- **Free-tier quota sensitivity:** Continuous automated match simulation can exhaust low-quota free API keys even with milestone gating (mitigated by `SIM_INTERVAL_MS` or pausing the simulator).
- **Narrow Ask intent matching:** Deterministic regex routing guarantees zero-hallucination stats but cannot answer unmapped phrasing (e.g. `"How many runs are needed to reach a target?"` is not yet mapped).
- **In-memory caches & backoff:** Cache and backoff state reset on process restart and are not shared across multiple server replicas.
- **Offline fallback moderation:** Deterministic regex filtering alone cannot interpret nuanced toxicity, sarcasm, or novel phrasing.

---

## Part B: AI Tools Used During Development

AI coding assistants were used to accelerate development, refactoring, QA, and documentation. All AI-generated code and documentation were checked against actual compiler output, automated tests, live database checks, and browser inspection wherever available.

### AI Usage Log

| Area | AI tool / provider | Purpose | Human / automated verification |
| --- | --- | --- | --- |
| Full-stack scaffolding & backend/frontend implementation | Antigravity (AI coding assistant) | Generated project structure, Express 5 API, React 19 UI, WebSocket hub, cricket simulator, prediction scoring, chat moderation, and initial test suite | Verified with `npm run typecheck`, Vitest suites, `npm run build`, production smoke tests, and browser QA |
| Planning, prompts & review guidance | ChatGPT | Helped structure project requirements, QA checklists, migration planning, and documentation review standards | Reviewed by project author; final documentation cross-checked against actual repository source code *(exact prompt history not stored in repo)* |
| SQLite → Neon PostgreSQL migration | Antigravity (AI coding assistant) | Converted `better-sqlite3` queries/transactions to `pg.Pool`, added `server/migrate.ts`, `FOR UPDATE` locking, async WS replay buffering, and updated tests | Verified with 27/27 (later 30/30) Vitest tests on embedded WASM PostgreSQL (`@electric-sql/pglite`), idempotent double migration against live Neon PostgreSQL, and live Neon restart-persistence check |
| Gemini `429` mitigation & fail-closed moderation | Antigravity (AI coding assistant) | Added milestone-only commentary, 8s spacing, TTL caches, in-flight deduplication, exponential backoff, `503` fail-closed moderation, and `tests/ai-resilience.test.ts` | Verified with unit tests, live `429` backoff check against Neon (`skippedNonMilestone: 12`, `503` with zero DB leak), and browser `/chat` check |
| Security & CSS bug fixes | Antigravity (AI coding assistant) | Removed hardcoded `JWT_SECRET` fallback, tightened production CORS, moved `.kb-*` classes into `@layer components` to fix mobile header overflow, fixed leaderboard badge wrapping and singular/plural grammar | Verified with secret scans across files/Git history, mobile `390×844` and desktop `1280×800` browser checks, `typecheck`, `test`, and `build` |
| Documentation suite | Antigravity (AI coding assistant) | Authored/updated `README.md`, `ARCHITECTURE.md`, `DEVELOPMENT.md`, `AI_USAGE.md`, `DEMO_WALKTHROUGH.md`, `DEMO_CHECKLIST.md`, `DATABASE_MIGRATION.md`, `TECHNICAL_EXPLANATION.md` | Cross-checked against actual code, scripts, and test outputs; internal links, Mermaid syntax, and secret scans validated |

### Distinction Between Suggestions and Verified Behavior
- **Verified in this environment:** TypeScript compilation, 30/30 automated Vitest tests on PGlite, production build, live Neon PostgreSQL migrations (run twice idempotently), live Neon restart persistence, local browser QA across all 9 routes, two-tab WS sync, mobile `390×844` layout, `503` fail-closed chat UI, and 1 live `Ask the Match` request returning `provider: "gemini"` with the updated key.
- **Not yet verified in this environment:** Live deployed Render URL in an incognito browser, GitHub repository visibility/creation date, `TEST_DATABASE_URL` Vitest run directly on Neon, and live Gemini recovery timing after an external Google `429` quota reset.
