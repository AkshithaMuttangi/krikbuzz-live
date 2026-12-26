import crypto from 'node:crypto';
import type { AppConfig } from './config.js';
import type { DbInstance } from './db.js';
import {
  getBattingOrder,
  getBowlingAttack,
  getInningsCycleInfo,
  rollDeliveryOutcome,
} from './cricketRules.js';
import { rowToBallWsEvent, type WsHub } from './ws.js';
import { scoreCompletedOver } from './predictions.js';
import type { AiService } from './ai.js';
import type { BallRow, MatchRow, MatchStateRow } from './types.js';

export interface StepResult {
  ball: BallRow;
  overCompleted: boolean;
  inningsChanged: boolean;
  scoredPredictions: number;
}

export function createMatchSimulator(
  db: DbInstance,
  config: AppConfig,
  wsHub: WsHub,
  ai: AiService
) {
  let intervalMs = config.simIntervalMs;
  let timer: NodeJS.Timeout | null = null;
  let running = false;

  const insertAndAdvanceTx = db.transaction(
    (matchId: string, forceOutcome?: string): StepResult | null => {
      const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as
        | MatchRow
        | undefined;
      if (!match) return null;

      const state = db
        .prepare('SELECT * FROM match_state WHERE match_id = ?')
        .get(matchId) as MatchStateRow | undefined;
      if (!state) return null;

      const outcome = rollDeliveryOutcome(forceOutcome);
      const maxSeqRow = db
        .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = ?')
        .get(matchId) as { max_seq: number };

      const seq = maxSeqRow.max_seq + 1;
      const innings = match.current_innings;
      const overNumber = Math.floor(match.legal_balls / 6);
      const ballNumber = (match.legal_balls % 6) + 1;
      const now = new Date().toISOString();
      const ballId = crypto.randomUUID();

      const ballRow: BallRow = {
        id: ballId,
        match_id: matchId,
        seq,
        innings,
        over_number: overNumber,
        ball_number: ballNumber,
        runs: outcome.runs,
        extras: outcome.extras,
        extra_type: outcome.extraType,
        total_runs: outcome.totalRuns,
        is_wicket: outcome.isWicket ? 1 : 0,
        is_legal: outcome.isLegal ? 1 : 0,
        batter: state.striker,
        bowler: state.current_bowler,
        dismissal_type: outcome.dismissalType,
        created_at: now,
      };

      db.prepare(`
        INSERT INTO balls (
          id, match_id, seq, innings, over_number, ball_number,
          runs, extras, extra_type, total_runs, is_wicket, is_legal,
          batter, bowler, dismissal_type, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        ballRow.id,
        ballRow.match_id,
        ballRow.seq,
        ballRow.innings,
        ballRow.over_number,
        ballRow.ball_number,
        ballRow.runs,
        ballRow.extras,
        ballRow.extra_type,
        ballRow.total_runs,
        ballRow.is_wicket,
        ballRow.is_legal,
        ballRow.batter,
        ballRow.bowler,
        ballRow.dismissal_type,
        ballRow.created_at
      );

      let newRuns = match.runs + outcome.totalRuns;
      let newWickets = match.wickets + (outcome.isWicket ? 1 : 0);
      let newLegalBalls = match.legal_balls + (outcome.isLegal ? 1 : 0);

      let striker = state.striker;
      let nonStriker = state.non_striker;
      let nextBatterIndex = state.next_batter_index;
      let bowlerIndex = state.bowler_index;
      let currentBowler = state.current_bowler;
      let currentInnings = match.current_innings;
      let battingTeam = match.batting_team;
      let bowlingTeam = match.bowling_team;
      let target = state.target;
      let inningsOneRuns = state.innings_one_runs;
      let inningsOneWickets = state.innings_one_wickets;
      let inningsOneLegalBalls = state.innings_one_legal_balls;
      let inningsOneTeam = state.innings_one_team;
      let lastResult = state.last_result;

      const battingOrder = getBattingOrder(battingTeam);
      const bowlers = getBowlingAttack(bowlingTeam);

      // Rotate strike on odd runs (bat runs for normal/no_ball, extras for bye/leg_bye)
      const ranRuns =
        outcome.extraType === 'bye' || outcome.extraType === 'leg_bye'
          ? outcome.extras
          : outcome.runs;
      if (ranRuns % 2 === 1) {
        [striker, nonStriker] = [nonStriker, striker];
      }

      // Bring in new batter on wicket
      if (outcome.isWicket && newWickets < 10) {
        striker = battingOrder[nextBatterIndex % battingOrder.length];
        nextBatterIndex += 1;
      }

      const overCompleted = outcome.isLegal && newLegalBalls % 6 === 0;
      if (overCompleted) {
        // End of over: swap strike and change bowler
        [striker, nonStriker] = [nonStriker, striker];
        bowlerIndex = (bowlerIndex + 1) % bowlers.length;
        currentBowler = bowlers[bowlerIndex];
      }

      // Check innings transition
      const maxLegalBalls = state.overs_per_innings * 6;
      const targetReached = target !== null && newRuns >= target;
      const inningsEnded = newWickets >= 10 || newLegalBalls >= maxLegalBalls || targetReached;
      let inningsChanged = false;

      if (inningsEnded) {
        inningsChanged = true;
        const { displayInnings } = getInningsCycleInfo(currentInnings);

        if (displayInnings === 1) {
          inningsOneRuns = newRuns;
          inningsOneWickets = newWickets;
          inningsOneLegalBalls = newLegalBalls;
          inningsOneTeam = battingTeam;
          target = newRuns + 1;
          lastResult = `${battingTeam} posted ${newRuns}/${newWickets}. Target: ${target}`;

          const nextBat = bowlingTeam;
          const nextBowl = battingTeam;
          battingTeam = nextBat;
          bowlingTeam = nextBowl;
        } else {
          // Determine cycle winner
          const firstRuns = inningsOneRuns ?? 0;
          const firstTeam = inningsOneTeam ?? match.team_a;
          if (newRuns > firstRuns) {
            const wicketsLeft = Math.max(0, 10 - newWickets);
            lastResult = `${battingTeam} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
          } else if (newRuns < firstRuns) {
            const runDiff = firstRuns - newRuns;
            lastResult = `${firstTeam} won by ${runDiff} run${runDiff === 1 ? '' : 's'}`;
          } else {
            lastResult = `Match tied (${newRuns} each)`;
          }

          // Start a fresh cycle with monotonically increasing innings number
          // so UNIQUE(user_id, match_id, innings, over_number) never collides.
          inningsOneRuns = null;
          inningsOneWickets = null;
          inningsOneLegalBalls = null;
          inningsOneTeam = null;
          target = null;
          battingTeam = match.team_a;
          bowlingTeam = match.team_b;
        }

        currentInnings += 1;
        newRuns = 0;
        newWickets = 0;
        newLegalBalls = 0;

        const freshBatters = getBattingOrder(battingTeam);
        const freshBowlers = getBowlingAttack(bowlingTeam);
        striker = freshBatters[0];
        nonStriker = freshBatters[1];
        nextBatterIndex = 2;
        bowlerIndex = 0;
        currentBowler = freshBowlers[0];
      }

      db.prepare(`
        UPDATE matches
        SET current_innings = ?, batting_team = ?, bowling_team = ?,
            runs = ?, wickets = ?, legal_balls = ?, status = 'live'
        WHERE id = ?
      `).run(currentInnings, battingTeam, bowlingTeam, newRuns, newWickets, newLegalBalls, matchId);

      db.prepare(`
        UPDATE match_state
        SET striker = ?, non_striker = ?, current_bowler = ?,
            next_batter_index = ?, bowler_index = ?, target = ?,
            innings_one_runs = ?, innings_one_wickets = ?,
            innings_one_legal_balls = ?, innings_one_team = ?,
            last_result = ?, updated_at = ?
        WHERE match_id = ?
      `).run(
        striker,
        nonStriker,
        currentBowler,
        nextBatterIndex,
        bowlerIndex,
        target,
        inningsOneRuns,
        inningsOneWickets,
        inningsOneLegalBalls,
        inningsOneTeam,
        lastResult,
        now,
        matchId
      );

      return { ball: ballRow, overCompleted, inningsChanged, scoredPredictions: 0 };
    }
  );

  function stepMatch(matchId = 'demo', forceOutcome?: string): StepResult | null {
    const result = insertAndAdvanceTx(matchId, forceOutcome);
    if (!result) return null;

    // Score predictions when an over completes (before broadcasting leaderboard event)
    if (result.overCompleted || result.inningsChanged) {
      const scored = scoreCompletedOver(
        db,
        matchId,
        result.ball.innings,
        result.ball.over_number,
        wsHub
      );
      result.scoredPredictions = scored.scoredCount;
    }

    // Broadcast ball immediately — AI commentary MUST never delay this
    wsHub.broadcastBall(rowToBallWsEvent(result.ball));

    // Fire-and-forget async commentary generation
    void ai
      .generateAndStoreCommentary(result.ball)
      .then((commentary) => {
        if (!commentary) return;
        wsHub.broadcastEvent(matchId, {
          type: 'commentary',
          matchId,
          ballId: result.ball.id,
          seq: result.ball.seq,
          text: commentary.text,
          source: commentary.provider,
          createdAt: commentary.createdAt,
        });
      })
      .catch(() => {
        // Never allow commentary errors to affect simulator stability
      });

    return result;
  }

  function isPaused(matchId = 'demo'): boolean {
    const row = db
      .prepare('SELECT paused FROM match_state WHERE match_id = ?')
      .get(matchId) as { paused: number } | undefined;
    return Boolean(row?.paused);
  }

  function setPaused(matchId: string, paused: boolean): void {
    db.prepare('UPDATE match_state SET paused = ?, updated_at = ? WHERE match_id = ?').run(
      paused ? 1 : 0,
      new Date().toISOString(),
      matchId
    );
  }

  function start(): void {
    if (running) return;
    running = true;
    schedule();
  }

  function schedule(): void {
    if (timer) clearInterval(timer);
    if (!running) return;
    timer = setInterval(() => {
      try {
        if (!isPaused('demo')) {
          stepMatch('demo');
        }
      } catch (err) {
        console.error('[simulator] tick error:', err);
      }
    }, intervalMs);
    timer.unref?.();
  }

  function setIntervalMs(newMs: number): number {
    intervalMs = Math.max(500, Math.min(15000, Math.floor(newMs)));
    if (running) schedule();
    return intervalMs;
  }

  function getIntervalMs(): number {
    return intervalMs;
  }

  function stop(): void {
    running = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    stepMatch,
    start,
    stop,
    setPaused,
    isPaused,
    setIntervalMs,
    getIntervalMs,
  };
}

export type MatchSimulator = ReturnType<typeof createMatchSimulator>;
