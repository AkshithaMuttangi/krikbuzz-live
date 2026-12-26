import { toIsoString, type DbInstance } from './db.js';
import {
  calculateRunRate,
  calculateStrikeRate,
  formatOvers,
  getCurrentOverIndex,
  getInningsCycleInfo,
} from './cricketRules.js';
import type {
  BallApiItem,
  BallRow,
  BatterStats,
  BowlerStats,
  MatchRow,
  MatchStateRow,
  MatchSummary,
} from './types.js';

export function mapBallRow(row: BallRow & { commentary?: string | null }): BallApiItem {
  return {
    id: row.id,
    seq: Number(row.seq),
    matchId: row.match_id,
    innings: Number(row.innings),
    over: Number(row.over_number),
    ball: Number(row.ball_number),
    runs: Number(row.runs),
    extras: Number(row.extras),
    extraType: row.extra_type,
    totalRuns: Number(row.total_runs),
    isWicket: Boolean(row.is_wicket),
    isLegal: Boolean(row.is_legal),
    batter: row.batter,
    bowler: row.bowler,
    dismissalType: row.dismissal_type,
    commentary: row.commentary ?? null,
    createdAt: toIsoString(row.created_at),
  };
}

export async function getMatchSummary(
  db: DbInstance,
  matchId: string,
  simIntervalMs: number
): Promise<MatchSummary | null> {
  const matchRes = await db.query<MatchRow>('SELECT * FROM matches WHERE id = $1', [matchId]);
  const match = matchRes.rows[0];
  if (!match) return null;

  const stateRes = await db.query<MatchStateRow>('SELECT * FROM match_state WHERE match_id = $1', [
    matchId,
  ]);
  const state = stateRes.rows[0];

  const maxSeqRes = await db.query<{ max_seq: string | number }>(
    'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = $1',
    [matchId]
  );
  const lastSeq = Number(maxSeqRes.rows[0]?.max_seq ?? 0);

  const currentInnings = Number(match.current_innings);
  const runs = Number(match.runs);
  const wickets = Number(match.wickets);
  const legalBalls = Number(match.legal_balls);
  const { displayInnings, cycle } = getInningsCycleInfo(currentInnings);

  const inningsOneSummary =
    state && state.innings_one_runs !== null && state.innings_one_team
      ? {
          team: state.innings_one_team,
          runs: Number(state.innings_one_runs),
          wickets: Number(state.innings_one_wickets ?? 0),
          overs: formatOvers(Number(state.innings_one_legal_balls ?? 0)),
        }
      : null;

  return {
    id: match.id,
    teamA: match.team_a,
    teamB: match.team_b,
    status: match.status,
    currentInnings,
    displayInnings,
    cycle,
    battingTeam: match.batting_team,
    bowlingTeam: match.bowling_team,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    currentOverNumber: getCurrentOverIndex(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    oversPerInnings: Number(state?.overs_per_innings ?? 6),
    target: state?.target !== null && state?.target !== undefined ? Number(state.target) : null,
    inningsOneSummary,
    lastResult: state?.last_result ?? null,
    lastSeq,
    paused: Boolean(state?.paused),
    simIntervalMs,
    createdAt: toIsoString(match.created_at),
  };
}

export async function getInningsBattingStats(
  db: DbInstance,
  matchId: string,
  innings: number
): Promise<BatterStats[]> {
  const stateRes = await db.query<{ striker: string; non_striker: string }>(
    'SELECT striker, non_striker FROM match_state WHERE match_id = $1',
    [matchId]
  );
  const state = stateRes.rows[0];

  const rowsRes = await db.query<{
    batter: string;
    runs: number;
    extra_type: string | null;
    is_wicket: boolean;
    dismissal_type: string | null;
  }>(
    `
      SELECT batter, runs, extra_type, is_wicket, dismissal_type
      FROM balls
      WHERE match_id = $1 AND innings = $2
      ORDER BY seq ASC
    `,
    [matchId, innings]
  );

  const map = new Map<string, BatterStats>();

  function ensure(name: string): BatterStats {
    let entry = map.get(name);
    if (!entry) {
      entry = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: null,
        onStrike: state?.striker === name,
      };
      map.set(name, entry);
    }
    return entry;
  }

  for (const r of rowsRes.rows) {
    const runs = Number(r.runs);
    const entry = ensure(r.batter);
    if (r.extra_type !== 'wide') {
      entry.balls += 1;
    }
    entry.runs += runs;
    if (runs === 4) entry.fours += 1;
    if (runs === 6) entry.sixes += 1;
    if (r.is_wicket) {
      entry.isOut = true;
      entry.dismissal = r.dismissal_type ?? 'out';
    }
  }

  if (state) {
    ensure(state.striker).onStrike = true;
    ensure(state.non_striker).onStrike = false;
  }

  return Array.from(map.values()).map((b) => ({
    ...b,
    strikeRate: calculateStrikeRate(b.runs, b.balls),
  }));
}

