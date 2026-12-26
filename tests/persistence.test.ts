import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { initDatabase } from '../server/db.js';
import { startTestServer } from './test-helper.js';

describe('PostgreSQL Initialization, Idempotent Seeding & Restart Persistence', () => {
  it('initializes schema and seeds admin/fan/demo idempotently without duplicating rows', async () => {
    const ctx = await startTestServer();
    try {
      // Run initDatabase a second time (simulating repeated startup)
      await initDatabase(ctx.instance.db, ctx.instance.config);

      const adminRows = await ctx.instance.db.query<{ cnt: string | number }>(
        'SELECT COUNT(*) AS cnt FROM users WHERE email = $1',
        [ctx.adminEmail.toLowerCase()]
      );
      expect(Number(adminRows.rows[0].cnt)).toBe(1);

      const matchRows = await ctx.instance.db.query<{ cnt: string | number }>(
        'SELECT COUNT(*) AS cnt FROM matches WHERE id = $1',
        ['demo']
      );
      expect(Number(matchRows.rows[0].cnt)).toBe(1);
    } finally {
      await ctx.cleanup();
    }
  }, 15000);

  it('persists users, balls, predictions, and chat across full server restarts', async () => {
    const persistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-pg-persist-'));
    let token = '';

    try {
      // Start server #1
      const ctx1 = await startTestServer(2500, { persistDir });
      const su = await request(ctx1.instance.app).post('/api/auth/signup').send({
        name: 'Persist PG Fan',
        email: 'pg.persist@test.local',
        password: 'Password!123',
      });
      expect(su.status).toBe(201);
      token = su.body.token;

      await ctx1.instance.simulator.stepMatch('demo', '6');
      await ctx1.instance.simulator.stepMatch('demo', '4');

      const pred = await request(ctx1.instance.app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${token}`)
        .send({ innings: 1, over: 1, bucket: '11+' });
      expect(pred.status).toBe(201);

      const chat = await request(ctx1.instance.app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'Persisted in PostgreSQL!' });
      expect(chat.status).toBe(201);

      await ctx1.cleanup();

      // Start server #2 on the exact same PostgreSQL storage
      const ctx2 = await startTestServer(2500, { persistDir });
      try {
        const me = await request(ctx2.instance.app)
          .get('/api/auth/me')
          .set('Authorization', `Bearer ${token}`);
        expect(me.status).toBe(200);
        expect(me.body.user.email).toBe('pg.persist@test.local');

        const balls = await request(ctx2.instance.app).get('/api/matches/demo/balls?since=0');
        expect(balls.body.balls.map((b: { seq: number }) => b.seq)).toEqual([1, 2]);

        const match = await request(ctx2.instance.app).get('/api/matches/demo');
        expect(match.body.match.runs).toBe(10);

        const preds = await request(ctx2.instance.app)
          .get('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${token}`);
        expect(preds.body.predictions.length).toBe(1);
        expect(preds.body.predictions[0].bucket).toBe('11+');

        const history = await request(ctx2.instance.app).get('/api/matches/demo/chat');
        expect(
          history.body.messages.some((m: { text: string }) => m.text === 'Persisted in PostgreSQL!')
        ).toBe(true);
      } finally {
        await ctx2.cleanup();
      }
    } finally {
      fs.rmSync(persistDir, { recursive: true, force: true });
    }
  }, 15000);
});
