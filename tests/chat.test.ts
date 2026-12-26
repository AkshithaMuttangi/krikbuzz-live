import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import WebSocket from 'ws';
import { signupFan, startTestServer, type TestContext } from './test-helper.js';

describe('M5: Fan Chat, Per-User Rate Limit & AI Moderation', () => {
  let ctx: TestContext;
  let fanOneToken: string;
  let fanTwoToken: string;

  beforeAll(async () => {
    ctx = await startTestServer();
    fanOneToken = (await signupFan(ctx, 'Chat Fan 1', 'chat1@test.local')).token;
    fanTwoToken = (await signupFan(ctx, 'Chat Fan 2', 'chat2@test.local')).token;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('persists valid chat message and broadcasts via WS type "chat"', async () => {
    const ws = new WebSocket(`${ctx.wsUrl}?matchId=demo`);
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));

    const received = new Promise<{ type: string; message: { text: string; user: string } }>((resolve) => {
      ws.on('message', (raw) => {
        const parsed = JSON.parse(String(raw));
        if (parsed.type === 'chat') resolve(parsed);
      });
    });

    const res = await request(ctx.instance.app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanOneToken}`)
      .send({ text: 'What a brilliant six!' });

    expect(res.status).toBe(201);
    const evt = await received;
    expect(evt.type).toBe('chat');
    expect(evt.message.text).toBe('What a brilliant six!');
    expect(evt.message.user).toBe('Chat Fan 1');

    const history = await request(ctx.instance.app).get('/api/matches/demo/chat');
    expect(history.status).toBe(200);
    expect(history.body.messages.some((m: { text: string }) => m.text === 'What a brilliant six!')).toBe(true);

    ws.close();
  });

  it('blocks abusive content with HTTP 422 and never persists it', async () => {
    const badText = 'You are a fucking idiot go to hell';
    const res = await request(ctx.instance.app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanTwoToken}`)
      .send({ text: badText });
    expect(res.status).toBe(422);

    const history = await request(ctx.instance.app).get('/api/matches/demo/chat');
    expect(history.body.messages.some((m: { text: string }) => m.text === badText)).toBe(false);
  });

  it('enforces per-user rate limit of 5 messages per 10 seconds (HTTP 429)', async () => {
    const userToken = (await signupFan(ctx, 'Spammer', 'spam@test.local')).token;

    for (let i = 1; i <= 5; i++) {
      const res = await request(ctx.instance.app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ text: `Cheer #${i}` });
      expect(res.status).toBe(201);
    }

    const sixth = await request(ctx.instance.app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ text: 'Cheer #6 too fast' });
    expect(sixth.status).toBe(429);

    // Different authenticated user should NOT be rate-limited
    const otherUserRes = await request(ctx.instance.app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanTwoToken}`)
      .send({ text: 'Still allowed for another user!' });
    expect(otherUserRes.status).toBe(201);
  });
});
