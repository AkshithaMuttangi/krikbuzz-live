import { loadConfig } from './config.js';
import { createDatabase } from './db.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const db = await createDatabase(config);
  try {
    const counts = await db.query<{
      users_count: string;
      matches_count: string;
      balls_count: string;
    }>(`
      SELECT
        (SELECT COUNT(*) FROM users) AS users_count,
        (SELECT COUNT(*) FROM matches) AS matches_count,
        (SELECT COUNT(*) FROM balls) AS balls_count
    `);
    const row = counts.rows[0];
    console.log(
      `[migrate] PostgreSQL schema and seed ready (${db.label}) — users=${row.users_count}, matches=${row.matches_count}, balls=${row.balls_count}`
    );
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('[migrate] failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
