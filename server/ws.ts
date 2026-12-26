import { WebSocketServer, WebSocket } from 'ws';
import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { DbInstance } from './db.js';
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
    seq: row.seq,
    matchId: row.match_id,
    innings: row.innings,
    over: row.over_number,
    ball: row.ball_number,
    runs: row.runs,
    extras: row.extras,
    extraType: row.extra_type,
    totalRuns: row.total_runs,
    isWicket: Boolean(row.is_wicket),
    isLegal: Boolean(row.is_legal),
    batter: row.batter,
    bowler: row.bowler,
    dismissalType: row.dismissal_type,
    createdAt: row.created_at,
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
 * WebSocket realtime hub implementing gapless, duplicate-free reconnect replay:
 * 1. Parse `matchId` and `since` from query string.
 * 2. Register socket in `replaying = true` mode so incoming live balls are buffered.
 * 3. Read all persisted balls with `seq > since` ordered ASC by `seq`.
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

    // Step 2: Register and buffer before querying SQLite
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

    try {
      if (hasSince) {
        // Step 3: Read all persisted balls strictly after `since` in ascending order
        const missedRows = db
          .prepare(`
            SELECT id, match_id, seq, innings, over_number, ball_number,
                   runs, extras, extra_type, total_runs, is_wicket, is_legal,
                   batter, bowler, dismissal_type, created_at
            FROM balls
            WHERE match_id = ? AND seq > ?
            ORDER BY seq ASC
          `)
          .all(matchId, sinceSeq) as BallRow[];

        // Step 4: Replay missed balls in ascending sequence order
        for (const row of missedRows) {
          if (ws.readyState !== WebSocket.OPEN) break;
          if (row.seq <= sub.lastSentSeq) continue;
          const evt = rowToBallWsEvent(row);
          if (safeSend(ws, evt)) {
            sub.lastSentSeq = row.seq;
          }
        }
      } else {
        // Fresh client without `since`: start streaming from current latest seq
        const row = db
          .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = ?')
          .get(matchId) as { max_seq: number } | undefined;
        sub.lastSentSeq = row?.max_seq ?? 0;
      }

      // Step 5: Flush buffered live events, sorted ascending and deduplicated
      if (sub.buffer.length > 0) {
        const sorted = sub.buffer.sort((a, b) => a.seq - b.seq);
        sub.buffer = [];
        for (const evt of sorted) {
          if (ws.readyState !== WebSocket.OPEN) break;
          if (evt.seq <= sub.lastSentSeq) continue;
          if (safeSend(ws, evt)) {
            sub.lastSentSeq = evt.seq;
          }
        }
      }
    } finally {
      // Step 6: Switch to live streaming
      sub.replaying = false;
      sub.buffer = [];
    }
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
