import { PGlite } from '@electric-sql/pglite';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp, type AppInstance } from '../server/index.js';
import type { DbInstance, QueryResultLike, Queryable } from '../server/db.js';

export interface TestContext {
  instance: AppInstance;
  baseUrl: string;
  wsUrl: string;
  dbDir?: string;
  adminEmail: string;
  adminPassword: string;
  engine: 'pg' | 'pglite';
  cleanup: () => Promise<void>;
}

/**
 * Wraps a PGlite (real WASM PostgreSQL engine) instance in our `DbInstance` interface.
 * Production always uses `pg.Pool` (`createPostgresDb`); tests can opt into real Neon/PG
 * by setting `TEST_DATABASE_URL`.
 */
export function createPgliteDb(dataDir?: string): DbInstance {
  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  // Serialize transactions on single embedded PGlite connection (matching PG row-lock behavior)
  let txChain: Promise<unknown> = Promise.resolve();

  const queryable: Queryable = {
    async query<T = Record<string, unknown>>(
      text: string,
      params?: unknown[]
    ): Promise<QueryResultLike<T>> {
      const res = await client.query<T>(text, params);
      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rows.length,
      };
    },
  };

  return {
    label: dataDir ? `pglite:${dataDir}` : 'pglite:memory',
    query: queryable.query,
    async withTransaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
      const next = txChain
        .catch(() => undefined)
        .then(async () => {
          await client.query('BEGIN');
          try {
            const result = await fn(queryable);
            await client.query('COMMIT');
            return result;
          } catch (err) {
            await client.query('ROLLBACK').catch(() => undefined);
            throw err;
          }
        });
      txChain = next;
      return next;
    },
    async close(): Promise<void> {
      await client.close();
    },
  };
}

export async function startTestServer(
  simIntervalMs = 2500,
  options: { persistDir?: string } = {}
): Promise<TestContext> {
  const adminEmail = 'admin@test.local';
  const adminPassword = 'TestAdminPassword!1';
  const externalPgUrl = process.env.TEST_DATABASE_URL?.trim();

  let dbDir: string | undefined;
  let injectedDb: DbInstance | undefined;
  let engine: 'pg' | 'pglite' = 'pglite';

  if (externalPgUrl) {
    engine = 'pg';
  } else {
    if (options.persistDir) {
      injectedDb = createPgliteDb(options.persistDir);
    } else {
      dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-pgtest-'));
      injectedDb = createPgliteDb();
    }
  }

  const instance = await createApp(
    {
      databaseUrl: externalPgUrl || '',
      port: 0,
      nodeEnv: 'test',
      jwtSecret: 'test-jwt-secret-key-123456',
      demoAdminEmail: adminEmail,
      demoAdminPassword: adminPassword,
      demoFanEmail: 'seeded-fan@test.local',
      demoFanPassword: 'SeededFanPassword!1',
      simEnabled: false,
      simIntervalMs,
      simOversPerInnings: 6,
      geminiApiKey: '',
    },
    injectedDb
  );

  await new Promise<void>((resolve) => {
    instance.server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = instance.server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

  async function cleanup(): Promise<void> {
    await instance.close();
    if (dbDir) {
      try {
        fs.rmSync(dbDir, { recursive: true, force: true });
      } catch {
        // ignore temp cleanup errors on Windows
      }
    }
  }

  return { instance, baseUrl, wsUrl, dbDir, adminEmail, adminPassword, engine, cleanup };
}

export async function loginAsAdmin(ctx: TestContext): Promise<string> {
  const res = await fetch(`${ctx.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ctx.adminEmail, password: ctx.adminPassword }),
  });
  const data = (await res.json()) as { token: string };
  return data.token;
}

export async function signupFan(
  ctx: TestContext,
  name: string,
  email: string,
  password = 'password123'
): Promise<{ token: string; user: { id: string; name: string; email: string; role: string } }> {
  const res = await fetch(`${ctx.baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  return (await res.json()) as {
    token: string;
    user: { id: string; name: string; email: string; role: string };
  };
}
