import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import WebSocket from 'ws';
import { startTestServer, type TestContext } from './test-helper.js';

describe('M6: Non-Blocking AI Commentary & Database-Grounded Ask the Match', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await startTestServer();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('broadcasts ball immediately without blocking on commentary, then attaches commentary', async () => {
    const ws = new WebSocket(`${ctx.wsUrl}?matchId=demo`);
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));

    const eventOrder: string[] = [];
    const bothDone = new Promise<void>((resolve) => {
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as { type: string };
        eventOrder.push(msg.type);
        if (eventOrder.includes('ball') && eventOrder.includes('commentary')) {
          resolve();
        }
      });
    });

    const t0 = Date.now();
    ctx.instance.simulator.stepMatch('demo', '6');
    const stepMs = Date.now() - t0;

    expect(stepMs).toBeLessThan(250);
    await bothDone;
    expect(eventOrder.indexOf('ball')).toBeLessThan(eventOrder.indexOf('commentary'));

    // Verify commentary persisted in SQLite and attached to ball API
    const balls = await request(ctx.instance.app).get('/api/matches/demo/balls?since=0');
    expect(balls.body.balls[0].commentary).toBeTruthy();

    ws.close();
  });

  it('answers supported match questions using exact database facts', async () => {
    // Ball 1 was a SIX by R. Sharma (score now 6/0 in 0.1). Add a 4 and a wicket.
    ctx.instance.simulator.stepMatch('demo', '4'); // 10/0 in 0.2
    ctx.instance.simulator.stepMatch('demo', 'wicket'); // 10/1 in 0.3

    const scoreRes = await request(ctx.instance.app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the current score?' });
    expect(scoreRes.status).toBe(200);
    expect(scoreRes.body.supported).toBe(true);
    expect(scoreRes.body.answer).toContain('10/1');

    const topScorerRes = await request(ctx.instance.app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who is the top scorer?' });
    expect(topScorerRes.status).toBe(200);
    expect(topScorerRes.body.supported).toBe(true);
    expect(topScorerRes.body.answer).toContain('10');

    const rrRes = await request(ctx.instance.app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the current run rate?' });
    expect(rrRes.status).toBe(200);
    expect(rrRes.body.supported).toBe(true);
    expect(rrRes.body.answer).toContain('20.00');

    const wicketsRes = await request(ctx.instance.app)
      .post('/api/matches/demo/ask')
      .send({ question: 'How many wickets have fallen?' });
    expect(wicketsRes.status).toBe(200);
    expect(wicketsRes.body.supported).toBe(true);
    expect(wicketsRes.body.answer).toContain('1');
  });

  it('refuses unsupported questions outside match data instead of hallucinating', async () => {
    const res = await request(ctx.instance.app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who will win the 2031 World Cup and what is the weather in Mars?' });
    expect(res.status).toBe(200);
    expect(res.body.supported).toBe(false);
    expect(res.body.answer.toLowerCase()).toContain('do not have enough match data');
  });
});
