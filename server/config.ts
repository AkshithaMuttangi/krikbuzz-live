import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config();

export interface AppConfig {
  port: number;
  nodeEnv: string;
  dbPath: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  demoAdminName: string;
  demoAdminEmail: string;
  demoAdminPassword: string;
  demoFanName: string;
  demoFanEmail: string;
  demoFanPassword: string;
  simEnabled: boolean;
  simIntervalMs: number;
  simOversPerInnings: number;
  geminiApiKey: string;
  geminiModel: string;
  aiTimeoutMs: number;
  corsOrigin: string;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const defaultDb = path.resolve(process.cwd(), 'data', 'krikbuzz.db');
  const resolvedJwtSecret = (overrides.jwtSecret ?? process.env.JWT_SECRET ?? '').trim();
  if (!resolvedJwtSecret) {
    throw new Error(
      'Missing required environment variable: JWT_SECRET. Set a strong secret in your .env file before starting the server.'
    );
  }
  const resolvedGeminiKey = (
    overrides.geminiApiKey !== undefined ? overrides.geminiApiKey : (process.env.GEMINI_API_KEY ?? '')
  ).trim();

  return {
    port: Number(process.env.PORT ?? 4000),
    nodeEnv: process.env.NODE_ENV ?? 'development',
    dbPath: process.env.DB_PATH ? path.resolve(process.cwd(), process.env.DB_PATH) : defaultDb,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
    demoAdminName: process.env.DEMO_ADMIN_NAME ?? 'Match Admin',
    demoAdminEmail: process.env.DEMO_ADMIN_EMAIL ?? 'admin@krikbuzz.live',
    demoAdminPassword: process.env.DEMO_ADMIN_PASSWORD ?? 'AdminPass!2026',
    demoFanName: process.env.DEMO_FAN_NAME ?? 'Arjun Fan',
    demoFanEmail: process.env.DEMO_FAN_EMAIL ?? 'fan@krikbuzz.live',
    demoFanPassword: process.env.DEMO_FAN_PASSWORD ?? 'FanPass!2026',
    simEnabled: (process.env.SIM_ENABLED ?? 'true').toLowerCase() !== 'false',
    simIntervalMs: Math.max(200, Number(process.env.SIM_INTERVAL_MS ?? 2500)),
    simOversPerInnings: Math.max(1, Number(process.env.SIM_OVERS_PER_INNINGS ?? 6)),
    geminiModel: process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
    aiTimeoutMs: Math.max(500, Number(process.env.AI_TIMEOUT_MS ?? 5000)),
    corsOrigin: (process.env.CORS_ORIGIN ?? (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5173')).trim(),
    ...overrides,
    jwtSecret: resolvedJwtSecret,
    geminiApiKey: resolvedGeminiKey,
  };
}
