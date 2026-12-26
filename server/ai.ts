import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import type { AppConfig } from './config.js';
import { toIsoString, type DbInstance } from './db.js';
import type { BallRow } from './types.js';
import type { GroundedAnswerResult } from './matchQueries.js';

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
  provider: 'gemini' | 'fallback' | 'cache';
  unavailable?: boolean;
}

export interface CommentaryResult {
  text: string;
  provider: 'gemini' | 'fallback';
}

export interface AiDiagnostics {
  configured: boolean;
  model: string;
  inBackoff: boolean;
  backoffRemainingMs: number;
  consecutiveFailures: number;
  moderationCacheSize: number;
  askCacheSize: number;
  geminiCallsMade: number;
  cacheHits: number;
  skippedNonMilestone: number;
}

export type GeminiCaller = (prompt: string, systemInstruction?: string) => Promise<string | null>;

// Conservative deterministic moderation fallback word/pattern list
const BLOCKED_PATTERNS: RegExp[] = [
  /\b(f+[\W_]*u+[\W_]*c+[\W_]*k+|shit+|bitch+|b1tch|asshole|a\$\$hole|bastard|dick+|cunt+|slur)\b/i,
  /\b(kill\s+(you|yourself|him|her|them)|i\s+will\s+hurt\s+you|die\s+you|threat|bomb|shoot\s+you|murder)\b/i,
  /\b(hate\s+(speech|you|all)|idiot|moron|stupid\s+(fan|idiot|loser)|go\s+to\s+hell|trash\s+human|worthless|disgusting\s+loser)\b/i,
  /\b(nigger|faggot|retard|kys|stfu|rapist|whore|slut)\b/i,
];

function deterministicModeration(text: string): ModerationResult {
  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(text)) {
      return {
        allowed: false,
        reason: 'Message rejected by moderation policy (abusive, hateful, threatening, or harassing content).',
        provider: 'fallback',
      };
    }
  }
  return { allowed: true, provider: 'fallback' };
}

function deterministicCommentary(ball: BallRow): string {
  const overLabel = `${ball.over_number}.${ball.ball_number}`;
  if (ball.is_wicket) {
    const how = ball.dismissal_type ?? 'out';
    return `Wicket at ${overLabel}! A breakthrough delivery sends the batter walking (${how}).`;
  }
  if (ball.extra_type === 'wide') {
    return `Wide ball at ${overLabel}. An extra run conceded and the delivery must be bowled again.`;
  }
  if (ball.extra_type === 'no_ball') {
    return `No-ball at ${overLabel}! ${ball.total_runs} total runs added and the bowler has to re-bowl.`;
  }
  if (ball.extra_type === 'bye') {
    return `Bye taken at ${overLabel} — ${ball.extras} extra run(s) slipped past behind the stumps.`;
  }
  if (ball.extra_type === 'leg_bye') {
    return `Leg-bye at ${overLabel} — ${ball.extras} extra run(s) deflected off the pads.`;
  }
  if (ball.runs === 6) {
    return `Maximum at ${overLabel}! Cleanly struck over the ropes for a towering six.`;
  }
  if (ball.runs === 4) {
    return `Four runs at ${overLabel}! Crisp timing sends the ball racing to the boundary.`;
  }
  if (ball.runs === 3) {
    return `Three runs at ${overLabel}! Excellent running between the wickets squeezes an extra one.`;
  }
  if (ball.runs === 2) {
    return `Two runs at ${overLabel}. Placed into space for a comfortable brace.`;
  }
  if (ball.runs === 1) {
    return `Single at ${overLabel}. Smart strike rotation keeps the scoreboard ticking.`;
  }
  return `Dot ball at ${overLabel}. Tight line and length keeps the batter quiet.`;
}

/**
 * Only send high-signal cricket events to Gemini commentary so a continuous
 * 2.5s simulator never burns free-tier RPM quota on routine dots and singles.
 */
