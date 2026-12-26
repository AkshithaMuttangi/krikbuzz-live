import type { DeliveryOutcome, PredictionBucket } from './types.js';

export const TEAM_A = 'Mumbai Strikers';
export const TEAM_B = 'Bengaluru Titans';

export const TEAM_ROSTERS: Record<string, string[]> = {
  [TEAM_A]: [
    'R. Sharma',
    'I. Verma',
    'S. Yadav',
    'H. Gill',
    'T. Patel',
    'K. Nair',
    'D. Jadeja',
    'A. Khan',
    'J. Bumrah',
    'V. Rao',
    'M. Siraj',
  ],
  [TEAM_B]: [
    'V. Kohli',
    'F. Maxwell',
    'R. Padikkal',
    'S. Samson',
    'D. Karthik',
    'C. Green',
    'W. Hasaranga',
    'H. Patel',
    'M. Starc',
    'A. Deep',
    'Y. Chahal',
  ],
};

export const DISMISSAL_TYPES = [
  'caught',
  'bowled',
  'lbw',
  'caught behind',
  'run out',
] as const;

export const ALLOWED_BUCKETS: readonly PredictionBucket[] = ['0-5', '6-10', '11+'] as const;

export function isValidBucket(value: unknown): value is PredictionBucket {
  return typeof value === 'string' && (ALLOWED_BUCKETS as readonly string[]).includes(value);
}

/** Formats legal balls into cricket over notation (e.g. 14 -> "2.2"). */
export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  const completed = Math.floor(safe / 6);
  const rem = safe % 6;
  return `${completed}.${rem}`;
}

/** Returns zero-based current over index from legal balls (e.g. 0..5 -> 0, 6..11 -> 1). */
export function getCurrentOverIndex(legalBalls: number): number {
  return Math.floor(Math.max(0, legalBalls) / 6);
}

/** Run rate = total runs / legal overs (rounded to 2 decimals). */
export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  const overs = legalBalls / 6;
  return Number((runs / overs).toFixed(2));
}

/** Strike rate = (runs / balls faced) * 100. */
export function calculateStrikeRate(runs: number, balls: number): number {
  if (balls <= 0) return 0;
  return Number(((runs / balls) * 100).toFixed(1));
}

/** Maps total runs scored in an over to its prediction bucket. */
export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/**
 * Scores a prediction against actual runs in the over:
 * - Exact bucket = 10 points
 * - Adjacent bucket = 3 points
 * - Otherwise = 0 points
 */
export function scorePrediction(predicted: PredictionBucket, actualRuns: number): number {
  const actualBucket = bucketForRuns(actualRuns);
  if (predicted === actualBucket) return 10;

  const predIdx = ALLOWED_BUCKETS.indexOf(predicted);
  const actIdx = ALLOWED_BUCKETS.indexOf(actualBucket);
  if (Math.abs(predIdx - actIdx) === 1) return 3;
  return 0;
}

/** Returns display innings (1 or 2) and cycle number (1, 2, ...) from monotonic innings integer. */
export function getInningsCycleInfo(monotonicInnings: number): {
  displayInnings: number;
  cycle: number;
} {
  const safe = Math.max(1, monotonicInnings);
  return {
    displayInnings: ((safe - 1) % 2) + 1,
    cycle: Math.floor((safe - 1) / 2) + 1,
  };
}

/** Picks a realistic T20-style ball outcome with optional deterministic override for testing/admin. */
export function rollDeliveryOutcome(forceOutcome?: string): DeliveryOutcome {
  if (forceOutcome) {
    switch (forceOutcome) {
      case 'dot':
        return { runs: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: false, isLegal: true, dismissalType: null };
      case '1':
        return { runs: 1, extras: 0, extraType: null, totalRuns: 1, isWicket: false, isLegal: true, dismissalType: null };
      case '2':
        return { runs: 2, extras: 0, extraType: null, totalRuns: 2, isWicket: false, isLegal: true, dismissalType: null };
      case '3':
        return { runs: 3, extras: 0, extraType: null, totalRuns: 3, isWicket: false, isLegal: true, dismissalType: null };
      case '4':
        return { runs: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, isLegal: true, dismissalType: null };
      case '6':
        return { runs: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, isLegal: true, dismissalType: null };
      case 'wicket':
        return { runs: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: true, isLegal: true, dismissalType: 'caught' };
      case 'wide':
        return { runs: 0, extras: 1, extraType: 'wide', totalRuns: 1, isWicket: false, isLegal: false, dismissalType: null };
      case 'no_ball':
        return { runs: 1, extras: 1, extraType: 'no_ball', totalRuns: 2, isWicket: false, isLegal: false, dismissalType: null };
      case 'bye':
        return { runs: 0, extras: 1, extraType: 'bye', totalRuns: 1, isWicket: false, isLegal: true, dismissalType: null };
      case 'leg_bye':
        return { runs: 0, extras: 1, extraType: 'leg_bye', totalRuns: 1, isWicket: false, isLegal: true, dismissalType: null };
      default:
        break;
    }
  }

  const r = Math.random();
  if (r < 0.27) {
    return { runs: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: false, isLegal: true, dismissalType: null };
  }
  if (r < 0.56) {
    return { runs: 1, extras: 0, extraType: null, totalRuns: 1, isWicket: false, isLegal: true, dismissalType: null };
  }
  if (r < 0.68) {
    return { runs: 2, extras: 0, extraType: null, totalRuns: 2, isWicket: false, isLegal: true, dismissalType: null };
  }
  if (r < 0.71) {
    return { runs: 3, extras: 0, extraType: null, totalRuns: 3, isWicket: false, isLegal: true, dismissalType: null };
  }
  if (r < 0.82) {
    return { runs: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, isLegal: true, dismissalType: null };
  }
  if (r < 0.88) {
    return { runs: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, isLegal: true, dismissalType: null };
  }
  if (r < 0.935) {
    const dismissal = DISMISSAL_TYPES[Math.floor(Math.random() * DISMISSAL_TYPES.length)];
    return { runs: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: true, isLegal: true, dismissalType: dismissal };
  }
  if (r < 0.96) {
    return { runs: 0, extras: 1, extraType: 'wide', totalRuns: 1, isWicket: false, isLegal: false, dismissalType: null };
  }
  if (r < 0.978) {
    const batRuns = Math.random() < 0.25 ? 4 : Math.random() < 0.5 ? 1 : 0;
    return { runs: batRuns, extras: 1, extraType: 'no_ball', totalRuns: batRuns + 1, isWicket: false, isLegal: false, dismissalType: null };
  }
  if (r < 0.989) {
    const byes = Math.random() < 0.35 ? 2 : 1;
    return { runs: 0, extras: byes, extraType: 'bye', totalRuns: byes, isWicket: false, isLegal: true, dismissalType: null };
  }
  const legByes = Math.random() < 0.3 ? 2 : 1;
  return { runs: 0, extras: legByes, extraType: 'leg_bye', totalRuns: legByes, isWicket: false, isLegal: true, dismissalType: null };
}

export function getBowlingAttack(team: string): string[] {
  const roster = TEAM_ROSTERS[team] ?? TEAM_ROSTERS[TEAM_B];
  // Use last 5 players as primary bowling attack
  return roster.slice(-5);
}

export function getBattingOrder(team: string): string[] {
  return TEAM_ROSTERS[team] ?? TEAM_ROSTERS[TEAM_A];
}
