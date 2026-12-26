import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp, type AppInstance } from '../server/index.js';

export interface TestContext {
  instance: AppInstance;
  baseUrl: string;
  wsUrl: string;
  dbDir: string;
  adminEmail: string;
  adminPassword: string;
  cleanup: () => Promise<void>;
}

export async function startTestServer(simIntervalMs = 2500): Promise<TestContext> {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-test-'));
  const dbPath = path.join(dbDir, 'test.db');
  const adminEmail = 'admin@test.local';
  const adminPassword = 'TestAdminPassword!1';

  const instance = createApp({
    dbPath,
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
  });

  await new Promise<void>((resolve) => {
    instance.server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = instance.server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

  async function cleanup(): Promise<void> {
    await instance.close();
    try {
      fs.rmSync(dbDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup errors on Windows
    }
  }

  return { instance, baseUrl, wsUrl, dbDir, adminEmail, adminPassword, cleanup };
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
