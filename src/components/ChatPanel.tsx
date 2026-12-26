import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { MessageSquare, Send, ShieldCheck } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { ChatMessage } from '../types';
import { formatTime } from '../lib/format';

export function ChatPanel({
  matchId,
  messages,
  onSent,
  tall = false,
}: {
  matchId: string;
  messages: ChatMessage[];
  onSent?: () => void;
  tall?: boolean;
}) {
  const { user } = useAuth();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || !user) return;
    setSending(true);
    setError(null);
    try {
      await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
        method: 'POST',
        body: JSON.stringify({ text: trimmed }),
      });
      setText('');
      onSent?.();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setError(`Blocked by AI moderation: ${err.message}`);
        } else if (err.status === 503) {
          setError(`Moderation unavailable: ${err.message}`);
        } else if (err.status === 429) {
          setError(`Rate limited: ${err.message}`);
        } else {
          setError(err.message);
        }
      } else {
        setError('Failed to send message');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="kb-card flex flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-800/80 px-5 py-3.5">
        <h2 className="flex items-center gap-2 text-base font-bold text-white">
          <MessageSquare className="h-4 w-4 text-emerald-400" />
          Live Fan Chat
        </h2>
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300">
          <ShieldCheck className="h-3 w-3" /> AI Moderated
        </span>
      </div>

      <div
        className={`flex-1 space-y-2.5 overflow-y-auto px-4 py-3 ${
          tall ? 'h-[420px]' : 'h-[260px]'
        }`}
      >
        {messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-500">
            No messages yet. Cheer on the teams!
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = user && (msg.userId === user.id || msg.user === user.name);
            return (
              <div
                key={msg.id}
                className={`rounded-xl border px-3 py-2 text-sm animate-slide-in ${
                  isMine
                    ? 'border-emerald-500/30 bg-emerald-500/10'
                    : 'border-slate-800/80 bg-slate-900/70'
                }`}
              >
                <div className="mb-0.5 flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-emerald-300">{msg.user}</span>
                  <span className="font-mono text-slate-500">{formatTime(msg.createdAt)}</span>
                </div>
                <p className="text-slate-100 break-words">{msg.text}</p>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      <div className="border-t border-slate-800/80 p-3 space-y-2">
        {error && (
          <p
            role="alert"
            className="rounded-lg border border-orange-500/40 bg-orange-500/10 px-3 py-1.5 text-xs text-orange-300"
          >
            {error}
          </p>
        )}

        {user ? (
          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <label htmlFor={`chat-input-${tall ? 'full' : 'mini'}`} className="sr-only">
              Chat message
            </label>
            <input
              id={`chat-input-${tall ? 'full' : 'mini'}`}
              type="text"
              maxLength={300}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Say something about the match... (5/10s limit)"
              className="kb-input py-2 text-sm"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              className="kb-btn-primary px-3 py-2 shrink-0"
              aria-label="Send message"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        ) : (
          <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
            <span>Sign in to join the live chat.</span>
            <Link to="/login" className="text-emerald-400 font-semibold hover:underline">
              Login
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}
