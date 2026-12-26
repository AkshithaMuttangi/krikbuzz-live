import { WebSocketServer, WebSocket } from 'ws';
import type { Server as HttpServer, IncomingMessage } from 'node:http';
import { toIsoString, type DbInstance } from './db.js';
import type { BallRow, BallWsEvent } from './types.js';

interface ExtendedSocket extends WebSocket {
  isAlive: boolean;
}

interface ClientSubscription {
  ws: ExtendedSocket;
  matchId: string;
  replaying: boolean;
  buffer: BallWsEvent[];
  lastSentSeq: number;
}

export function rowToBallWsEvent(row: BallRow): BallWsEvent {
  return {
    type: 'ball',
    seq: Number(row.seq),
    matchId: row.match_id,
    innings: Number(row.innings),
    over: Number(row.over_number),
    ball: Number(row.ball_number),
    runs: Number(row.runs),
    extras: Number(row.extras),
    extraType: row.extra_type,
    totalRuns: Number(row.total_runs),
    isWicket: Boolean(row.is_wicket),
    isLegal: Boolean(row.is_legal),
    batter: row.batter,
    bowler: row.bowler,
    dismissalType: row.dismissal_type,
    createdAt: toIsoString(row.created_at),
  };
}

function safeSend(ws: WebSocket, payload: unknown): boolean {
  if (ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/**
 * WebSocket realtime hub implementing gapless, duplicate-free reconnect replay over async PostgreSQL:
 * 1. Parse `matchId` and `since` from query string.
 * 2. SYNCHRONOUSLY register socket in `replaying = true` mode BEFORE any await so concurrent live balls buffer.
 * 3. Query PostgreSQL for all persisted balls with `seq > since` ordered ASC by `seq`.
 * 4. Stream missed balls, updating `lastSentSeq`.
 * 5. Flush buffered live events with `seq > lastSentSeq` in ASC order.
 * 6. Flip `replaying = false` for zero-gap, zero-duplicate live delivery.
 */
export function createWsHub(server: HttpServer, db: DbInstance) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const rooms = new Map<string, Set<ClientSubscription>>();
  const clients = new Map<WebSocket, ClientSubscription>();

  function addToRoom(sub: ClientSubscription): void {
    let room = rooms.get(sub.matchId);
    if (!room) {
      room = new Set();
      rooms.set(sub.matchId, room);
    }
    room.add(sub);
    clients.set(sub.ws, sub);
  }

  function removeClient(ws: WebSocket): void {
    const sub = clients.get(ws);
    if (!sub) return;
    clients.delete(ws);
    const room = rooms.get(sub.matchId);
    if (room) {
      room.delete(sub);
      if (room.size === 0) rooms.delete(sub.matchId);
    }
  }

  async function replayAndPromote(sub: ClientSubscription, hasSince: boolean, sinceSeq: number): Promise<void> {
    try {
      if (hasSince) {
        const res = await db.query<BallRow>(
          `
            SELECT id, match_id, seq, innings, over_number, ball_number,
                   runs, extras, extra_type, total_runs, is_wicket, is_legal,
                   batter, bowler, dismissal_type, created_at
            FROM balls
            WHERE match_id = $1 AND seq > $2
            ORDER BY seq ASC
          `,
          [sub.matchId, sinceSeq]
        );

        for (const row of res.rows) {
          if (sub.ws.readyState !== WebSocket.OPEN) break;
          const seq = Number(row.seq);
          if (seq <= sub.lastSentSeq) continue;
          const evt = rowToBallWsEvent(row);
          if (safeSend(sub.ws, evt)) {
            sub.lastSentSeq = seq;
          }
        }
      } else {
        const res = await db.query<{ max_seq: string | number }>(
          'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = $1',
          [sub.matchId]
        );
        sub.lastSentSeq = Number(res.rows[0]?.max_seq ?? 0);
      }

      // Flush buffered events accumulated during the async DB query (sorted ASC & deduplicated)
      while (sub.buffer.length > 0 && sub.ws.readyState === WebSocket.OPEN) {
        const sorted = sub.buffer.sort((a, b) => a.seq - b.seq);
        sub.buffer = [];
        for (const evt of sorted) {
          if (sub.ws.readyState !== WebSocket.OPEN) break;
          if (evt.seq <= sub.lastSentSeq) continue;
          if (safeSend(sub.ws, evt)) {
            sub.lastSentSeq = evt.seq;
          }
        }
      }
    } catch (err) {
      console.error('[ws] replay error:', err instanceof Error ? err.message : err);
    } finally {
      sub.replaying = false;
      sub.buffer = [];
    }
  }

  function handleConnection(wsRaw: WebSocket, req: IncomingMessage): void {
    const ws = wsRaw as ExtendedSocket;
    ws.isAlive = true;

    let matchId = 'demo';
    let hasSince = false;
    let sinceSeq = 0;

    try {
      const url = new URL(req.url ?? '/ws', 'http://localhost');
      const m = url.searchParams.get('matchId');
      if (m && m.trim().length > 0) matchId = m.trim();

      const sinceParam = url.searchParams.get('since');
      if (sinceParam !== null && sinceParam.trim() !== '') {
        const parsed = Number(sinceParam);
        if (Number.isFinite(parsed) && parsed >= 0) {
          hasSince = true;
          sinceSeq = Math.floor(parsed);
        }
      }
    } catch {
      // Fall back to defaults
    }

    const sub: ClientSubscription = {
      ws,
      matchId,
      replaying: true,
      buffer: [],
      lastSentSeq: hasSince ? sinceSeq : 0,
    };

    // Register synchronously before starting async PostgreSQL replay
    addToRoom(sub);

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('close', () => {
      removeClient(ws);
    });

    ws.on('error', () => {
      removeClient(ws);
    });

    void replayAndPromote(sub, hasSince, sinceSeq);
  }

  wss.on('connection', handleConnection);

  // Heartbeat ping every 25s to reap dead connections
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      const ws = socket as ExtendedSocket;
      if (ws.isAlive === false) {
        removeClient(ws);
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        removeClient(ws);
        ws.terminate();
      }
    }
  }, 25000);
  heartbeat.unref?.();

  function broadcastBall(event: BallWsEvent): void {
    const room = rooms.get(event.matchId);
    if (!room || room.size === 0) return;

    for (const sub of room) {
      if (sub.ws.readyState !== WebSocket.OPEN) {
        removeClient(sub.ws);
        continue;
      }
      if (sub.replaying) {
        sub.buffer.push(event);
        continue;
      }
      if (event.seq <= sub.lastSentSeq) continue;
      if (safeSend(sub.ws, event)) {
        sub.lastSentSeq = event.seq;
      }
    }
  }

  function broadcastEvent(matchId: string, payload: unknown): void {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;

    for (const sub of room) {
      if (sub.ws.readyState !== WebSocket.OPEN) {
        removeClient(sub.ws);
        continue;
      }
      safeSend(sub.ws, payload);
    }
  }

  function getClientCount(matchId?: string): number {
    if (matchId) return rooms.get(matchId)?.size ?? 0;
    return clients.size;
  }

  function close(): Promise<void> {
    clearInterval(heartbeat);
    for (const socket of wss.clients) {
      try {
        socket.terminate();
      } catch {
        // ignore
      }
    }
    rooms.clear();
    clients.clear();
    return new Promise((resolve) => {
      wss.close(() => resolve());
    });
  }

  return {
    wss,
    broadcastBall,
    broadcastEvent,
    getClientCount,
    close,
  };
}

export type WsHub = ReturnType<typeof createWsHub>;