export async function getInningsBowlingStats(
  db: DbInstance,
  matchId: string,
  innings: number
): Promise<BowlerStats[]> {
  const rowsRes = await db.query<{
    bowler: string;
    runs: number;
    extras: number;
    extra_type: string | null;
    is_wicket: boolean;
    is_legal: boolean;
  }>(
    `
      SELECT bowler, runs, extras, extra_type, is_wicket, is_legal
      FROM balls
      WHERE match_id = $1 AND innings = $2
      ORDER BY seq ASC
    `,
    [matchId, innings]
  );

  const map = new Map<string, BowlerStats>();

  for (const r of rowsRes.rows) {
    let entry = map.get(r.bowler);
    if (!entry) {
      entry = {
        name: r.bowler,
        legalBalls: 0,
        overs: '0.0',
        runsConceded: 0,
        wickets: 0,
        economy: 0,
        wides: 0,
        noBalls: 0,
      };
      map.set(r.bowler, entry);
    }

    if (r.is_legal) entry.legalBalls += 1;
    if (r.extra_type === 'bye' || r.extra_type === 'leg_bye') {
      // not charged to bowler
    } else {
      entry.runsConceded += Number(r.runs) + Number(r.extras);
    }
    if (r.extra_type === 'wide') entry.wides += 1;
    if (r.extra_type === 'no_ball') entry.noBalls += 1;
    if (r.is_wicket && r.extra_type !== 'bye' && r.extra_type !== 'leg_bye') {
      entry.wickets += 1;
    }
  }

  return Array.from(map.values()).map((b) => ({
    ...b,
    overs: formatOvers(b.legalBalls),
    economy: calculateRunRate(b.runsConceded, b.legalBalls),
  }));
}

export async function getMatchDetail(db: DbInstance, matchId: string, simIntervalMs: number) {
  const summary = await getMatchSummary(db, matchId, simIntervalMs);
  if (!summary) return null;

  const stateRes = await db.query<MatchStateRow>('SELECT * FROM match_state WHERE match_id = $1', [
    matchId,
  ]);
  const state = stateRes.rows[0];
  const battingStats = await getInningsBattingStats(db, matchId, summary.currentInnings);
  const bowlingStats = await getInningsBowlingStats(db, matchId, summary.currentInnings);

  const currentBatters = battingStats.filter(
    (b) => b.name === state.striker || b.name === state.non_striker
  );
  currentBatters.sort((a, b) => (a.onStrike === b.onStrike ? 0 : a.onStrike ? -1 : 1));

  const currentBowler = bowlingStats.find((b) => b.name === state.current_bowler) ?? {
    name: state.current_bowler,
    legalBalls: 0,
    overs: '0.0',
    runsConceded: 0,
    wickets: 0,
    economy: 0,
    wides: 0,
    noBalls: 0,
  };

  const recentRes = await db.query<BallRow & { commentary: string | null }>(
    `
      SELECT b.*, c.text AS commentary
      FROM balls b
      LEFT JOIN commentary c ON c.ball_id = b.id
      WHERE b.match_id = $1
      ORDER BY b.seq DESC
      LIMIT 30
    `,
    [matchId]
  );

  const recentBalls = recentRes.rows.map(mapBallRow);
  const lastSix = [...recentBalls].slice(0, 6).reverse();

  const currentOverRes = await db.query<BallRow & { commentary: string | null }>(
    `
      SELECT b.*, c.text AS commentary
      FROM balls b
      LEFT JOIN commentary c ON c.ball_id = b.id
      WHERE b.match_id = $1 AND b.innings = $2 AND b.over_number = $3
      ORDER BY b.seq ASC
    `,
    [matchId, summary.currentInnings, summary.currentOverNumber]
  );

  return {
    match: summary,
    currentBatters,
    currentBowler,
    battingCard: battingStats,
    bowlingCard: bowlingStats,
    lastSix,
    currentOver: currentOverRes.rows.map(mapBallRow),
    recentBalls,
  };
}

export interface GroundedAnswerResult {
  supported: boolean;
  answer: string;
  facts: Record<string, unknown>;
}

/**
 * Queries PostgreSQL directly for verified match facts matching the user's question.
 * Returns `supported: false` when the question asks for something outside match data
 * or when there isn't enough persisted data yet.
 */
