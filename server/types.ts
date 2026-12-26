export type UserRole = 'fan' | 'admin';

export type ExtraType = 'wide' | 'no_ball' | 'bye' | 'leg_bye' | null;

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  created_at: string | Date;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface MatchRow {
  id: string;
  team_a: string;
  team_b: string;
  status: string;
  current_innings: number;
  batting_team: string;
  bowling_team: string;
  runs: number;
  wickets: number;
  legal_balls: number;
  created_at: string | Date;
}

export interface MatchStateRow {
  match_id: string;
  striker: string;
  non_striker: string;
  current_bowler: string;
  next_batter_index: number;
  bowler_index: number;
  target: number | null;
  innings_one_runs: number | null;
  innings_one_wickets: number | null;
  innings_one_legal_balls: number | null;
  innings_one_team: string | null;
  overs_per_innings: number;
  last_result: string | null;
  paused: boolean;
  updated_at: string | Date;
}

export interface BallRow {
  id: string;
  match_id: string;
  seq: number;
  innings: number;
  over_number: number;
  ball_number: number;
  runs: number;
  extras: number;
  extra_type: ExtraType;
  total_runs: number;
  is_wicket: boolean;
  is_legal: boolean;
  batter: string;
  bowler: string;
  dismissal_type: string | null;
  created_at: string | Date;
}

export interface BallApiItem {
  id: string;
  seq: number;
  matchId: string;
  innings: number;
  over: number;
  ball: number;
  runs: number;
  extras: number;
  extraType: ExtraType;
  totalRuns: number;
  isWicket: boolean;
  isLegal: boolean;
  batter: string;
  bowler: string;
  dismissalType: string | null;
  commentary?: string | null;
  createdAt: string;
}

export interface BallWsEvent {
  type: 'ball';
  seq: number;
  matchId: string;
  innings: number;
  over: number;
  ball: number;
  runs: number;
  extras: number;
  extraType: ExtraType;
  totalRuns: number;
  isWicket: boolean;
  isLegal: boolean;
  batter: string;
  bowler: string;
  dismissalType: string | null;
  createdAt: string;
}

export interface CommentaryRow {
  id: string;
  ball_id: string;
  text: string;
  created_at: string | Date;
}

export interface PredictionRow {
  id: string;
  user_id: string;
  match_id: string;
  innings: number;
  over_number: number;
  bucket: PredictionBucket;
  points: number;
  actual_runs: number | null;
  scored: boolean;
  created_at: string | Date;
}

export interface ChatMessageRow {
  id: string;
  user_id: string;
  match_id: string;
  text: string;
  created_at: string | Date;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
  onStrike: boolean;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
}

export interface MatchSummary {
  id: string;
  teamA: string;
  teamB: string;
  status: string;
  currentInnings: number;
  displayInnings: number;
  cycle: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  currentOverNumber: number;
  runRate: number;
  oversPerInnings: number;
  target: number | null;
  inningsOneSummary: {
    team: string;
    runs: number;
    wickets: number;
    overs: string;
  } | null;
  lastResult: string | null;
  lastSeq: number;
  paused: boolean;
  simIntervalMs: number;
  createdAt: string;
}

export interface DeliveryOutcome {
  runs: number;
  extras: number;
  extraType: ExtraType;
  totalRuns: number;
  isWicket: boolean;
  isLegal: boolean;
  dismissalType: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictionsCount: number;
  scoredCount: number;
  exactCount: number;
  adjacentCount: number;
}
