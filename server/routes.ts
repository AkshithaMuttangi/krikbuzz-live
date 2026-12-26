import express, { type Request, type Response, type NextFunction } from 'express';
import type { DbInstance } from './db.js';
import type { AppConfig } from './config.js';
import { createAuthService } from './auth.js';
import { createPredictionHandlers } from './predictions.js';
import { createChatHandlers } from './chat.js';
import { extractGroundedFacts, getMatchDetail, getMatchSummary, mapBallRow } from './matchQueries.js';
import type { MatchSimulator } from './simulator.js';
import type { AiService } from './ai.js';
import type { WsHub } from './ws.js';
import type { BallRow, MatchRow } from './types.js';

export function createApiRouter(
  db: DbInstance,
  config: AppConfig,
  simulator: MatchSimulator,
  ai: AiService,
  wsHub: WsHub
) {
  const router = express.Router();
  const auth = createAuthService(db, config);
  const predictions = createPredictionHandlers(db);
  const chat = createChatHandlers(db, ai, wsHub);

  // Health endpoint — exact required JSON
  router.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok' });
  });

  // Auth routes (M1)
  router.post('/auth/signup', auth.signup);
  router.post('/auth/login', auth.login);
  router.get('/auth/me', auth.requireAuth, auth.me);

  // Match listing & detail (M2)
  router.get('/matches', async (_req: Request, res: Response) => {
    const rowsRes = await db.query<{ id: string }>('SELECT id FROM matches ORDER BY created_at ASC');
    const summaries = await Promise.all(
      rowsRes.rows.map((r) => getMatchSummary(db, r.id, simulator.getIntervalMs()))
    );
    const matches = summaries.filter((m): m is NonNullable<typeof m> => m !== null);
    res.status(200).json({
      matches,
      meta: {
        aiEnabled: ai.isGeminiConfigured,
        aiModel: ai.model,
        aiStats: ai.getDiagnostics(),
        connectedClients: wsHub.getClientCount(),
      },
    });
  });

  router.get('/matches/:id', async (req: Request, res: Response) => {
    const matchId = String(req.params.id);
    const detail = await getMatchDetail(db, matchId, simulator.getIntervalMs());
    if (!detail) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    res.status(200).json({
      ...detail,
      meta: {
        aiEnabled: ai.isGeminiConfigured,
        aiModel: ai.model,
        connectedClients: wsHub.getClientCount(matchId),
      },
    });
  });

  // Ball history strictly after `since`, ordered ascending by seq (M2)
  router.get('/matches/:id/balls', async (req: Request, res: Response) => {
    const matchId = String(req.params.id);
    const matchRes = await db.query('SELECT id FROM matches WHERE id = $1', [matchId]);
    if (matchRes.rows.length === 0) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const sinceRaw = req.query.since;
    let since = 0;
    if (sinceRaw !== undefined && sinceRaw !== '') {
      const parsed = Number(sinceRaw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        res.status(400).json({ error: 'Query parameter "since" must be a non-negative integer' });
        return;
      }
      since = Math.floor(parsed);
    }

    const rowsRes = await db.query<BallRow & { commentary: string | null }>(
      `
        SELECT b.*, c.text AS commentary
        FROM balls b
        LEFT JOIN commentary c ON c.ball_id = b.id
        WHERE b.match_id = $1 AND b.seq > $2
        ORDER BY b.seq ASC
      `,
      [matchId, since]
    );

    res.status(200).json({
      balls: rowsRes.rows.map(mapBallRow),
    });
  });

  // Predictions & Leaderboard (M4)
  router.post('/matches/:id/predictions', auth.requireAuth, predictions.submitPrediction);
  router.get('/matches/:id/predictions', auth.requireAuth, predictions.listUserPredictions);
  router.get('/matches/:id/leaderboard', predictions.getLeaderboardHandler);

  // Fan Chat & AI Moderation (M5)
  router.get('/matches/:id/chat', chat.listMessages);
  router.post('/matches/:id/chat', auth.requireAuth, chat.postMessage);

  // Grounded Ask the Match (M6)
  router.post('/matches/:id/ask', async (req: Request, res: Response) => {
    const matchId = String(req.params.id);
    const matchRes = await db.query('SELECT id FROM matches WHERE id = $1', [matchId]);
    if (matchRes.rows.length === 0) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) {
      res.status(400).json({ error: 'Question is required' });
      return;
    }
    if (question.length > 300) {
      res.status(400).json({ error: 'Question must be 300 characters or fewer' });
      return;
    }

    const grounded = await extractGroundedFacts(db, matchId, question, simulator.getIntervalMs());
    const verbalized = await ai.verbalizeGroundedAnswer(question, grounded);

    res.status(200).json({
      answer: verbalized.answer,
      supported: grounded.supported,
      provider: verbalized.provider,
      facts: grounded.facts,
    });
  });

  // Admin-only simulation control (M1 + Admin)
  router.post(
    '/matches/:id/simulate',
    auth.requireAuth,
    auth.requireAdmin,
    async (req: Request, res: Response) => {
      const matchId = String(req.params.id);
      const matchRes = await db.query<MatchRow>('SELECT * FROM matches WHERE id = $1', [matchId]);
      if (matchRes.rows.length === 0) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const action = typeof req.body?.action === 'string' ? req.body.action : 'step';

      if (action === 'pause') {
        await simulator.setPaused(matchId, true);
        const summary = await getMatchSummary(db, matchId, simulator.getIntervalMs());
        wsHub.broadcastEvent(matchId, {
          type: 'sim_status',
          matchId,
          paused: true,
          intervalMs: simulator.getIntervalMs(),
        });
        res.status(200).json({ action: 'pause', match: summary });
        return;
      }

      if (action === 'resume') {
        await simulator.setPaused(matchId, false);
        const summary = await getMatchSummary(db, matchId, simulator.getIntervalMs());
        wsHub.broadcastEvent(matchId, {
          type: 'sim_status',
          matchId,
          paused: false,
          intervalMs: simulator.getIntervalMs(),
        });
        res.status(200).json({ action: 'resume', match: summary });
        return;
      }

      if (action === 'set_interval') {
        const raw = Number(req.body?.intervalMs);
        if (!Number.isFinite(raw) || raw < 500 || raw > 15000) {
          res.status(400).json({ error: 'intervalMs must be between 500 and 15000' });
          return;
        }
        const updated = simulator.setIntervalMs(raw);
        const summary = await getMatchSummary(db, matchId, updated);
        res.status(200).json({ action: 'set_interval', intervalMs: updated, match: summary });
        return;
      }

      if (action === 'step') {
        const countRaw = Number(req.body?.count ?? 1);
        const count = Number.isInteger(countRaw) ? Math.min(20, Math.max(1, countRaw)) : 1;
        const forceOutcome =
          typeof req.body?.forceOutcome === 'string' ? req.body.forceOutcome : undefined;

        const createdBalls = [];
        for (let i = 0; i < count; i++) {
          const stepped = await simulator.stepMatch(matchId, forceOutcome);
          if (stepped) {
            createdBalls.push(mapBallRow(stepped.ball));
          }
        }
        const summary = await getMatchSummary(db, matchId, simulator.getIntervalMs());
        res.status(200).json({
          action: 'step',
          count: createdBalls.length,
          ball: createdBalls[createdBalls.length - 1] ?? null,
          balls: createdBalls,
          match: summary,
        });
        return;
      }

      res.status(400).json({
        error: 'Unknown action. Use "step", "pause", "resume", or "set_interval".',
      });
    }
  );

  // Error handler for API routes
  router.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[api] unhandled error:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  });

  return router;
}
