import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from './config.js';
import { TEAM_A, TEAM_B, getBattingOrder, getBowlingAttack } from './cricketRules.js';

export type DbInstance = Database.Database;

export function createDatabase(config: AppConfig): DbInstance {
  if (config.dbPath !== ':memory:') {
    const dir = path.dirname(config.dbPath);
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(config.dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  initSchema(db);
  seedInitialData(db, config);

  return db;
}

function initSchema(db: DbInstance): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('fan', 'admin')) DEFAULT 'fan',
      created_at TEXT NOT NULL
    );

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
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS match_state (
      match_id TEXT PRIMARY KEY,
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
      paused INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS balls (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_number INTEGER NOT NULL,
      ball_number INTEGER NOT NULL,
      runs INTEGER NOT NULL DEFAULT 0,
      extras INTEGER NOT NULL DEFAULT 0,
      extra_type TEXT,
      total_runs INTEGER NOT NULL DEFAULT 0,
      is_wicket INTEGER NOT NULL DEFAULT 0,
      is_legal INTEGER NOT NULL DEFAULT 1,
      batter TEXT NOT NULL,
      bowler TEXT NOT NULL,
      dismissal_type TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (match_id, seq),
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      match_id TEXT NOT NULL,
      innings INTEGER NOT NULL,
      over_number INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
      points INTEGER NOT NULL DEFAULT 0,
      actual_runs INTEGER,
      scored INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE (user_id, match_id, innings, over_number),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      match_id TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS commentary (
      id TEXT PRIMARY KEY,
      ball_id TEXT NOT NULL UNIQUE,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (ball_id) REFERENCES balls(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
    CREATE INDEX IF NOT EXISTS idx_balls_match_innings_over ON balls(match_id, innings, over_number);
    CREATE INDEX IF NOT EXISTS idx_predictions_match_over ON predictions(match_id, innings, over_number, scored);
    CREATE INDEX IF NOT EXISTS idx_predictions_match_user ON predictions(match_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages(match_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_commentary_ball ON commentary(ball_id);
  `);
}

function seedInitialData(db: DbInstance, config: AppConfig): void {
  const now = new Date().toISOString();

  // Seed admin user (never overwrite if exists)
  const adminEmail = config.demoAdminEmail.toLowerCase();
  const existingAdmin = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
  if (!existingAdmin) {
    const adminHash = bcrypt.hashSync(config.demoAdminPassword, 10);
    db.prepare(`
      INSERT INTO users (id, name, email, password_hash, role, created_at)
      VALUES (?, ?, ?, ?, 'admin', ?)
    `).run(crypto.randomUUID(), config.demoAdminName, adminEmail, adminHash, now);
  }

  // Seed demo fan user
  const fanEmail = config.demoFanEmail.toLowerCase();
  const existingFan = db.prepare('SELECT id FROM users WHERE email = ?').get(fanEmail);
  if (!existingFan) {
    const fanHash = bcrypt.hashSync(config.demoFanPassword, 10);
    db.prepare(`
      INSERT INTO users (id, name, email, password_hash, role, created_at)
      VALUES (?, ?, ?, ?, 'fan', ?)
    `).run(crypto.randomUUID(), config.demoFanName, fanEmail, fanHash, now);
  }

  // Seed always-live demo match with exact ID "demo"
  const existingDemo = db.prepare('SELECT id FROM matches WHERE id = ?').get('demo');
  if (!existingDemo) {
    const battingOrder = getBattingOrder(TEAM_A);
    const bowlers = getBowlingAttack(TEAM_B);
    const seedMatch = db.transaction(() => {
      db.prepare(`
        INSERT INTO matches (
          id, team_a, team_b, status, current_innings,
          batting_team, bowling_team, runs, wickets, legal_balls, created_at
        ) VALUES (?, ?, ?, 'live', 1, ?, ?, 0, 0, 0, ?)
      `).run('demo', TEAM_A, TEAM_B, TEAM_A, TEAM_B, now);

      db.prepare(`
        INSERT INTO match_state (
          match_id, striker, non_striker, current_bowler,
          next_batter_index, bowler_index, overs_per_innings,
          paused, updated_at
        ) VALUES (?, ?, ?, ?, 2, 0, ?, 0, ?)
      `).run('demo', battingOrder[0], battingOrder[1], bowlers[0], config.simOversPerInnings, now);
    });
    seedMatch();
  } else {
    // Ensure match_state exists even if a DB was migrated
    const hasState = db.prepare('SELECT match_id FROM match_state WHERE match_id = ?').get('demo');
    if (!hasState) {
      const battingOrder = getBattingOrder(TEAM_A);
      const bowlers = getBowlingAttack(TEAM_B);
      db.prepare(`
        INSERT INTO match_state (
          match_id, striker, non_striker, current_bowler,
          next_batter_index, bowler_index, overs_per_innings,
          paused, updated_at
        ) VALUES (?, ?, ?, ?, 2, 0, ?, 0, ?)
      `).run('demo', battingOrder[0], battingOrder[1], bowlers[0], config.simOversPerInnings, now);
    }
  }
}
