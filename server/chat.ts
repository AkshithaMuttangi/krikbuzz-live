import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { toIsoString, type DbInstance } from './db.js';
import type { AiService } from './ai.js';
import type { WsHub } from './ws.js';

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 10_000;

export function createChatHandlers(db: DbInstance, ai: AiService, wsHub: WsHub) {
  // Sliding window per authenticated user ID (5 messages / 10 seconds)
  const userMessageTimestamps = new Map<string, number[]>();

  function checkAndRecordRateLimit(userId: string): { allowed: boolean; retryAfterSec?: number } {
    const now = Date.now();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    const prev = (userMessageTimestamps.get(userId) ?? []).filter((ts) => ts > cutoff);

    if (prev.length >= RATE_LIMIT_MAX) {
      const oldest = prev[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
      userMessageTimestamps.set(userId, prev);
      return { allowed: false, retryAfterSec };
    }

    prev.push(now);
    userMessageTimestamps.set(userId, prev);
    return { allowed: true };
  }

  async function listMessages(req: Request, res: Response): Promise<void> {
    const matchId = String(req.params.id);
    const matchRes = await db.query('SELECT id FROM matches WHERE id = $1', [matchId]);
    if (matchRes.rows.length === 0) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 50)));
    const rowsRes = await db.query<{
      id: string;
      text: string;
      created_at: string | Date;
      user_id: string;
      user_name: string;
    }>(
      `
        SELECT m.id, m.text, m.created_at, u.id AS user_id, u.name AS user_name
        FROM chat_messages m
        JOIN users u ON u.id = m.user_id
        WHERE m.match_id = $1
        ORDER BY m.created_at DESC
        LIMIT $2
      `,
      [matchId, limit]
    );

    res.status(200).json({
      messages: rowsRes.rows.reverse().map((r) => ({
        id: r.id,
        text: r.text,
        user: r.user_name,
        userId: r.user_id,
        createdAt: toIsoString(r.created_at),
      })),
    });
  }

  async function postMessage(req: Request, res: Response): Promise<void> {
    const user = req.user;
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const matchId = String(req.params.id);
    const matchRes = await db.query('SELECT id FROM matches WHERE id = $1', [matchId]);
    if (matchRes.rows.length === 0) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      res.status(400).json({ error: 'Message text is required' });
      return;
    }
    if (text.length > 300) {
      res.status(400).json({ error: 'Message must be 300 characters or fewer' });
      return;
    }

    // Per-user rate limit: 5 messages per 10 seconds
    const rl = checkAndRecordRateLimit(user.id);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec ?? 1));
      res.status(429).json({
        error: `Rate limit exceeded: max ${RATE_LIMIT_MAX} messages per 10 seconds`,
        retryAfterSec: rl.retryAfterSec,
      });
      return;
    }

    // AI moderation (never persist or broadcast blocked or unverified messages)
    const moderation = await ai.moderateChat(text);
    if (!moderation.allowed) {
      const status = moderation.unavailable ? 503 : 422;
      res.status(status).json({
        error: moderation.reason ?? 'Message blocked by moderation policy',
        moderationProvider: moderation.provider,
        ...(moderation.unavailable ? { retryable: true } : {}),
      });
      return;
    }

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    await db.query(
      `
        INSERT INTO chat_messages (id, user_id, match_id, text, created_at)
        VALUES ($1, $2, $3, $4, $5)
      `,
      [id, user.id, matchId, text, createdAt]
    );

    const messagePayload = {
      id,
      text,
      user: user.name,
      userId: user.id,
      createdAt,
    };

    // Broadcast using separate WebSocket event type "chat"
    wsHub.broadcastEvent(matchId, {
      type: 'chat',
      matchId,
      message: {
        id: messagePayload.id,
        text: messagePayload.text,
        user: messagePayload.user,
        createdAt: messagePayload.createdAt,
      },
    });

    res.status(201).json({
      message: messagePayload,
      moderationProvider: moderation.provider,
    });
  }

  return {
    listMessages,
    postMessage,
  };
}
