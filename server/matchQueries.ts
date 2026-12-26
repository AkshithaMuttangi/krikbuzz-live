import type { DbInstance } from './db.js';
import { calculateRunRate, calculateStrikeRate, formatOvers, getCurrentOverIndex, getInningsCycleInfo } from './cricketRules.js';
import type { BallApiItem, BallRow, BatterStats, BowlerStats, MatchRow, MatchStateRow, MatchSummary } from './types.js';

export function mapBallRow(row: BallRow & { commentary?: string | null }): BallApiItem {
  return {
    id: row.id,
    seq: row.seq,
    matchId: row.match_id,
    innings: row.innings,
    over: row.over_number,
    ball: row.ball_number,
    runs: row.runs,
    extras: row.extras,
    extraType: row.extra_type,
    totalRuns: row.total_runs,
    isWicket: Boolean(row.is_wicket),
    isLegal: Boolean(row.is_legal),
    batter: row.batter,
    bowler: row.bowler,
    dismissalType: row.dismissal_type,
    commentary: row.commentary ?? null,
    createdAt: row.created_at,
  };
}

export function getMatchSummary(
  db: DbInstance,
  matchId: string,
  simIntervalMs: number
): MatchSummary | null {
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as MatchRow | undefined;
  if (!match) return null;

  const state = db.prepare('SELECT * FROM match_state WHERE match_id = ?').get(matchId) as MatchStateRow | undefined;
  const maxSeqRow = db
    .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = ?')
    .get(matchId) as { max_seq: number };

  const { displayInnings, cycle } = getInningsCycleInfo(match.current_innings);
  const inningsOneSummary =
    state && state.innings_one_runs !== null && state.innings_one_team
      ? {
          team: state.innings_one_team,
          runs: state.innings_one_runs,
          wickets: state.innings_one_wickets ?? 0,
          overs: formatOvers(state.innings_one_legal_balls ?? 0),
        }
      : null;

  return {
    id: match.id,
    teamA: match.team_a,
    teamB: match.team_b,
    status: match.status,
    currentInnings: match.current_innings,
    displayInnings,
    cycle,
    battingTeam: match.batting_team,
    bowlingTeam: match.bowling_team,
    runs: match.runs,
    wickets: match.wickets,
    legalBalls: match.legal_balls,
    overs: formatOvers(match.legal_balls),
    currentOverNumber: getCurrentOverIndex(match.legal_balls),
    runRate: calculateRunRate(match.runs, match.legal_balls),
    oversPerInnings: state?.overs_per_innings ?? 6,
    target: state?.target ?? null,
    inningsOneSummary,
    lastResult: state?.last_result ?? null,
    lastSeq: maxSeqRow.max_seq,
    paused: Boolean(state?.paused),
    simIntervalMs,
    createdAt: match.created_at,
  };
}

