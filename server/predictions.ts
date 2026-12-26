import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { isUniqueViolation, toIsoString, type DbInstance } from './db.js';
import { getCurrentOverIndex, isValidBucket, scorePrediction } from './cricketRules.js';
import type { LeaderboardEntry, MatchRow, PredictionBucket, PredictionRow } from './types.js';
import type { WsHub } from './ws.js';

export async function getLeaderboard(db: DbInstance, matchId: string): Promise<LeaderboardEntry[]> {
  const res = await db.query<{
    user_id: string;
    name: string;
    points: string | number;
    predictions_count: string | number;
    scored_count: string | number;
    exact_count: string | number;
    adjacent_count: string | number;
  }>(
    `
      SELECT
        u.id AS user_id,
        u.name AS name,
        COALESCE(SUM(p.points), 0) AS points,
        COUNT(p.id) AS predictions_count,
        COUNT(*) FILTER (WHERE p.scored) AS scored_count,
        COUNT(*) FILTER (WHERE p.scored AND p.points = 10) AS exact_count,
        COUNT(*) FILTER (WHERE p.scored AND p.points = 3) AS adjacent_count
      FROM predictions p
      JOIN users u ON u.id = p.user_id
      WHERE p.match_id = $1
      GROUP BY u.id, u.name
      ORDER BY points DESC, exact_count DESC, predictions_count DESC, u.name ASC
    `,
    [matchId]
  );

  return res.rows.map((r, idx) => ({
    rank: idx + 1,
    userId: r.user_id,
    name: r.name,
    points: Number(r.points),
    predictionsCount: Number(r.predictions_count),
    scoredCount: Number(r.scored_count),
    exactCount: Number(r.exact_count),
    adjacentCount: Number(r.adjacent_count),
  }));
}

/**
 * Atomically scores all unscored predictions for a completed over.
 * Safe against duplicate invocation via `scored = FALSE` guard inside a PostgreSQL transaction.
 */
export async function scoreCompletedOver(
  db: DbInstance,
  matchId: string,
  innings: number,
  overNumber: number,
  wsHub?: WsHub
): Promise<{ scoredCount: number; actualRuns: number }> {
  const result = await db.withTransaction(async (tx) => {
    const pendingRes = await tx.query<{ id: string; bucket: PredictionBucket }>(
      `
        SELECT id, bucket
        FROM predictions
        WHERE match_id = $1 AND innings = $2 AND over_number = $3 AND scored = FALSE
        FOR UPDATE
      `,
      [matchId, innings, overNumber]
    );

    if (pendingRes.rows.length === 0) {
      return { scoredCount: 0, actualRuns: 0 };
    }

    const runsRes = await tx.query<{ total_runs: string | number }>(
      `
        SELECT COALESCE(SUM(total_runs), 0) AS total_runs
        FROM balls
        WHERE match_id = $1 AND innings = $2 AND over_number = $3
      `,
      [matchId, innings, overNumber]
    );

    const actualRuns = Number(runsRes.rows[0]?.total_runs ?? 0);
    let scoredCount = 0;

    for (const p of pendingRes.rows) {
      const pts = scorePrediction(p.bucket, actualRuns);
      const upd = await tx.query(
        `
          UPDATE predictions
          SET points = $1, actual_runs = $2, scored = TRUE
          WHERE id = $3 AND scored = FALSE
        `,
        [pts, actualRuns, p.id]
      );
      scoredCount += upd.rowCount ?? 0;
    }

    return { scoredCount, actualRuns };
  });

  if (result.scoredCount > 0 && wsHub) {
    const leaderboard = await getLeaderboard(db, matchId);
    wsHub.broadcastEvent(matchId, {
      type: 'leaderboard',
      matchId,
      innings,
      over: overNumber,
      actualRuns: result.actualRuns,
      leaderboard,
    });
  }

  return result;
}

export function createPredictionHandlers(db: DbInstance) {
  async function submitPrediction(req: Request, res: Response): Promise<void> {
    const user = req.user;
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const matchId = String(req.params.id);
    const matchRes = await db.query<MatchRow>('SELECT * FROM matches WHERE id = $1', [matchId]);
    const match = matchRes.rows[0];
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const innings = Number(req.body?.innings);
    const over = Number(req.body?.over);
    const bucket = req.body?.bucket;

    if (!Number.isInteger(innings) || innings < 1) {
      res.status(400).json({ error: 'Invalid innings number' });
      return;
    }
    if (!Number.isInteger(over) || over < 0) {
      res.status(400).json({ error: 'Invalid over number (must be integer >= 0)' });
      return;
    }
    if (!isValidBucket(bucket)) {
      res.status(400).json({ error: 'Invalid bucket. Allowed values: "0-5", "6-10", "11+"' });
      return;
    }

    const currentInnings = Number(match.current_innings);
    const legalBalls = Number(match.legal_balls);

    if (innings < currentInnings) {
      res.status(409).json({ error: 'Prediction locked: target innings has already ended' });
      return;
    }

    const firstBallRes = await db.query(
      `
        SELECT 1 FROM balls
        WHERE match_id = $1 AND innings = $2 AND over_number = $3
        LIMIT 1
      `,
      [matchId, innings, over]
    );
    if (firstBallRes.rows.length > 0) {
      res.status(409).json({ error: 'Prediction locked: first delivery of target over has already started' });
      return;
    }

    if (innings === currentInnings && over < getCurrentOverIndex(legalBalls)) {
      res.status(409).json({ error: 'Prediction locked: target over has already started' });
      return;
    }

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    try {
      await db.query(
        `
          INSERT INTO predictions (id, user_id, match_id, innings, over_number, bucket, points, actual_runs, scored, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, 0, NULL, FALSE, $7)
        `,
        [id, user.id, matchId, innings, over, bucket, createdAt]
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        res.status(409).json({ error: 'You have already submitted a prediction for this over' });
        return;
      }
      throw err;
    }

    res.status(201).json({
      prediction: {
        id,
        userId: user.id,
        matchId,
        innings,
        over,
        bucket,
        points: 0,
        actualRuns: null,
        scored: false,
        createdAt,
      },
    });
  }

  async function listUserPredictions(req: Request, res: Response): Promise<void> {
    const user = req.user;
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const matchId = String(req.params.id);
    const rowsRes = await db.query<PredictionRow>(
      `
        SELECT * FROM predictions
        WHERE match_id = $1 AND user_id = $2
        ORDER BY innings DESC, over_number DESC
      `,
      [matchId, user.id]
    );

    res.status(200).json({
      predictions: rowsRes.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        matchId: r.match_id,
        innings: Number(r.innings),
        over: Number(r.over_number),
        bucket: r.bucket,
        points: Number(r.points),
        actualRuns: r.actual_runs !== null ? Number(r.actual_runs) : null,
        scored: Boolean(r.scored),
        createdAt: toIsoString(r.created_at),
      })),
    });
  }

  async function getLeaderboardHandler(req: Request, res: Response): Promise<void> {
    const matchId = String(req.params.id);
    const matchRes = await db.query('SELECT id FROM matches WHERE id = $1', [matchId]);
    if (matchRes.rows.length === 0) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    res.status(200).json({ leaderboard: await getLeaderboard(db, matchId) });
  }

  return {
    submitPrediction,
    listUserPredictions,
    getLeaderboardHandler,
  };
}
