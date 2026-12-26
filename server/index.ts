import cors from 'cors';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, type AppConfig } from './config.js';
import { createDatabase, type DbInstance } from './db.js';
import { createWsHub, type WsHub } from './ws.js';
import { createAiService, type AiService } from './ai.js';
import { createMatchSimulator, type MatchSimulator } from './simulator.js';
import { createApiRouter } from './routes.js';

export interface AppInstance {
  app: express.Express;
  server: http.Server;
  db: DbInstance;
  wsHub: WsHub;
  ai: AiService;
  simulator: MatchSimulator;
  config: AppConfig;
  close: () => Promise<void>;
}

export function createApp(overrides: Partial<AppConfig> = {}): AppInstance {
  const config = loadConfig(overrides);
  const db = createDatabase(config);
  const app = express();

  const allowedOrigins = config.corsOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: allowedOrigins.length > 0 ? allowedOrigins : false,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  const server = http.createServer(app);
  const wsHub = createWsHub(server, db);
  const ai = createAiService(db, config);
  const simulator = createMatchSimulator(db, config, wsHub, ai);

  app.use('/api', createApiRouter(db, config, simulator, ai, wsHub));

  // Serve built React frontend in production (or when dist/ exists)
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api(?:\/|$)|\/ws(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  async function close(): Promise<void> {
    simulator.stop();
    await wsHub.close();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    db.close();
  }

  return { app, server, db, wsHub, ai, simulator, config, close };
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
}

if (isMainModule()) {
  const instance = createApp();
  instance.server.listen(instance.config.port, () => {
    console.log(
      `[krikbuzz] server listening on http://localhost:${instance.config.port} (ws://localhost:${instance.config.port}/ws)`
    );
    console.log(
      `[krikbuzz] AI provider: ${instance.ai.isGeminiConfigured ? `Gemini (${instance.ai.model})` : 'Deterministic fallback (set GEMINI_API_KEY in .env to enable Gemini)'}`
    );
    console.log(`[krikbuzz] SQLite DB: ${instance.config.dbPath}`);
    if (instance.config.simEnabled) {
      // Immediately ensure there's live momentum, then tick every SIM_INTERVAL_MS
      instance.simulator.start();
      console.log(`[krikbuzz] Demo match simulator started (interval: ${instance.simulator.getIntervalMs()}ms)`);
    }
  });

  const shutdown = async () => {
    console.log('\n[krikbuzz] shutting down...');
    await instance.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