export async function extractGroundedFacts(
  db: DbInstance,
  matchId: string,
  question: string,
  simIntervalMs: number
): Promise<GroundedAnswerResult> {
  const q = question.trim().toLowerCase();
  const summary = await getMatchSummary(db, matchId, simIntervalMs);
  if (!summary) {
    return { supported: false, answer: 'I do not have enough match data for that match.', facts: {} };
  }

  const totalBallsRes = await db.query<{ cnt: string | number }>(
    'SELECT COUNT(*) AS cnt FROM balls WHERE match_id = $1',
    [matchId]
  );
  if (Number(totalBallsRes.rows[0]?.cnt ?? 0) === 0) {
    return {
      supported: false,
      answer: 'I do not have enough match data yet because no deliveries have been bowled.',
      facts: { matchId, deliveriesBowled: 0 },
    };
  }

  // 1. Last delivery / previous ball
  if (
    /last\s+(ball|delivery)|previous\s+(ball|delivery)|what\s+just\s+happened|latest\s+(ball|delivery)/.test(q)
  ) {
    const lastRes = await db.query<BallRow>(
      'SELECT * FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1',
      [matchId]
    );
    const last = lastRes.rows[0];
    if (!last) {
      return { supported: false, answer: 'I do not have enough match data for the last delivery.', facts: {} };
    }
    const facts = {
      type: 'last_delivery',
      seq: Number(last.seq),
      innings: Number(last.innings),
      over: Number(last.over_number),
      ball: Number(last.ball_number),
      batter: last.batter,
      bowler: last.bowler,
      runs: Number(last.runs),
      extras: Number(last.extras),
      extraType: last.extra_type,
      totalRuns: Number(last.total_runs),
      isWicket: Boolean(last.is_wicket),
      dismissalType: last.dismissal_type,
    };
    const event = last.is_wicket
      ? `WICKET (${last.dismissal_type ?? 'out'})`
      : last.extra_type
        ? `${Number(last.total_runs)} run(s) (${last.extra_type.replace('_', ' ')})`
        : `${Number(last.runs)} run(s)`;
    return {
      supported: true,
      answer: `On the last delivery (over ${last.over_number}.${last.ball_number}), ${last.bowler} bowled to ${last.batter}: ${event}.`,
      facts,
    };
  }

  // 2. Runs in previous over / last over
  if (/(previous|last|completed)\s+over/.test(q)) {
    const completedRes = await db.query<{ innings: number; over_number: number }>(
      `
        SELECT innings, over_number
        FROM balls
        WHERE match_id = $1 AND is_legal = TRUE
        GROUP BY innings, over_number
        HAVING COUNT(*) >= 6
        ORDER BY innings DESC, over_number DESC
        LIMIT 1
      `,
      [matchId]
    );
    const completedOver = completedRes.rows[0];

    if (!completedOver) {
      return {
        supported: false,
        answer: 'I do not have enough match data yet because no over has been completed.',
        facts: { type: 'previous_over', completedOvers: 0 },
      };
    }

    const exactRes = await db.query<{
      total_runs: string | number;
      wickets: string | number;
      deliveries: string | number;
    }>(
      `
        SELECT COALESCE(SUM(total_runs), 0) AS total_runs,
               COALESCE(COUNT(*) FILTER (WHERE is_wicket), 0) AS wickets,
               COUNT(*) AS deliveries
        FROM balls
        WHERE match_id = $1 AND innings = $2 AND over_number = $3
      `,
      [matchId, completedOver.innings, completedOver.over_number]
    );
    const exactOver = exactRes.rows[0];
    const totalRuns = Number(exactOver.total_runs);
    const wickets = Number(exactOver.wickets);
    const deliveries = Number(exactOver.deliveries);

    const facts = {
      type: 'previous_over',
      innings: Number(completedOver.innings),
      overNumber: Number(completedOver.over_number),
      displayOver: Number(completedOver.over_number) + 1,
      totalRuns,
      wickets,
      deliveries,
    };
    return {
      supported: true,
      answer: `In the previous completed over (over ${Number(completedOver.over_number) + 1} of innings ${completedOver.innings}), ${totalRuns} runs were scored with ${wickets} wicket(s).`,
      facts,
    };
  }

  // 3. Top scorer / highest run scorer
  if (/top\s*scorer|highest\s*(run|scorer)|most\s*runs|leading\s*scorer/.test(q)) {
    const res = await db.query<{
      name: string;
      runs: string | number;
      balls: string | number;
      fours: string | number;
      sixes: string | number;
    }>(
      `
        SELECT batter AS name,
               COALESCE(SUM(runs), 0) AS runs,
               COUNT(*) FILTER (WHERE extra_type IS DISTINCT FROM 'wide') AS balls,
               COUNT(*) FILTER (WHERE runs = 4) AS fours,
               COUNT(*) FILTER (WHERE runs = 6) AS sixes
        FROM balls
        WHERE match_id = $1 AND innings = $2
        GROUP BY batter
        ORDER BY runs DESC, balls ASC
        LIMIT 1
      `,
      [matchId, summary.currentInnings]
    );
    const raw = res.rows[0];
    if (!raw) {
      return { supported: false, answer: 'I do not have enough batting data yet to identify a top scorer.', facts: {} };
    }
    const row = {
      name: raw.name,
      runs: Number(raw.runs),
      balls: Number(raw.balls),
      fours: Number(raw.fours),
      sixes: Number(raw.sixes),
    };
    return {
      supported: true,
      answer: `The top scorer in the current innings for ${summary.battingTeam} is ${row.name} with ${row.runs} run${row.runs === 1 ? '' : 's'} off ${row.balls} ball${row.balls === 1 ? '' : 's'} (${row.fours} four${row.fours === 1 ? '' : 's'}, ${row.sixes} six${row.sixes === 1 ? '' : 'es'}).`,
      facts: { type: 'top_scorer', battingTeam: summary.battingTeam, innings: summary.currentInnings, ...row },
    };
  }

  // 4. Most wickets / top bowler
  if (/most\s*wickets|top\s*bowler|best\s*bowler|leading\s*wicket/.test(q)) {
    const res = await db.query<{
      name: string;
      wickets: string | number;
      runs_conceded: string | number;
      legal_balls: string | number;
    }>(
      `
        SELECT bowler AS name,
               COUNT(*) FILTER (WHERE is_wicket AND (extra_type IS NULL OR extra_type NOT IN ('bye', 'leg_bye'))) AS wickets,
               COALESCE(SUM(CASE WHEN extra_type IN ('bye', 'leg_bye') THEN 0 ELSE total_runs END), 0) AS runs_conceded,
               COUNT(*) FILTER (WHERE is_legal) AS legal_balls
        FROM balls
        WHERE match_id = $1 AND innings = $2
        GROUP BY bowler
        ORDER BY wickets DESC, runs_conceded ASC
        LIMIT 1
      `,
      [matchId, summary.currentInnings]
    );
    const raw = res.rows[0];
    const wickets = Number(raw?.wickets ?? 0);
    if (!raw || wickets === 0) {
      return {
        supported: true,
        answer: `No wickets have fallen yet in the current innings of ${summary.battingTeam}.`,
        facts: { type: 'most_wickets', innings: summary.currentInnings, wicketsFallen: 0 },
      };
    }

    const runsConceded = Number(raw.runs_conceded);
    const legalBalls = Number(raw.legal_balls);
    return {
      supported: true,
      answer: `${raw.name} has taken the most wickets in the current innings with ${wickets} wicket(s) for ${runsConceded} runs in ${formatOvers(legalBalls)} overs.`,
      facts: {
        type: 'most_wickets',
        bowlingTeam: summary.bowlingTeam,
        innings: summary.currentInnings,
        bowler: raw.name,
        wickets,
        runsConceded,
        overs: formatOvers(legalBalls),
      },
    };
  }

  // 5. Who is currently batting / at the crease
  if (/currently\s*batting|who\s*is\s*batting|at\s*the\s*crease|current\s*batters?|on\s*strike/.test(q)) {
    const stateRes = await db.query<{ striker: string; non_striker: string; current_bowler: string }>(
      'SELECT striker, non_striker, current_bowler FROM match_state WHERE match_id = $1',
      [matchId]
    );
    const state = stateRes.rows[0];
    if (!state) {
      return { supported: false, answer: 'I do not have enough match data for the current batters.', facts: {} };
    }
    const battingStats = await getInningsBattingStats(db, matchId, summary.currentInnings);
    const s = battingStats.find((b) => b.name === state.striker);
    const ns = battingStats.find((b) => b.name === state.non_striker);
    const sRuns = s ? `${s.runs} (${s.balls})` : '0 (0)';
    const nsRuns = ns ? `${ns.runs} (${ns.balls})` : '0 (0)';
    return {
      supported: true,
      answer: `${state.striker} is on strike with ${sRuns} runs, paired with ${state.non_striker} on ${nsRuns} runs for ${summary.battingTeam}.`,
      facts: {
        type: 'currently_batting',
        battingTeam: summary.battingTeam,
        striker: { name: state.striker, runs: s?.runs ?? 0, balls: s?.balls ?? 0 },
        nonStriker: { name: state.non_striker, runs: ns?.runs ?? 0, balls: ns?.balls ?? 0 },
        currentBowler: state.current_bowler,
      },
    };
  }

  // 6. Specific batter runs ("How many runs has <name> scored?")
  const allBattersRes = await db.query<{ batter: string }>(
    'SELECT DISTINCT batter FROM balls WHERE match_id = $1',
    [matchId]
  );
  const matchedBatter = allBattersRes.rows.find((b) => {
    const full = b.batter.toLowerCase();
    const parts = full.split(/[\s.]+/).filter((p) => p.length > 2);
    return q.includes(full) || parts.some((p) => q.includes(p));
  });
  if (matchedBatter && /(runs?|score|scored|batting|stat)/.test(q)) {
    const res = await db.query<{
      runs: string | number;
      balls: string | number;
      fours: string | number;
      sixes: string | number;
    }>(
      `
        SELECT COALESCE(SUM(runs), 0) AS runs,
               COUNT(*) FILTER (WHERE extra_type IS DISTINCT FROM 'wide') AS balls,
               COUNT(*) FILTER (WHERE runs = 4) AS fours,
               COUNT(*) FILTER (WHERE runs = 6) AS sixes
        FROM balls
        WHERE match_id = $1 AND batter = $2
      `,
      [matchId, matchedBatter.batter]
    );
    const raw = res.rows[0];
    const row = {
      runs: Number(raw?.runs ?? 0),
      balls: Number(raw?.balls ?? 0),
      fours: Number(raw?.fours ?? 0),
      sixes: Number(raw?.sixes ?? 0),
    };
    return {
      supported: true,
      answer: `${matchedBatter.batter} has scored ${row.runs} run${row.runs === 1 ? '' : 's'} off ${row.balls} ball${row.balls === 1 ? '' : 's'} (${row.fours} four${row.fours === 1 ? '' : 's'}, ${row.sixes} six${row.sixes === 1 ? '' : 'es'}) in this match.`,
      facts: { type: 'batter_runs', batter: matchedBatter.batter, ...row },
    };
  }

  // 7. How many wickets have fallen?
  if (/how\s*many\s*wickets|wickets?\s*(fallen|down|lost)|total\s*wickets/.test(q)) {
    return {
      supported: true,
      answer: `${summary.wickets} wicket(s) have fallen for ${summary.battingTeam} in the current innings (${summary.runs}/${summary.wickets} in ${summary.overs} overs).`,
      facts: {
        type: 'wickets_fallen',
        battingTeam: summary.battingTeam,
        innings: summary.currentInnings,
        wickets: summary.wickets,
        runs: summary.runs,
        overs: summary.overs,
      },
    };
  }

  // 8. Current run rate
  if (/run\s*rate|current\s*rr|scoring\s*rate/.test(q)) {
    return {
      supported: true,
      answer: `The current run rate for ${summary.battingTeam} is ${summary.runRate.toFixed(2)} runs per over (${summary.runs}/${summary.wickets} in ${summary.overs} overs).`,
      facts: {
        type: 'run_rate',
        battingTeam: summary.battingTeam,
        runRate: summary.runRate,
        runs: summary.runs,
        overs: summary.overs,
      },
    };
  }

  // 9. Current score
  if (/current\s*score|what('?s|\s+is)\s+the\s+score|match\s*score|score\s*now|who\s*is\s*playing/.test(q)) {
    const targetNote = summary.target ? ` Target: ${summary.target}.` : '';
    return {
      supported: true,
      answer: `${summary.battingTeam} are ${summary.runs}/${summary.wickets} in ${summary.overs} overs against ${summary.bowlingTeam} (run rate ${summary.runRate.toFixed(2)}).${targetNote}`,
      facts: {
        type: 'current_score',
        teamA: summary.teamA,
        teamB: summary.teamB,
        battingTeam: summary.battingTeam,
        bowlingTeam: summary.bowlingTeam,
        runs: summary.runs,
        wickets: summary.wickets,
        overs: summary.overs,
        runRate: summary.runRate,
        target: summary.target,
      },
    };
  }

  // Unsupported question: refuse clearly instead of hallucinating
  return {
    supported: false,
    answer:
      "I do not have enough match data to answer that question. Try asking about the current score, run rate, wickets fallen, top scorer, current batters, most wickets, a batter's runs, the previous over, or the last delivery.",
    facts: { type: 'unsupported' },
  };
}
