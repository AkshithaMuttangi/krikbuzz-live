import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import type { AppConfig } from './config.js';
import { toIsoString, type DbInstance } from './db.js';
import type { BallRow } from './types.js';
import type { GroundedAnswerResult } from './matchQueries.js';

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
  provider: 'gemini' | 'fallback';
}

export interface CommentaryResult {
  text: string;
  provider: 'gemini' | 'fallback';
}

// Conservative deterministic moderation fallback word/pattern list
const BLOCKED_PATTERNS: RegExp[] = [
  /\b(fuck|fucking|fucker|shit|bitch|asshole|bastard|dick|cunt|slur)\b/i,
  /\b(kill\s+(you|yourself|him|her|them)|i\s+will\s+hurt\s+you|die\s+you|threat|bomb|shoot\s+you)\b/i,
  /\b(hate\s+(speech|you|all)|idiot|moron|stupid\s+(fan|idiot|loser)|go\s+to\s+hell|trash\s+human|worthless)\b/i,
  /\b(nigger|faggot|retard|kys|stfu|rapist)\b/i,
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

export function createAiService(db: DbInstance, config: AppConfig) {
  const client = config.geminiApiKey ? new GoogleGenAI({ apiKey: config.geminiApiKey }) : null;
  const inFlightCommentary = new Set<string>();

  async function callGemini(prompt: string, systemInstruction?: string): Promise<string | null> {
    if (!client) return null;
    try {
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
      const text = response.text?.trim();
      return text && text.length > 0 ? text : null;
    } catch (err) {
      const raw = String((err as Error)?.message ?? err);
      const safe = config.geminiApiKey ? raw.replaceAll(config.geminiApiKey, '[REDACTED]') : raw;
      console.warn(`[ai] Gemini (${config.geminiModel}) call failed:`, safe.slice(0, 220));
      return null;
    }
  }

  /**
   * Generates exactly one short commentary line using only delivery facts.
   * Stores it in `commentary` (UNIQUE ball_id prevents duplicates).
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

      const cleanAi = aiText
        ? aiText.replace(/^["']|["']$/g, '').split(/\r?\n/)[0].trim()
        : null;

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

  /** Moderates chat text using Gemini with deterministic fallback. */
  async function moderateChat(text: string): Promise<ModerationResult> {
    const localCheck = deterministicModeration(text);
    if (!localCheck.allowed) return localCheck;

    if (!client) return localCheck;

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
    if (!raw) return localCheck;

    try {
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return localCheck;
      const parsed = JSON.parse(jsonMatch[0]) as { allowed?: boolean; reason?: string };
      if (parsed.allowed === false) {
        return {
          allowed: false,
          reason:
            typeof parsed.reason === 'string' && parsed.reason.trim()
              ? parsed.reason.trim()
              : 'Message blocked by AI moderation.',
          provider: 'gemini',
        };
      }
      if (parsed.allowed === true) {
        return { allowed: true, provider: 'gemini' };
      }
    } catch {
      return localCheck;
    }

    return localCheck;
  }

  /** Verbalizes verified PostgreSQL facts using Gemini without allowing hallucinated stats. */
  async function verbalizeGroundedAnswer(
    question: string,
    grounded: GroundedAnswerResult
  ): Promise<{ answer: string; provider: 'gemini' | 'fallback' }> {
    if (!grounded.supported) {
      return { answer: grounded.answer, provider: 'fallback' };
    }
    if (!client) {
      return { answer: grounded.answer, provider: 'fallback' };
    }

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
    return { answer: aiText, provider: 'gemini' };
  }

  return {
    isGeminiConfigured: Boolean(client),
    model: config.geminiModel,
    generateAndStoreCommentary,
    moderateChat,
    verbalizeGroundedAnswer,
  };
}

export type AiService = ReturnType<typeof createAiService>;
