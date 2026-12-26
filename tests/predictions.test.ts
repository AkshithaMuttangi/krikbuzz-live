import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { scoreCompletedOver } from '../server/predictions.js';
import { signupFan, startTestServer, type TestContext } from './test-helper.js';

describe('M4: Predictions, Locking, Transactional Scoring & Leaderboard', () => {
  let ctx: TestContext;
  let fanExact: string;
  let fanAdj: string;
  let fanMiss: string;

  beforeAll(async () => {
    ctx = await startTestServer();
    fanExact = (await signupFan(ctx, 'Exact Fan', 'exact@test.local')).token;
    fanAdj = (await signupFan(ctx, 'Adj Fan', 'adj@test.local')).token;
    fanMiss = (await signupFan(ctx, 'Miss Fan', 'miss@test.local')).token;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('accepts valid predictions and rejects invalid buckets (400)', async () => {
    const bad = await request(ctx.instance.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanExact}`)
      .send({ innings: 1, over: 0, bucket: '100+' });
    expect(bad.status).toBe(400);

    const okExact = await request(ctx.instance.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanExact}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(okExact.status).toBe(201);

    const okAdj = await request(ctx.instance.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanAdj}`)
      .send({ innings: 1, over: 0, bucket: '11+' });
    expect(okAdj.status).toBe(201);

    const okMiss = await request(ctx.instance.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanMiss}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(okMiss.status).toBe(201);
  });

  it('rejects duplicate prediction for the same user/innings/over (409)', async () => {
    const dup = await request(ctx.instance.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanExact}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(dup.status).toBe(409);
  });

  it('locks predictions once the first delivery of target over begins (409)', async () => {
    // Bowl 1 ball into over 0
    ctx.instance.simulator.stepMatch('demo', '4');

    const late = await request(ctx.instance.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanMiss}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(late.status).toBe(409);
  });

  it('scores exact=10, adjacent=3, incorrect=0 including extras and prevents double scoring', async () => {
    // Over 0 currently has 4 runs (1 legal ball). Add wide (+1), 1 (+1), 1 (+1), 1 (+1), 0, 0 => total 8 runs (bucket "6-10")
    ctx.instance.simulator.stepMatch('demo', 'wide'); // 5 total
    ctx.instance.simulator.stepMatch('demo', '1');    // 6
    ctx.instance.simulator.stepMatch('demo', '1');    // 7
    ctx.instance.simulator.stepMatch('demo', '1');    // 8
    ctx.instance.simulator.stepMatch('demo', 'dot');  // 8
    ctx.instance.simulator.stepMatch('demo', 'dot');  // 8 (completes over 0 and auto-scores!)

    // Attempting to score over 0 a second time must affect 0 rows
    const secondPass = scoreCompletedOver(ctx.instance.db, 'demo', 1, 0);
    expect(secondPass.scoredCount).toBe(0);

    // Complete over 1 with 12 runs (six + six + 4 dots => bucket "11+"), so fanMiss ('0-5') gets 0 points
    ctx.instance.simulator.stepMatch('demo', '6');
    ctx.instance.simulator.stepMatch('demo', '6');
    ctx.instance.simulator.stepMatch('demo', 'dot');
    ctx.instance.simulator.stepMatch('demo', 'dot');
    ctx.instance.simulator.stepMatch('demo', 'dot');
    ctx.instance.simulator.stepMatch('demo', 'dot');

    const lbRes = await request(ctx.instance.app).get('/api/matches/demo/leaderboard');
    expect(lbRes.status).toBe(200);
    const lb = lbRes.body.leaderboard as Array<{ name: string; points: number }>;

    expect(lb[0]).toMatchObject({ name: 'Exact Fan', points: 10 });
    expect(lb[1]).toMatchObject({ name: 'Adj Fan', points: 3 });
    expect(lb[2]).toMatchObject({ name: 'Miss Fan', points: 0 });
  });
});
