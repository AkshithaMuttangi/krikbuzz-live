import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, startTestServer, type TestContext } from './test-helper.js';

describe('M1: Health, Authentication & Role Authorization', () => {
  let ctx: TestContext;
  let fanToken: string;
  let adminToken: string;

  beforeAll(async () => {
    ctx = await startTestServer();
    adminToken = await loginAsAdmin(ctx);
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('GET /api/health returns exact { status: "ok" }', async () => {
    const res = await request(ctx.instance.app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('signup creates a fan user (ignoring spoofed role) and returns JWT', async () => {
    const res = await request(ctx.instance.app).post('/api/auth/signup').send({
      name: 'Alice Fan',
      email: 'alice@example.com',
      password: 'password123',
      role: 'admin',
    });
    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({
      name: 'Alice Fan',
      email: 'alice@example.com',
      role: 'fan',
    });
    expect(res.body.user.id).toBeTruthy();
    fanToken = res.body.token;
  });

  it('rejects duplicate email on signup with 409', async () => {
    const res = await request(ctx.instance.app).post('/api/auth/signup').send({
      name: 'Alice Clone',
      email: 'alice@example.com',
      password: 'password123',
    });
    expect(res.status).toBe(409);
  });

  it('login succeeds with valid credentials and returns JWT', async () => {
    const res = await request(ctx.instance.app).post('/api/auth/login').send({
      email: 'alice@example.com',
      password: 'password123',
    });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user.role).toBe('fan');
  });

  it('login rejects invalid password with 401', async () => {
    const res = await request(ctx.instance.app).post('/api/auth/login').send({
      email: 'alice@example.com',
      password: 'wrong-password',
    });
    expect(res.status).toBe(401);
  });

  it('unauthenticated request to admin simulation returns 401', async () => {
    const res = await request(ctx.instance.app).post('/api/matches/demo/simulate').send({ action: 'step' });
    expect(res.status).toBe(401);
  });

  it('fan cannot invoke admin simulation (returns 403)', async () => {
    const res = await request(ctx.instance.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ action: 'step' });
    expect(res.status).toBe(403);
  });

  it('admin can invoke simulation control (returns 200)', async () => {
    const res = await request(ctx.instance.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'step', forceOutcome: '4' });
    expect(res.status).toBe(200);
    expect(res.body.ball.runs).toBe(4);
    expect(res.body.match.runs).toBe(4);
  });
});
