import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startTestServer, type TestContext } from './test-helper.js';

interface BallMsg {
  type: 'ball';
  seq: number;
  matchId: string;
  over: number;
  ball: number;
  runs: number;
  totalRuns: number;
}

function connectWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function waitForBallSeqs(ws: WebSocket, expectedCount: number, timeoutMs = 4000): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const seqs: number[] = [];
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for ${expectedCount} balls; got ${seqs.length}: [${seqs}]`));
    }, timeoutMs);

    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as { type: string; seq?: number };
      if (msg.type === 'ball' && typeof msg.seq === 'number') {
        seqs.push(msg.seq);
        if (seqs.length >= expectedCount) {
          clearTimeout(timer);
          resolve(seqs);
        }
      }
    });
  });
}

describe('M3: WebSocket Realtime, Replay Recovery & 50-Client Fan-Out', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await startTestServer();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('connects, receives ball messages with strictly increasing seq', async () => {
    const ws = await connectWs(`${ctx.wsUrl}?matchId=demo`);
    const collector = waitForBallSeqs(ws, 3);
    // Allow async WS initial max_seq query to settle before emitting live events
    await new Promise((r) => setTimeout(r, 80));

    await ctx.instance.simulator.stepMatch('demo', '1');
    await ctx.instance.simulator.stepMatch('demo', '4');
    await ctx.instance.simulator.stepMatch('demo', '6');

    const seqs = await collector;
    expect(seqs).toEqual([1, 2, 3]);
    ws.close();
  });

  it('reconnecting with since=5 replays every missed ball ascending without gaps or duplicates', async () => {
    for (let i = 0; i < 7; i++) {
      await ctx.instance.simulator.stepMatch('demo', '1');
    }

    const ws = new WebSocket(`${ctx.wsUrl}?matchId=demo&since=5`);
    const received: BallMsg[] = [];

    const done = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Expected 8 balls (6..13), got ${received.map((b) => b.seq).join(',')}`));
      }, 4000);

      ws.on('error', reject);
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as { type: string } & BallMsg;
        if (msg.type === 'ball') {
          received.push(msg);
          if (received.length === 8) {
            clearTimeout(timer);
            resolve();
          }
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    // Fire live deliveries concurrently while async PG replay may still be running
    await ctx.instance.simulator.stepMatch('demo', '2'); // seq 11
    await ctx.instance.simulator.stepMatch('demo', '0'); // seq 12
    await ctx.instance.simulator.stepMatch('demo', '4'); // seq 13

    await done;
    const seqs = received.map((b) => b.seq);
    expect(seqs).toEqual([6, 7, 8, 9, 10, 11, 12, 13]);
    expect(new Set(seqs).size).toBe(8);
    ws.close();
  });

  it('delivers every tested ball in exact order to 50 simultaneous clients', async () => {
    const clientCount = 50;
    const sockets = await Promise.all(
      Array.from({ length: clientCount }, () => connectWs(`${ctx.wsUrl}?matchId=demo`))
    );
    await new Promise((r) => setTimeout(r, 120));

    const promises = sockets.map((ws) => waitForBallSeqs(ws, 5, 5000));

    for (let i = 0; i < 5; i++) {
      await ctx.instance.simulator.stepMatch('demo', i % 2 === 0 ? '4' : '1');
    }

    const results = await Promise.all(promises);
    for (const seqs of results) {
      expect(seqs).toEqual([14, 15, 16, 17, 18]);
    }

    for (const ws of sockets) ws.close();
  });
});