export function getInningsBattingStats(db: DbInstance, matchId: string, innings: number): BatterStats[] {
  const state = db.prepare('SELECT striker, non_striker FROM match_state WHERE match_id = ?').get(matchId) as
    | { striker: string; non_striker: string }
    | undefined;

  const rows = db
    .prepare(`
      SELECT batter, runs, extra_type, is_wicket, dismissal_type
      FROM balls
      WHERE match_id = ? AND innings = ?
      ORDER BY seq ASC
    `)
    .all(matchId, innings) as Array<{
    batter: string;
    runs: number;
    extra_type: string | null;
    is_wicket: number;
    dismissal_type: string | null;
  }>;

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

  for (const r of rows) {
    const entry = ensure(r.batter);
    // Wides do not count as balls faced by batter
    if (r.extra_type !== 'wide') {
      entry.balls += 1;
    }
    entry.runs += r.runs;
    if (r.runs === 4) entry.fours += 1;
    if (r.runs === 6) entry.sixes += 1;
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

export function getInningsBowlingStats(db: DbInstance, matchId: string, innings: number): BowlerStats[] {
  const rows = db
    .prepare(`
      SELECT bowler, runs, extras, extra_type, is_wicket, is_legal
      FROM balls
      WHERE match_id = ? AND innings = ?
      ORDER BY seq ASC
    `)
    .all(matchId, innings) as Array<{
    bowler: string;
    runs: number;
    extras: number;
    extra_type: string | null;
    is_wicket: number;
    is_legal: number;
  }>;

  const map = new Map<string, BowlerStats>();

  for (const r of rows) {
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
    // Byes and leg-byes are NOT charged to the bowler
    if (r.extra_type === 'bye' || r.extra_type === 'leg_bye') {
      // no runs charged to bowler
    } else {
      entry.runsConceded += r.runs + r.extras;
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

export function getMatchDetail(db: DbInstance, matchId: string, simIntervalMs: number) {
  const summary = getMatchSummary(db, matchId, simIntervalMs);
  if (!summary) return null;

  const state = db.prepare('SELECT * FROM match_state WHERE match_id = ?').get(matchId) as MatchStateRow;
  const battingStats = getInningsBattingStats(db, matchId, summary.currentInnings);
  const bowlingStats = getInningsBowlingStats(db, matchId, summary.currentInnings);

  const currentBatters = battingStats.filter(
    (b) => b.name === state.striker || b.name === state.non_striker
  );
  // Ensure striker is first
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

  const recentRows = db
    .prepare(`
      SELECT b.*, c.text AS commentary
      FROM balls b
      LEFT JOIN commentary c ON c.ball_id = b.id
      WHERE b.match_id = ?
      ORDER BY b.seq DESC
      LIMIT 30
    `)
    .all(matchId) as Array<BallRow & { commentary: string | null }>;

  const recentBalls = recentRows.map(mapBallRow);
  const lastSix = [...recentBalls].slice(0, 6).reverse();

  const currentOverRows = db
    .prepare(`
      SELECT b.*, c.text AS commentary
      FROM balls b
      LEFT JOIN commentary c ON c.ball_id = b.id
      WHERE b.match_id = ? AND b.innings = ? AND b.over_number = ?
      ORDER BY b.seq ASC
    `)
    .all(matchId, summary.currentInnings, summary.currentOverNumber) as Array<
    BallRow & { commentary: string | null }
  >;

  return {
    match: summary,
    currentBatters,
    currentBowler,
    battingCard: battingStats,
    bowlingCard: bowlingStats,
    lastSix,
    currentOver: currentOverRows.map(mapBallRow),
    recentBalls,
  };
}

export interface GroundedAnswerResult {
  supported: boolean;
  answer: string;
  facts: Record<string, unknown>;
}

/**
 * Queries SQLite directly for verified match facts matching the user's question.
 * Returns `supported: false` when the question asks for something outside match data
 * or when there isn't enough persisted data yet.
 */
export function extractGroundedFacts(
  db: DbInstance,
  matchId: string,
  question: string,
  simIntervalMs: number
): GroundedAnswerResult {
  const q = question.trim().toLowerCase();
  const summary = getMatchSummary(db, matchId, simIntervalMs);
  if (!summary) {
    return { supported: false, answer: 'I do not have enough match data for that match.', facts: {} };
  }

  const totalBallsRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM balls WHERE match_id = ?')
    .get(matchId) as { cnt: number };

  if (totalBallsRow.cnt === 0) {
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
    const last = db
      .prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT 1')
      .get(matchId) as BallRow | undefined;
    if (!last) {
      return { supported: false, answer: 'I do not have enough match data for the last delivery.', facts: {} };
    }
    const facts = {
      type: 'last_delivery',
      seq: last.seq,
      innings: last.innings,
      over: last.over_number,
      ball: last.ball_number,
      batter: last.batter,
      bowler: last.bowler,
      runs: last.runs,
      extras: last.extras,
      extraType: last.extra_type,
      totalRuns: last.total_runs,
      isWicket: Boolean(last.is_wicket),
      dismissalType: last.dismissal_type,
    };
    const event = last.is_wicket
      ? `WICKET (${last.dismissal_type ?? 'out'})`
      : last.extra_type
        ? `${last.total_runs} run(s) (${last.extra_type.replace('_', ' ')})`
        : `${last.runs} run(s)`;
    return {
      supported: true,
      answer: `On the last delivery (over ${last.over_number}.${last.ball_number}), ${last.bowler} bowled to ${last.batter}: ${event}.`,
      facts,
    };
  }

  // 2. Runs in previous over / last over
  if (/(previous|last|completed)\s+over/.test(q)) {
    const completedOver = db
      .prepare(`
        SELECT innings, over_number, SUM(total_runs) AS total_runs,
               SUM(is_wicket) AS wickets, COUNT(*) AS deliveries
        FROM balls
        WHERE match_id = ? AND is_legal = 1
        GROUP BY innings, over_number
        HAVING COUNT(*) >= 6
        ORDER BY innings DESC, over_number DESC
        LIMIT 1
      `)
      .get(matchId) as { innings: number; over_number: number; total_runs: number; wickets: number } | undefined;

    if (!completedOver) {
      return {
        supported: false,
        answer: 'I do not have enough match data yet because no over has been completed.',
        facts: { type: 'previous_over', completedOvers: 0 },
      };
    }

    // Re-sum including extras/illegal deliveries in that exact over!
    const exactOver = db
      .prepare(`
        SELECT COALESCE(SUM(total_runs), 0) AS total_runs,
               COALESCE(SUM(is_wicket), 0) AS wickets,
               COUNT(*) AS deliveries
        FROM balls
        WHERE match_id = ? AND innings = ? AND over_number = ?
      `)
      .get(matchId, completedOver.innings, completedOver.over_number) as {
      total_runs: number;
      wickets: number;
      deliveries: number;
    };

    const facts = {
      type: 'previous_over',
      innings: completedOver.innings,
      overNumber: completedOver.over_number,
      displayOver: completedOver.over_number + 1,
      totalRuns: exactOver.total_runs,
      wickets: exactOver.wickets,
      deliveries: exactOver.deliveries,
    };
    return {
      supported: true,
      answer: `In the previous completed over (over ${completedOver.over_number + 1} of innings ${completedOver.innings}), ${exactOver.total_runs} runs were scored with ${exactOver.wickets} wicket(s).`,
      facts,
    };
  }

  // 3. Top scorer / highest run scorer
  if (/top\s*scorer|highest\s*(run|scorer)|most\s*runs|leading\s*scorer/.test(q)) {
    const row = db
      .prepare(`
        SELECT batter AS name,
               SUM(runs) AS runs,
               SUM(CASE WHEN extra_type != 'wide' OR extra_type IS NULL THEN 1 ELSE 0 END) AS balls,
               SUM(CASE WHEN runs = 4 THEN 1 ELSE 0 END) AS fours,
               SUM(CASE WHEN runs = 6 THEN 1 ELSE 0 END) AS sixes
        FROM balls
        WHERE match_id = ? AND innings = ?
        GROUP BY batter
        ORDER BY runs DESC, balls ASC
        LIMIT 1
      `)
      .get(matchId, summary.currentInnings) as {
      name: string;
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
    } | undefined;

    if (!row) {
      return { supported: false, answer: 'I do not have enough batting data yet to identify a top scorer.', facts: {} };
    }
    return {
      supported: true,
      answer: `The top scorer in the current innings for ${summary.battingTeam} is ${row.name} with ${row.runs} run${row.runs === 1 ? '' : 's'} off ${row.balls} ball${row.balls === 1 ? '' : 's'} (${row.fours} four${row.fours === 1 ? '' : 's'}, ${row.sixes} six${row.sixes === 1 ? '' : 'es'}).`,
      facts: { type: 'top_scorer', battingTeam: summary.battingTeam, innings: summary.currentInnings, ...row },
    };
  }

  // 4. Most wickets / top bowler
  if (/most\s*wickets|top\s*bowler|best\s*bowler|leading\s*wicket/.test(q)) {
    const row = db
      .prepare(`
        SELECT bowler AS name,
               SUM(CASE WHEN is_wicket = 1 AND (extra_type IS NULL OR extra_type NOT IN ('bye', 'leg_bye')) THEN 1 ELSE 0 END) AS wickets,
               SUM(CASE WHEN extra_type IN ('bye', 'leg_bye') THEN 0 ELSE total_runs END) AS runs_conceded,
               SUM(is_legal) AS legal_balls
        FROM balls
        WHERE match_id = ? AND innings = ?
        GROUP BY bowler
        ORDER BY wickets DESC, runs_conceded ASC
        LIMIT 1
      `)
      .get(matchId, summary.currentInnings) as {
      name: string;
      wickets: number;
      runs_conceded: number;
      legal_balls: number;
    } | undefined;

    if (!row || row.wickets === 0) {
      return {
        supported: true,
        answer: `No wickets have fallen yet in the current innings of ${summary.battingTeam}.`,
        facts: { type: 'most_wickets', innings: summary.currentInnings, wicketsFallen: 0 },
      };
    }

    return {
      supported: true,
      answer: `${row.name} has taken the most wickets in the current innings with ${row.wickets} wicket(s) for ${row.runs_conceded} runs in ${formatOvers(row.legal_balls)} overs.`,
      facts: {
        type: 'most_wickets',
        bowlingTeam: summary.bowlingTeam,
        innings: summary.currentInnings,
        bowler: row.name,
        wickets: row.wickets,
        runsConceded: row.runs_conceded,
        overs: formatOvers(row.legal_balls),
      },
    };
  }

  // 5. Who is currently batting / at the crease
  if (/currently\s*batting|who\s*is\s*batting|at\s*the\s*crease|current\s*batters?|on\s*strike/.test(q)) {
    const state = db
      .prepare('SELECT striker, non_striker, current_bowler FROM match_state WHERE match_id = ?')
      .get(matchId) as { striker: string; non_striker: string; current_bowler: string } | undefined;
    if (!state) {
      return { supported: false, answer: 'I do not have enough match data for the current batters.', facts: {} };
    }
    const battingStats = getInningsBattingStats(db, matchId, summary.currentInnings);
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
  const allBatters = db
    .prepare('SELECT DISTINCT batter FROM balls WHERE match_id = ?')
    .all(matchId) as Array<{ batter: string }>;
  const matchedBatter = allBatters.find((b) => {
    const full = b.batter.toLowerCase();
    const parts = full.split(/[\s.]+/).filter((p) => p.length > 2);
    return q.includes(full) || parts.some((p) => q.includes(p));
  });
  if (matchedBatter && /(runs?|score|scored|batting|stat)/.test(q)) {
    const row = db
      .prepare(`
        SELECT SUM(runs) AS runs,
               SUM(CASE WHEN extra_type != 'wide' OR extra_type IS NULL THEN 1 ELSE 0 END) AS balls,
               SUM(CASE WHEN runs = 4 THEN 1 ELSE 0 END) AS fours,
               SUM(CASE WHEN runs = 6 THEN 1 ELSE 0 END) AS sixes
        FROM balls
        WHERE match_id = ? AND batter = ?
      `)
      .get(matchId, matchedBatter.batter) as { runs: number; balls: number; fours: number; sixes: number };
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
      'I do not have enough match data to answer that question. Try asking about the current score, run rate, wickets fallen, top scorer, current batters, most wickets, a batter\'s runs, the previous over, or the last delivery.',
    facts: { type: 'unsupported' },
  };
}
