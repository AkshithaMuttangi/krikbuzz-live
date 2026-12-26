import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { DbInstance } from './db.js';
import { getCurrentOverIndex, isValidBucket, scorePrediction } from './cricketRules.js';
import type { LeaderboardEntry, MatchRow, PredictionBucket, PredictionRow } from './types.js';
import type { WsHub } from './ws.js';

export function getLeaderboard(db: DbInstance, matchId: string): LeaderboardEntry[] {
  const rows = db
    .prepare(`
      SELECT
        u.id AS user_id,
        u.name AS name,
        COALESCE(SUM(p.points), 0) AS points,
        COUNT(p.id) AS predictions_count,
        COALESCE(SUM(CASE WHEN p.scored = 1 THEN 1 ELSE 0 END), 0) AS scored_count,
        COALESCE(SUM(CASE WHEN p.scored = 1 AND p.points = 10 THEN 1 ELSE 0 END), 0) AS exact_count,
        COALESCE(SUM(CASE WHEN p.scored = 1 AND p.points = 3 THEN 1 ELSE 0 END), 0) AS adjacent_count
      FROM predictions p
      JOIN users u ON u.id = p.user_id
      WHERE p.match_id = ?
      GROUP BY u.id, u.name
      ORDER BY points DESC, exact_count DESC, predictions_count DESC, u.name ASC
    `)
    .all(matchId) as Array<{
    user_id: string;
    name: string;
    points: number;
    predictions_count: number;
    scored_count: number;
    exact_count: number;
    adjacent_count: number;
  }>;

  return rows.map((r, idx) => ({
    rank: idx + 1,
    userId: r.user_id,
    name: r.name,
    points: r.points,
    predictionsCount: r.predictions_count,
    scoredCount: r.scored_count,
    exactCount: r.exact_count,
    adjacentCount: r.adjacent_count,
  }));
}

/**
 * Atomically scores all unscored predictions for a completed over.
 * Safe against duplicate invocation via `scored = 0` guard inside a SQLite transaction.
 */
export function scoreCompletedOver(
  db: DbInstance,
  matchId: string,
  innings: number,
  overNumber: number,
  wsHub?: WsHub
): { scoredCount: number; actualRuns: number } {
  const tx = db.transaction(() => {
    const pending = db
      .prepare(`
        SELECT id, bucket
        FROM predictions
        WHERE match_id = ? AND innings = ? AND over_number = ? AND scored = 0
      `)
      .all(matchId, innings, overNumber) as Array<{ id: string; bucket: PredictionBucket }>;

    if (pending.length === 0) {
      return { scoredCount: 0, actualRuns: 0 };
    }

    const runsRow = db
      .prepare(`
        SELECT COALESCE(SUM(total_runs), 0) AS total_runs
        FROM balls
        WHERE match_id = ? AND innings = ? AND over_number = ?
      `)
      .get(matchId, innings, overNumber) as { total_runs: number };

    const actualRuns = runsRow.total_runs;
    const updateStmt = db.prepare(`
      UPDATE predictions
      SET points = ?, actual_runs = ?, scored = 1
      WHERE id = ? AND scored = 0
    `);

    let scoredCount = 0;
    for (const p of pending) {
      const pts = scorePrediction(p.bucket, actualRuns);
      const info = updateStmt.run(pts, actualRuns, p.id);
      scoredCount += info.changes;
    }

    return { scoredCount, actualRuns };
  });

  const result = tx();
  if (result.scoredCount > 0 && wsHub) {
    wsHub.broadcastEvent(matchId, {
      type: 'leaderboard',
      matchId,
      innings,
      over: overNumber,
      actualRuns: result.actualRuns,
      leaderboard: getLeaderboard(db, matchId),
    });
  }

  return result;
}

export function createPredictionHandlers(db: DbInstance) {
  function submitPrediction(req: Request, res: Response): void {
    const user = req.user;
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const matchId = String(req.params.id);
    const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as MatchRow | undefined;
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

    // Lock check: once the target innings has passed or the first delivery of target over begins, reject.
    if (innings < match.current_innings) {
      res.status(409).json({ error: 'Prediction locked: target innings has already ended' });
      return;
    }

    const firstBallExists = db
      .prepare(`
        SELECT 1 FROM balls
        WHERE match_id = ? AND innings = ? AND over_number = ?
        LIMIT 1
      `)
      .get(matchId, innings, over);

    if (firstBallExists) {
      res.status(409).json({ error: 'Prediction locked: first delivery of target over has already started' });
      return;
    }

    // Also guard if match has already progressed past target over in the same innings
    if (innings === match.current_innings && over < getCurrentOverIndex(match.legal_balls)) {
      res.status(409).json({ error: 'Prediction locked: target over has already started' });
      return;
    }

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    try {
      db.prepare(`
        INSERT INTO predictions (id, user_id, match_id, innings, over_number, bucket, points, actual_runs, scored, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, NULL, 0, ?)
      `).run(id, user.id, matchId, innings, over, bucket, createdAt);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'SQLITE_CONSTRAINT_UNIQUE' || code === 'SQLITE_CONSTRAINT') {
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

  function listUserPredictions(req: Request, res: Response): void {
    const user = req.user;
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const matchId = String(req.params.id);
    const rows = db
      .prepare(`
        SELECT * FROM predictions
        WHERE match_id = ? AND user_id = ?
        ORDER BY innings DESC, over_number DESC
      `)
      .all(matchId, user.id) as PredictionRow[];

    res.status(200).json({
      predictions: rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        matchId: r.match_id,
        innings: r.innings,
        over: r.over_number,
        bucket: r.bucket,
        points: r.points,
        actualRuns: r.actual_runs,
        scored: Boolean(r.scored),
        createdAt: r.created_at,
      })),
    });
  }

  function getLeaderboardHandler(req: Request, res: Response): void {
    const matchId = String(req.params.id);
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    res.status(200).json({ leaderboard: getLeaderboard(db, matchId) });
  }

  return {
    submitPrediction,
    listUserPredictions,
    getLeaderboardHandler,
  };
}
