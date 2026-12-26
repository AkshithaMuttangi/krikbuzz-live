import { afterEach, describe, expect, it } from 'vitest';
import { createAiService } from '../server/ai.js';
import { initDatabase } from '../server/db.js';
import { loadConfig } from '../server/config.js';
import type { BallRow } from '../server/types.js';
import { createPgliteDb } from './test-helper.js';

function makeBall(overrides: Partial<BallRow>): BallRow {
  return {
    id: overrides.id ?? 'b-default',
    match_id: 'demo',
    seq: overrides.seq ?? 1,
    innings: 1,
    over_number: 0,
    ball_number: 1,
    runs: 0,
    extras: 0,
    extra_type: null,
    total_runs: 0,
    is_wicket: false,
    is_legal: true,
    batter: 'R. Sharma',
    bowler: 'M. Starc',
    dismissal_type: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

async function setupAi(customCaller: (prompt: string) => Promise<string>, minSpacingMs = 0) {
  const db = createPgliteDb();
  const cfg = loadConfig(
    { jwtSecret: 'test-secret-123456', databaseUrl: '', geminiApiKey: '' },
    { requireDatabaseUrl: false }
  );
  await initDatabase(db, cfg);
  const ai = createAiService(db, cfg, {
    customCaller,
    commentaryMinSpacingMs: minSpacingMs,
    backoffBaseMs: 60_000,
  });
  return { db, ai };
}

describe('AI Quota Optimization, Caching, Backoff & Fail-Closed Moderation', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('calls Gemini only for meaningful commentary events (skips dots, singles, wides)', async () => {
    let calls = 0;
    const { db, ai } = await setupAi(async () => {
      calls += 1;
      return 'What an electrifying strike!';
    });
    cleanups.push(() => db.close());

    const dot = makeBall({ id: 'b1', seq: 1, runs: 0, total_runs: 0 });
    const single = makeBall({ id: 'b2', seq: 2, runs: 1, total_runs: 1 });
    const wide = makeBall({ id: 'b3', seq: 3, runs: 0, extras: 1, extra_type: 'wide', total_runs: 1, is_legal: false });
    const six = makeBall({ id: 'b4', seq: 4, runs: 6, total_runs: 6 });

    for (const b of [dot, single, wide, six]) {
      await db.query(
        `INSERT INTO balls (id, match_id, seq, innings, over_number, ball_number, runs, extras, extra_type, total_runs, is_wicket, is_legal, batter, bowler, dismissal_type, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [b.id, b.match_id, b.seq, b.innings, b.over_number, b.ball_number, b.runs, b.extras, b.extra_type, b.total_runs, b.is_wicket, b.is_legal, b.batter, b.bowler, b.dismissal_type, b.created_at]
      );
    }

    const cDot = await ai.generateAndStoreCommentary(dot);
    const cSingle = await ai.generateAndStoreCommentary(single);
    const cWide = await ai.generateAndStoreCommentary(wide);
    const cSix = await ai.generateAndStoreCommentary(six);

    expect(cDot?.provider).toBe('fallback');
    expect(cSingle?.provider).toBe('fallback');
    expect(cWide?.provider).toBe('fallback');
    expect(cSix?.provider).toBe('gemini');
    expect(calls).toBe(1);
    expect(ai.getDiagnostics().skippedNonMilestone).toBe(3);
  }, 15000);

  it('caches repeated moderation and Ask the Match results', async () => {
    let calls = 0;
    const { db, ai } = await setupAi(async (prompt) => {
      calls += 1;
      if (prompt.includes('Classify the following')) return '{"allowed": true}';
      return 'Mumbai Strikers are 10/0 after 0.2 overs.';
    });
    cleanups.push(() => db.close());

    const m1 = await ai.moderateChat('What a great match!');
    const m2 = await ai.moderateChat('what a great match!');
    expect(m1.allowed).toBe(true);
    expect(m1.provider).toBe('gemini');
    expect(m2.provider).toBe('cache');

    const grounded = {
      supported: true,
      answer: 'Fallback score 10/0',
      facts: { battingTeam: 'Mumbai Strikers', runs: 10, wickets: 0, overs: '0.2' },
    };
    const a1 = await ai.verbalizeGroundedAnswer('Current score?', grounded);
    const a2 = await ai.verbalizeGroundedAnswer('current score?', grounded);
    expect(a1.provider).toBe('gemini');
    expect(a2.provider).toBe('cache');
    expect(calls).toBe(2);
    expect(ai.getDiagnostics().cacheHits).toBe(2);
  });

  it('activates exponential backoff on 429 and fails closed on chat moderation while keeping commentary/ask fallbacks', async () => {
    let calls = 0;
    const { db, ai } = await setupAi(async () => {
      calls += 1;
      const err = new Error('429 RESOURCE_EXHAUSTED: You exceeded your current quota');
      (err as { status?: number }).status = 429;
      throw err;
    });
    cleanups.push(() => db.close());

    // First moderation call triggers 429 -> must FAIL CLOSED (unavailable: true, allowed: false)
    const mod1 = await ai.moderateChat('Some potentially risky banter message');
    expect(mod1.allowed).toBe(false);
    expect(mod1.unavailable).toBe(true);
    expect(calls).toBe(1);
    expect(ai.getDiagnostics().inBackoff).toBe(true);

    // Second moderation call during backoff skips Gemini (0 extra calls) and STILL FAILS CLOSED
    const mod2 = await ai.moderateChat('Another unverified message');
    expect(mod2.allowed).toBe(false);
    expect(mod2.unavailable).toBe(true);
    expect(calls).toBe(1);

    // Commentary & Ask the Match still fall back deterministically during backoff without calling Gemini
    const wicket = makeBall({ id: 'bw1', seq: 1, is_wicket: true, dismissal_type: 'bowled' });
    await db.query(
      `INSERT INTO balls (id, match_id, seq, innings, over_number, ball_number, runs, extras, extra_type, total_runs, is_wicket, is_legal, batter, bowler, dismissal_type, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [wicket.id, wicket.match_id, wicket.seq, wicket.innings, wicket.over_number, wicket.ball_number, wicket.runs, wicket.extras, wicket.extra_type, wicket.total_runs, wicket.is_wicket, wicket.is_legal, wicket.batter, wicket.bowler, wicket.dismissal_type, wicket.created_at]
    );
    const comm = await ai.generateAndStoreCommentary(wicket);
    expect(comm?.provider).toBe('fallback');
    expect(comm?.text).toContain('Wicket');

    const ask = await ai.verbalizeGroundedAnswer('score?', {
      supported: true,
      answer: 'Fallback 0/1',
      facts: { runs: 0, wickets: 1 },
    });
    expect(ask.provider).toBe('fallback');
    expect(ask.answer).toBe('Fallback 0/1');
    expect(calls).toBe(1);
  });
});
