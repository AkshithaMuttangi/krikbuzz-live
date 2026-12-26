import pg from 'pg';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import type { AppConfig } from './config.js';
import { TEAM_A, TEAM_B, getBattingOrder, getBowlingAttack } from './cricketRules.js';

const { Pool } = pg;

export interface QueryResultLike<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number | null;
}

export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResultLike<T>>;
}

export interface DbInstance extends Queryable {
  withTransaction<T>(fn: (client: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  /** Human-readable non-secret label describing the active DB host. */
  label: string;
}

export function toIsoString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === '23505';
}

function shouldUseSsl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    if (sslMode === 'disable') return false;
    if (sslMode === 'require' || sslMode === 'verify-full' || sslMode === 'verify-ca') return true;
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
    // Neon and hosted PostgreSQL require TLS by default
    return true;
  } catch {
    return true;
  }
}

function formatSafeHostLabel(connectionString: string): string {
  try {
    const parsed = new URL(connectionString);
    const dbName = parsed.pathname.replace(/^\//, '') || 'postgres';
    return `${parsed.hostname}/${dbName}`;
  } catch {
    return 'postgresql';
  }
}

export function createPostgresDb(databaseUrl: string): DbInstance {
  const ssl = shouldUseSsl(databaseUrl) ? { rejectUnauthorized: true } : false;
  const pool = new Pool({
    connectionString: databaseUrl,
    ssl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  pool.on('error', (err) => {
    console.error('[db] unexpected idle client error:', err.message);
  });

  return {
    label: formatSafeHostLabel(databaseUrl),
    async query<T = Record<string, unknown>>(
      text: string,
      params?: unknown[]
    ): Promise<QueryResultLike<T>> {
      const res = await pool.query(text, params);
      return { rows: res.rows as T[], rowCount: res.rowCount };
    },
    async withTransaction<T>(fn: (client: Queryable) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const q: Queryable = {
          async query<R = Record<string, unknown>>(
            text: string,
            params?: unknown[]
          ): Promise<QueryResultLike<R>> {
            const res = await client.query(text, params);
            return { rows: res.rows as R[], rowCount: res.rowCount };
          },
        };
        const result = await fn(q);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

export async function initDatabase(db: DbInstance, config: AppConfig): Promise<void> {
  await initSchema(db);
  await seedInitialData(db, config);
}

export async function createDatabase(config: AppConfig): Promise<DbInstance> {
  const db = createPostgresDb(config.databaseUrl);
  try {
    await initDatabase(db, config);
    return db;
  } catch (err) {
    await db.close().catch(() => undefined);
    throw err;
  }
}

export async function initSchema(db: Queryable): Promise<void> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('fan', 'admin')) DEFAULT 'fan',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      team_a TEXT NOT NULL,
      team_b TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'live',
      current_innings INTEGER NOT NULL DEFAULT 1,
      batting_team TEXT NOT NULL,
      bowling_team TEXT NOT NULL,
      runs INTEGER NOT NULL DEFAULT 0,
      wickets INTEGER NOT NULL DEFAULT 0,
      legal_balls INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS match_state (
      match_id TEXT PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
      striker TEXT NOT NULL,
      non_striker TEXT NOT NULL,
      current_bowler TEXT NOT NULL,
      next_batter_index INTEGER NOT NULL DEFAULT 2,
      bowler_index INTEGER NOT NULL DEFAULT 0,
      target INTEGER,
      innings_one_runs INTEGER,
      innings_one_wickets INTEGER,
      innings_one_legal_balls INTEGER,
      innings_one_team TEXT,
      overs_per_innings INTEGER NOT NULL DEFAULT 6,
      last_result TEXT,
      paused BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS balls (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_number INTEGER NOT NULL,
      ball_number INTEGER NOT NULL,
      runs INTEGER NOT NULL DEFAULT 0,
      extras INTEGER NOT NULL DEFAULT 0,
      extra_type TEXT,
      total_runs INTEGER NOT NULL DEFAULT 0,
      is_wicket BOOLEAN NOT NULL DEFAULT FALSE,
      is_legal BOOLEAN NOT NULL DEFAULT TRUE,
      batter TEXT NOT NULL,
      bowler TEXT NOT NULL,
      dismissal_type TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (match_id, seq)
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      innings INTEGER NOT NULL,
      over_number INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
      points INTEGER NOT NULL DEFAULT 0,
      actual_runs INTEGER,
      scored BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, match_id, innings, over_number)
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS commentary (
      id TEXT PRIMARY KEY,
      ball_id TEXT NOT NULL UNIQUE REFERENCES balls(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query('CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq)');
  await db.query(
    'CREATE INDEX IF NOT EXISTS idx_balls_match_innings_over ON balls(match_id, innings, over_number)'
  );
  await db.query(
    'CREATE INDEX IF NOT EXISTS idx_predictions_match_over ON predictions(match_id, innings, over_number, scored)'
  );
  await db.query('CREATE INDEX IF NOT EXISTS idx_predictions_match_user ON predictions(match_id, user_id)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages(match_id, created_at)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_commentary_ball ON commentary(ball_id)');
}

export async function seedInitialData(db: DbInstance, config: AppConfig): Promise<void> {
  const now = new Date().toISOString();

  // Seed admin user idempotently (never duplicate or overwrite existing admin)
  const adminEmail = config.demoAdminEmail.toLowerCase();
  const adminHash = await bcrypt.hash(config.demoAdminPassword, 10);
  await db.query(
    `
      INSERT INTO users (id, name, email, password_hash, role, created_at)
      VALUES ($1, $2, $3, $4, 'admin', $5)
      ON CONFLICT (email) DO NOTHING
    `,
    [crypto.randomUUID(), config.demoAdminName, adminEmail, adminHash, now]
  );

  // Seed demo fan user idempotently
  const fanEmail = config.demoFanEmail.toLowerCase();
  const fanHash = await bcrypt.hash(config.demoFanPassword, 10);
  await db.query(
    `
      INSERT INTO users (id, name, email, password_hash, role, created_at)
      VALUES ($1, $2, $3, $4, 'fan', $5)
      ON CONFLICT (email) DO NOTHING
    `,
    [crypto.randomUUID(), config.demoFanName, fanEmail, fanHash, now]
  );

  // Seed always-live demo match with exact ID "demo" atomically
  const battingOrder = getBattingOrder(TEAM_A);
  const bowlers = getBowlingAttack(TEAM_B);
  await db.withTransaction(async (tx) => {
    await tx.query(
      `
        INSERT INTO matches (
          id, team_a, team_b, status, current_innings,
          batting_team, bowling_team, runs, wickets, legal_balls, created_at
        ) VALUES ($1, $2, $3, 'live', 1, $4, $5, 0, 0, 0, $6)
        ON CONFLICT (id) DO NOTHING
      `,
      ['demo', TEAM_A, TEAM_B, TEAM_A, TEAM_B, now]
    );

    await tx.query(
      `
        INSERT INTO match_state (
          match_id, striker, non_striker, current_bowler,
          next_batter_index, bowler_index, overs_per_innings,
          paused, updated_at
        ) VALUES ($1, $2, $3, $4, 2, 0, $5, FALSE, $6)
        ON CONFLICT (match_id) DO NOTHING
      `,
      ['demo', battingOrder[0], battingOrder[1], bowlers[0], config.simOversPerInnings, now]
    );
  });
}
