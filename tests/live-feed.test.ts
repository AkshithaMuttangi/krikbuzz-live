import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { startTestServer, type TestContext } from './test-helper.js';

describe('M2: Live Match Simulator, Cricket Rules & Scoreboard', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await startTestServer();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('exposes the always-live demo match with id "demo"', async () => {
    const res = await request(ctx.instance.app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(res.body.matches.some((m: { id: string }) => m.id === 'demo')).toBe(true);
  });

  it('persists balls with strictly increasing seq and applies cricket legality rules', async () => {
    const sim = ctx.instance.simulator;

    await sim.stepMatch('demo', '4');
    await sim.stepMatch('demo', 'wide');
    await sim.stepMatch('demo', 'no_ball');
    await sim.stepMatch('demo', 'bye');
    await sim.stepMatch('demo', 'leg_bye');
    await sim.stepMatch('demo', '6');
    await sim.stepMatch('demo', 'wicket');

    const detail = await request(ctx.instance.app).get('/api/matches/demo');
    expect(detail.status).toBe(200);
    const m = detail.body.match;

    // Expected totals: 4 + 1 + 2 + 1 + 1 + 6 + 0 = 15 runs, 1 wicket, 5 legal balls (0.5 overs)
    expect(m.runs).toBe(15);
    expect(m.wickets).toBe(1);
    expect(m.legalBalls).toBe(5);
    expect(m.overs).toBe('0.5');
    expect(m.runRate).toBe(18);
  });

  it('GET /api/matches/demo/balls?since=3 returns all balls with seq > 3 in ascending order', async () => {
    const res = await request(ctx.instance.app).get('/api/matches/demo/balls?since=3');
    expect(res.status).toBe(200);
    const balls = res.body.balls as Array<{ seq: number; isLegal: boolean; totalRuns: number }>;
    expect(balls.length).toBe(4);
    expect(balls.map((b) => b.seq)).toEqual([4, 5, 6, 7]);
  });

  it('completes an over after exactly 6 legal balls regardless of wides/no-balls', async () => {
    await ctx.instance.simulator.stepMatch('demo', 'wide');
    let detail = await request(ctx.instance.app).get('/api/matches/demo');
    expect(detail.body.match.legalBalls).toBe(5);
    expect(detail.body.match.overs).toBe('0.5');
    expect(detail.body.match.currentOverNumber).toBe(0);

    await ctx.instance.simulator.stepMatch('demo', '2');
    detail = await request(ctx.instance.app).get('/api/matches/demo');
    expect(detail.body.match.legalBalls).toBe(6);
    expect(detail.body.match.overs).toBe('1.0');
    expect(detail.body.match.currentOverNumber).toBe(1);
  });
});
