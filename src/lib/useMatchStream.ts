import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { BallItem, ChatMessage, LeaderboardEntry, MatchDetail } from '../types';

export type WsStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

function buildWsUrl(matchId: string, since?: number): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({ matchId });
  if (since !== undefined && since >= 0) {
    params.set('since', String(since));
  }
  return `${proto}//${window.location.host}/ws?${params.toString()}`;
}

export function useMatchStream(matchId = 'demo') {
  const [detail, setDetail] = useState<MatchDetail | null>(null);
  const [balls, setBalls] = useState<BallItem[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsStatus>('connecting');
  const [replayedCount, setReplayedCount] = useState(0);

  const lastSeqRef = useRef<number>(0);
  const seenSeqsRef = useRef<Set<number>>(new Set());
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const refreshDetail = useCallback(async () => {
    try {
      const data = await apiRequest<MatchDetail>(`/api/matches/${encodeURIComponent(matchId)}`);
      if (!mountedRef.current) return;
      setDetail(data);
      setError(null);
      if (data.match.lastSeq > lastSeqRef.current && seenSeqsRef.current.size === 0) {
        lastSeqRef.current = data.match.lastSeq;
      }
      if (data.recentBalls.length > 0 && seenSeqsRef.current.size === 0) {
        const sorted = [...data.recentBalls].sort((a, b) => b.seq - a.seq);
        for (const b of sorted) seenSeqsRef.current.add(b.seq);
        lastSeqRef.current = Math.max(lastSeqRef.current, sorted[0].seq);
        setBalls(sorted);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load match');
    }
  }, [matchId]);

  const refreshLeaderboard = useCallback(async () => {
    try {
      const data = await apiRequest<{ leaderboard: LeaderboardEntry[] }>(
        `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
      );
      if (!mountedRef.current) return;
      setLeaderboard(data.leaderboard);
    } catch {
      // keep existing leaderboard on transient error
    }
  }, [matchId]);

  const refreshChat = useCallback(async () => {
    try {
      const data = await apiRequest<{ messages: ChatMessage[] }>(
        `/api/matches/${encodeURIComponent(matchId)}/chat`
      );
      if (!mountedRef.current) return;
      setMessages(data.messages);
    } catch {
      // keep existing chat on transient error
    }
  }, [matchId]);

  useEffect(() => {
    mountedRef.current = true;
    setLoading(true);
    seenSeqsRef.current.clear();
    lastSeqRef.current = 0;

    Promise.all([refreshDetail(), refreshLeaderboard(), refreshChat()]).finally(() => {
      if (mountedRef.current) setLoading(false);
    });

    let attempt = 0;

    function connect(isReconnect: boolean) {
      if (!mountedRef.current) return;
      setWsStatus(isReconnect ? 'reconnecting' : 'connecting');

      const since = isReconnect && lastSeqRef.current > 0 ? lastSeqRef.current : undefined;
      const ws = new WebSocket(buildWsUrl(matchId, since));
      wsRef.current = ws;

      ws.onopen = () => {
        if (!mountedRef.current) return;
        attempt = 0;
        setWsStatus('live');
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current) return;
        try {
          const payload = JSON.parse(String(event.data));
          if (payload.type === 'ball') {
            const incoming = payload as BallItem & { type: 'ball' };
            if (seenSeqsRef.current.has(incoming.seq)) return;
            seenSeqsRef.current.add(incoming.seq);
            if (isReconnect && incoming.seq > lastSeqRef.current) {
              setReplayedCount((c) => c + 1);
            }
            if (incoming.seq > lastSeqRef.current) {
              lastSeqRef.current = incoming.seq;
            }

            setBalls((prev) => {
              const next = [incoming, ...prev];
              next.sort((a, b) => b.seq - a.seq);
              return next.slice(0, 60);
            });

            // Sync scoreboard & batting/bowling stats cleanly from backend
            void refreshDetail();
            if (incoming.isLegal && incoming.ball === 6) {
              void refreshLeaderboard();
            }
          } else if (payload.type === 'commentary') {
            const { seq, text, source } = payload as {
              seq: number;
              text: string;
              source?: 'gemini' | 'fallback';
            };
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === seq ? { ...b, commentary: text, commentarySource: source } : b
              )
            );
          } else if (payload.type === 'chat' && payload.message) {
            const msg = payload.message as ChatMessage;
            setMessages((prev) => {
              if (prev.some((m) => m.id === msg.id)) return prev;
              return [...prev.slice(-99), msg];
            });
          } else if (payload.type === 'leaderboard' && Array.isArray(payload.leaderboard)) {
            setLeaderboard(payload.leaderboard as LeaderboardEntry[]);
          } else if (payload.type === 'sim_status') {
            void refreshDetail();
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (!mountedRef.current) return;
        wsRef.current = null;
        attempt += 1;
        setWsStatus(attempt > 5 ? 'offline' : 'reconnecting');
        const delay = Math.min(5000, 600 * attempt);
        reconnectTimerRef.current = window.setTimeout(() => connect(true), delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    // Start WS right after initial snapshot fetch kicks off
    const startTimer = window.setTimeout(() => connect(false), 100);

    return () => {
      mountedRef.current = false;
      window.clearTimeout(startTimer);
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [matchId, refreshChat, refreshDetail, refreshLeaderboard]);

  return {
    detail,
    balls,
    messages,
    leaderboard,
    loading,
    error,
    wsStatus,
    replayedCount,
    lastSeq: lastSeqRef.current,
    refreshDetail,
    refreshLeaderboard,
    refreshChat,
  };
}