export function isMeaningfulCommentaryEvent(ball: BallRow): boolean {
  return Boolean(ball.is_wicket) || ball.runs === 4 || ball.runs === 6 || ball.extra_type === 'no_ball';
}

function isTransientOrQuotaError(err: unknown): { transient: boolean; isRateLimit: boolean; retryAfterMs: number | null } {
  const msg = String((err as Error)?.message ?? err);
  const status = (err as { status?: number })?.status;
  const isRateLimit = status === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg);
  const isTransient =
    isRateLimit ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /timed\s*out|fetch\s*failed|ECONNRESET|ETIMEDOUT|overloaded|UNAVAILABLE/i.test(msg);

  let retryAfterMs: number | null = null;
  const match = msg.match(/retry\s*(?:in|delay["']?\s*[:=]\s*["']?)\s*(\d+(?:\.\d+)?)\s*s/i);
  if (match) {
    const parsedSec = Number(match[1]);
    if (Number.isFinite(parsedSec) && parsedSec > 0) {
      retryAfterMs = Math.min(5 * 60_000, Math.ceil(parsedSec * 1000));
    }
  }

  return { transient: isTransient, isRateLimit, retryAfterMs };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('AI request timed out')), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function setBoundedCache<K, V>(cache: Map<K, V>, key: K, value: V, maxSize: number): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  while (cache.size > maxSize) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

const BACKOFF_BASE_MS = 10_000;
const BACKOFF_MAX_MS = 5 * 60_000;
const COMMENTARY_MIN_SPACING_MS = 8_000;
const MODERATION_CACHE_TTL_MS = 10 * 60_000;
const MODERATION_CACHE_MAX = 200;
const ASK_CACHE_TTL_MS = 60_000;
const ASK_CACHE_MAX = 100;

export interface AiServiceOptions {
  /** Test seam to inject a mock Gemini caller without changing production code. */
  customCaller?: (prompt: string, systemInstruction?: string) => Promise<string>;
  /** Override minimum spacing between Gemini commentary requests. */
  commentaryMinSpacingMs?: number;
  /** Override initial exponential backoff duration (ms). */
  backoffBaseMs?: number;
}

export function createAiService(
  db: DbInstance,
  config: AppConfig,
  options: AiServiceOptions = {}
) {
  const client =
    options.customCaller || config.geminiApiKey
      ? options.customCaller
        ? null
        : new GoogleGenAI({ apiKey: config.geminiApiKey })
      : null;
  const isConfigured = Boolean(options.customCaller || client);

  const commentaryMinSpacingMs = options.commentaryMinSpacingMs ?? COMMENTARY_MIN_SPACING_MS;
  const backoffBaseMs = options.backoffBaseMs ?? BACKOFF_BASE_MS;

  // In-flight deduplication
  const inFlightCommentary = new Set<string>();
  const inFlightModeration = new Map<string, Promise<ModerationResult>>();
  const inFlightAsk = new Map<string, Promise<{ answer: string; provider: 'gemini' | 'fallback' | 'cache' }>>();

  // Bounded TTL caches
  const moderationCache = new Map<string, { result: ModerationResult; expiresAt: number }>();
  const askCache = new Map<string, { answer: string; expiresAt: number }>();

  // Backoff / rate-pacing state
  let consecutiveFailures = 0;
  let backoffUntilMs = 0;
  let lastBackoffLogUntilMs = 0;
  let lastCommentaryCallMs = 0;
  let geminiCallsMade = 0;
  let cacheHits = 0;
  let skippedNonMilestone = 0;

  function isInBackoff(): boolean {
    return Date.now() < backoffUntilMs;
  }

  function recordFailure(err: unknown): void {
    const { transient, isRateLimit, retryAfterMs } = isTransientOrQuotaError(err);
    const raw = String((err as Error)?.message ?? err);
    const safe = config.geminiApiKey ? raw.replaceAll(config.geminiApiKey, '[REDACTED]') : raw;

    if (transient) {
      consecutiveFailures += 1;
      const computedBackoff = Math.min(
        BACKOFF_MAX_MS,
        backoffBaseMs * Math.pow(2, consecutiveFailures - 1)
      );
      const waitMs = Math.max(computedBackoff, retryAfterMs ?? 0);
      backoffUntilMs = Date.now() + waitMs;

      if (backoffUntilMs !== lastBackoffLogUntilMs) {
        lastBackoffLogUntilMs = backoffUntilMs;
        const kind = isRateLimit ? '429 quota/rate limit' : 'transient error';
        console.warn(
          `[ai] Gemini (${config.geminiModel}) ${kind}; backing off for ${Math.ceil(waitMs / 1000)}s (attempt #${consecutiveFailures}): ${safe.slice(0, 180)}`
        );
      }
      return;
    }

    console.warn(`[ai] Gemini (${config.geminiModel}) call failed:`, safe.slice(0, 220));
  }

  async function callGemini(prompt: string, systemInstruction?: string): Promise<string | null> {
    if (!isConfigured) return null;
    if (isInBackoff()) return null;

    geminiCallsMade += 1;
    try {
      let text: string | undefined;
      if (options.customCaller) {
        text = (await withTimeout(options.customCaller(prompt, systemInstruction), config.aiTimeoutMs))?.trim();
      } else if (client) {
        const response = await withTimeout(
          client.models.generateContent({
            model: config.geminiModel,
            contents: prompt,
            config: systemInstruction
              ? { systemInstruction, temperature: 0.3, maxOutputTokens: 160 }
              : { temperature: 0.3, maxOutputTokens: 160 },
          }),
          config.aiTimeoutMs
        );
        text = response.text?.trim();
      }

      if (text && text.length > 0) {
        consecutiveFailures = 0;
        backoffUntilMs = 0;
        return text;
      }
      return null;
    } catch (err) {
      recordFailure(err);
      return null;
    }
  }

  /**
   * Generates exactly one short commentary line using only delivery facts.
   * Calls Gemini ONLY for meaningful events (wickets, fours, sixes, no-balls),
   * respecting minimum spacing and exponential backoff. Always falls back deterministically.
   */
  async function generateAndStoreCommentary(
    ball: BallRow
  ): Promise<(CommentaryResult & { id: string; createdAt: string }) | null> {
    if (inFlightCommentary.has(ball.id)) return null;
    const existingRes = await db.query<{ id: string; text: string; created_at: string | Date }>(
      'SELECT id, text, created_at FROM commentary WHERE ball_id = $1',
      [ball.id]
    );
    const existing = existingRes.rows[0];
    if (existing) {
      return {
        id: existing.id,
        text: existing.text,
        provider: 'fallback',
        createdAt: toIsoString(existing.created_at),
      };
    }

    inFlightCommentary.add(ball.id);
    try {
      let cleanAi: string | null = null;
      const nowMs = Date.now();
      const milestone = isMeaningfulCommentaryEvent(ball);
      const spacingReady = nowMs - lastCommentaryCallMs >= commentaryMinSpacingMs;

      if (!milestone) {
        skippedNonMilestone += 1;
      } else if (isConfigured && !isInBackoff() && spacingReady) {
        lastCommentaryCallMs = nowMs;
        const deliveryFacts = {
          over: ball.over_number,
          ball: ball.ball_number,
          runs: ball.runs,
          extras: ball.extras,
          extraType: ball.extra_type,
          totalRuns: ball.total_runs,
          isWicket: Boolean(ball.is_wicket),
          isLegal: Boolean(ball.is_legal),
          dismissalType: ball.dismissal_type,
        };

        const prompt = [
          'Write EXACTLY ONE short, lively cricket commentary sentence (max 22 words) for this single delivery.',
          'Use ONLY the delivery facts below. Do NOT mention player names, match totals, or external statistics.',
          `Delivery facts: ${JSON.stringify(deliveryFacts)}`,
        ].join('\n');

        const aiText = await callGemini(
          prompt,
          'You are a concise cricket commentator. Output one single plain sentence without quotes or markdown.'
        );
        cleanAi = aiText
          ? aiText.replace(/^["']|["']$/g, '').split(/\r?\n/)[0].trim()
          : null;
      }

      const text = cleanAi || deterministicCommentary(ball);
      const provider: 'gemini' | 'fallback' = cleanAi ? 'gemini' : 'fallback';
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();

      await db.query(
        `
          INSERT INTO commentary (id, ball_id, text, created_at)
          VALUES ($1, $2, $3, $4)
          ON CONFLICT (ball_id) DO NOTHING
        `,
        [id, ball.id, text, createdAt]
      );

      const savedRes = await db.query<{ id: string; text: string; created_at: string | Date }>(
        'SELECT id, text, created_at FROM commentary WHERE ball_id = $1',
        [ball.id]
      );
      const saved = savedRes.rows[0];
      if (!saved) return null;

      return { id: saved.id, text: saved.text, provider, createdAt: toIsoString(saved.created_at) };
    } finally {
      inFlightCommentary.delete(ball.id);
    }
  }

  /**
   * Moderates chat text with caching, in-flight deduplication, and fail-safe behaviour:
   * - Obvious abuse is always blocked immediately by local safety patterns (0 AI calls).
   * - Repeated messages hit the short-lived moderation cache (0 AI calls).
   * - When Gemini IS configured and unavailable (429 / backoff / error), FAIL CLOSED
   *   (`allowed: false, unavailable: true`) rather than silently allowing unsafe messages.
   * - When Gemini is NOT configured at all (offline/local tests), falls back to deterministic filtering.
   */
  async function moderateChat(text: string): Promise<ModerationResult> {
    const localCheck = deterministicModeration(text);
    if (!localCheck.allowed) return localCheck;

    const cacheKey = text.trim().toLowerCase().replace(/\s+/g, ' ');
    const cached = moderationCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      cacheHits += 1;
      return { ...cached.result, provider: 'cache' };
    }

    if (!isConfigured) {
      return localCheck;
    }

    // Fail closed if Gemini is in backoff so unsafe messages cannot bypass moderation
    if (isInBackoff()) {
      return {
        allowed: false,
        reason: 'Chat moderation is temporarily unavailable due to AI rate limiting. Please try again shortly.',
        provider: 'fallback',
        unavailable: true,
      };
    }

    const existingPromise = inFlightModeration.get(cacheKey);
    if (existingPromise) return existingPromise;

    const task = (async (): Promise<ModerationResult> => {
      const prompt = [
        'Classify the following fan chat message for a live cricket match.',
        'Block if it contains abusive language, hate speech, harassment, slurs, or threats.',
        'Allow enthusiastic cricket banter like "What a brilliant six!" or "Oh no, dropped catch!".',
        'Respond with STRICT JSON only: {"allowed": true} or {"allowed": false, "reason": "short reason"}',
        `Message: ${JSON.stringify(text)}`,
      ].join('\n');

      const raw = await callGemini(
        prompt,
        'You are a strict content moderation classifier. Output valid JSON only.'
      );
      if (!raw) {
        return {
          allowed: false,
          reason: 'Chat moderation is temporarily unavailable. Please try again shortly.',
          provider: 'fallback',
          unavailable: true,
        };
      }

      try {
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          return {
            allowed: false,
            reason: 'Chat moderation could not verify this message safely. Please try again.',
            provider: 'fallback',
            unavailable: true,
          };
        }
        const parsed = JSON.parse(jsonMatch[0]) as { allowed?: boolean; reason?: string };
        let result: ModerationResult;
        if (parsed.allowed === false) {
          result = {
            allowed: false,
            reason:
              typeof parsed.reason === 'string' && parsed.reason.trim()
                ? parsed.reason.trim()
                : 'Message blocked by AI moderation.',
            provider: 'gemini',
          };
        } else if (parsed.allowed === true) {
          result = { allowed: true, provider: 'gemini' };
        } else {
          return {
            allowed: false,
            reason: 'Chat moderation returned an inconclusive result. Please try again.',
            provider: 'fallback',
            unavailable: true,
          };
        }

        setBoundedCache(
          moderationCache,
          cacheKey,
          { result, expiresAt: Date.now() + MODERATION_CACHE_TTL_MS },
          MODERATION_CACHE_MAX
        );
        return result;
      } catch {
        return {
          allowed: false,
          reason: 'Chat moderation could not parse the safety check result. Please try again.',
          provider: 'fallback',
          unavailable: true,
        };
      }
    })();

    inFlightModeration.set(cacheKey, task);
    try {
      return await task;
    } finally {
      inFlightModeration.delete(cacheKey);
    }
  }

  /** Verbalizes verified PostgreSQL facts using Gemini with caching, dedupe, and fallback. */
  async function verbalizeGroundedAnswer(
    question: string,
    grounded: GroundedAnswerResult
  ): Promise<{ answer: string; provider: 'gemini' | 'fallback' | 'cache' }> {
    if (!grounded.supported) {
      return { answer: grounded.answer, provider: 'fallback' };
    }
    if (!isConfigured) {
      return { answer: grounded.answer, provider: 'fallback' };
    }

    const cacheKey = `${question.trim().toLowerCase().replace(/\s+/g, ' ')}::${JSON.stringify(grounded.facts)}`;
    const cached = askCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      cacheHits += 1;
      return { answer: cached.answer, provider: 'cache' };
    }

    if (isInBackoff()) {
      return { answer: grounded.answer, provider: 'fallback' };
    }

    const existingPromise = inFlightAsk.get(cacheKey);
    if (existingPromise) return existingPromise;

    const task = (async (): Promise<{ answer: string; provider: 'gemini' | 'fallback' | 'cache' }> => {
      const systemInstruction =
        "You are Krikbuzz Live's cricket assistant. Answer using only the supplied verified match facts. Never invent players, scores, wickets, overs or results. If the requested information is missing, explicitly say you do not have enough match data.";

      const prompt = [
        `User question: ${question}`,
        `Verified match facts (JSON): ${JSON.stringify(grounded.facts)}`,
        'Write a crisp, natural 1-2 sentence answer using ONLY those exact numbers and names.',
      ].join('\n');

      const aiText = await callGemini(prompt, systemInstruction);
      if (!aiText) {
        return { answer: grounded.answer, provider: 'fallback' };
      }

      setBoundedCache(
        askCache,
        cacheKey,
        { answer: aiText, expiresAt: Date.now() + ASK_CACHE_TTL_MS },
        ASK_CACHE_MAX
      );
      return { answer: aiText, provider: 'gemini' };
    })();

    inFlightAsk.set(cacheKey, task);
    try {
      return await task;
    } finally {
      inFlightAsk.delete(cacheKey);
    }
  }

  function getDiagnostics(): AiDiagnostics {
    return {
      configured: isConfigured,
      model: config.geminiModel,
      inBackoff: isInBackoff(),
      backoffRemainingMs: Math.max(0, backoffUntilMs - Date.now()),
      consecutiveFailures,
      moderationCacheSize: moderationCache.size,
      askCacheSize: askCache.size,
      geminiCallsMade,
      cacheHits,
      skippedNonMilestone,
    };
  }

  return {
    isGeminiConfigured: isConfigured,
    model: config.geminiModel,
    generateAndStoreCommentary,
    moderateChat,
    verbalizeGroundedAnswer,
    getDiagnostics,
  };
}

export type AiService = ReturnType<typeof createAiService>;
