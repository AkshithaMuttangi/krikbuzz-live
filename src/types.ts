export type UserRole = 'fan' | 'admin';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export type ExtraType = 'wide' | 'no_ball' | 'bye' | 'leg_bye' | null;

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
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

export interface BallItem {
  id?: string;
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
  commentarySource?: 'gemini' | 'fallback';
  createdAt: string;
}

export interface MatchDetail {
  match: MatchSummary;
  currentBatters: BatterStats[];
  currentBowler: BowlerStats;
  battingCard: BatterStats[];
  bowlingCard: BowlerStats[];
  lastSix: BallItem[];
  currentOver: BallItem[];
  recentBalls: BallItem[];
  meta?: {
    aiEnabled: boolean;
    aiModel: string;
    connectedClients: number;
  };
}

export interface PredictionItem {
  id: string;
  userId: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  points: number;
  actualRuns: number | null;
  scored: boolean;
  createdAt: string;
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

export interface ChatMessage {
  id: string;
  text: string;
  user: string;
  userId?: string;
  createdAt: string;
}

export interface AskResponse {
  answer: string;
  supported: boolean;
  provider: 'gemini' | 'fallback';
  facts: Record<string, unknown>;
}
