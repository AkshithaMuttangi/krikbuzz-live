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
  let tickInFlight = false;
  // Serialize concurrent stepMatch calls per match to guarantee monotonic seq ordering
  const stepQueues = new Map<string, Promise<unknown>>();

  async function runInsertAndAdvanceTx(
    matchId: string,
    forceOutcome?: string
  ): Promise<StepResult | null> {
    return db.withTransaction(async (tx) => {
      const matchRes = await tx.query<MatchRow>(
        'SELECT * FROM matches WHERE id = $1 FOR UPDATE',
        [matchId]
      );
      const match = matchRes.rows[0];
      if (!match) return null;

      const stateRes = await tx.query<MatchStateRow>(
        'SELECT * FROM match_state WHERE match_id = $1 FOR UPDATE',
        [matchId]
      );
      const state = stateRes.rows[0];
      if (!state) return null;

      const outcome = rollDeliveryOutcome(forceOutcome);
      const maxSeqRes = await tx.query<{ max_seq: string | number }>(
        'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = $1',
        [matchId]
      );

      const seq = Number(maxSeqRes.rows[0]?.max_seq ?? 0) + 1;
      const innings = Number(match.current_innings);
      const legalBalls = Number(match.legal_balls);
      const runs = Number(match.runs);
      const wickets = Number(match.wickets);
      const overNumber = Math.floor(legalBalls / 6);
      const ballNumber = (legalBalls % 6) + 1;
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
        is_wicket: outcome.isWicket,
        is_legal: outcome.isLegal,
        batter: state.striker,
        bowler: state.current_bowler,
        dismissal_type: outcome.dismissalType,
        created_at: now,
      };

      await tx.query(
        `
          INSERT INTO balls (
            id, match_id, seq, innings, over_number, ball_number,
            runs, extras, extra_type, total_runs, is_wicket, is_legal,
            batter, bowler, dismissal_type, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
        `,
        [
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
          ballRow.created_at,
        ]
      );

      let newRuns = runs + outcome.totalRuns;
      let newWickets = wickets + (outcome.isWicket ? 1 : 0);
      let newLegalBalls = legalBalls + (outcome.isLegal ? 1 : 0);

      let striker = state.striker;
      let nonStriker = state.non_striker;
      let nextBatterIndex = Number(state.next_batter_index);
      let bowlerIndex = Number(state.bowler_index);
      let currentBowler = state.current_bowler;
      let currentInnings = innings;
      let battingTeam = match.batting_team;
      let bowlingTeam = match.bowling_team;
      let target = state.target !== null && state.target !== undefined ? Number(state.target) : null;
      let inningsOneRuns =
        state.innings_one_runs !== null && state.innings_one_runs !== undefined
          ? Number(state.innings_one_runs)
          : null;
      let inningsOneWickets =
        state.innings_one_wickets !== null && state.innings_one_wickets !== undefined
          ? Number(state.innings_one_wickets)
          : null;
      let inningsOneLegalBalls =
        state.innings_one_legal_balls !== null && state.innings_one_legal_balls !== undefined
          ? Number(state.innings_one_legal_balls)
          : null;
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
        [striker, nonStriker] = [nonStriker, striker];
        bowlerIndex = (bowlerIndex + 1) % bowlers.length;
        currentBowler = bowlers[bowlerIndex];
      }

      // Check innings transition
      const maxLegalBalls = Number(state.overs_per_innings) * 6;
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

          // Advance monotonic innings integer so UNIQUE(user_id, match_id, innings, over_number) never collides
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

      await tx.query(
        `
          UPDATE matches
          SET current_innings = $1, batting_team = $2, bowling_team = $3,
              runs = $4, wickets = $5, legal_balls = $6, status = 'live'
          WHERE id = $7
        `,
        [currentInnings, battingTeam, bowlingTeam, newRuns, newWickets, newLegalBalls, matchId]
      );

      await tx.query(
        `
          UPDATE match_state
          SET striker = $1, non_striker = $2, current_bowler = $3,
              next_batter_index = $4, bowler_index = $5, target = $6,
              innings_one_runs = $7, innings_one_wickets = $8,
              innings_one_legal_balls = $9, innings_one_team = $10,
              last_result = $11, updated_at = $12
          WHERE match_id = $13
        `,
        [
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
          matchId,
        ]
      );

      return { ball: ballRow, overCompleted, inningsChanged, scoredPredictions: 0 };
    });
  }

  function stepMatch(matchId = 'demo', forceOutcome?: string): Promise<StepResult | null> {
    const prev = stepQueues.get(matchId) ?? Promise.resolve();
    const task = prev
      .catch(() => undefined)
      .then(async () => {
        const result = await runInsertAndAdvanceTx(matchId, forceOutcome);
        if (!result) return null;

        if (result.overCompleted || result.inningsChanged) {
          const scored = await scoreCompletedOver(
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
      });

    stepQueues.set(matchId, task);
    return task;
  }

  async function isPaused(matchId = 'demo'): Promise<boolean> {
    const res = await db.query<{ paused: boolean }>(
      'SELECT paused FROM match_state WHERE match_id = $1',
      [matchId]
    );
    return Boolean(res.rows[0]?.paused);
  }

  async function setPaused(matchId: string, paused: boolean): Promise<void> {
    await db.query('UPDATE match_state SET paused = $1, updated_at = $2 WHERE match_id = $3', [
      paused,
      new Date().toISOString(),
      matchId,
    ]);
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
      if (tickInFlight) return;
      tickInFlight = true;
      void (async () => {
        try {
          if (!(await isPaused('demo'))) {
            await stepMatch('demo');
          }
        } catch (err) {
          console.error('[simulator] tick error:', err instanceof Error ? err.message : err);
        } finally {
          tickInFlight = false;
        }
      })();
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
