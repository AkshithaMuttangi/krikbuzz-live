import { useState } from 'react';
import { FastForward, Pause, Play, Shield } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { MatchSummary } from '../types';

export function AdminControlBar({
  match,
  onUpdated,
}: {
  match: MatchSummary;
  onUpdated: () => void;
}) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!user || user.role !== 'admin') return null;

  async function sendAction(body: Record<string, unknown>, label: string) {
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/matches/${encodeURIComponent(match.id)}/simulate`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setFeedback(label);
      onUpdated();
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Admin action failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-orange-500/35 bg-orange-500/[0.07] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-xs font-semibold text-orange-200">
        <Shield className="h-4 w-4 text-orange-400" />
        <span>Admin Simulator Controls</span>
        {feedback && <span className="font-normal text-slate-300">• {feedback}</span>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void sendAction({ action: 'step' }, 'Bowled 1 delivery')}
          className="kb-btn-secondary py-1.5 px-3 text-xs"
        >
          <FastForward className="h-3.5 w-3.5 text-emerald-400" /> Step Ball
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void sendAction({ action: 'step', forceOutcome: '6' }, 'Bowled a SIX!')}
          className="kb-btn-secondary py-1.5 px-2.5 text-xs"
        >
          +6
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void sendAction({ action: 'step', forceOutcome: '4' }, 'Bowled a FOUR!')}
          className="kb-btn-secondary py-1.5 px-2.5 text-xs"
        >
          +4
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void sendAction({ action: 'step', forceOutcome: 'wicket' }, 'Wicket triggered')}
          className="kb-btn-secondary py-1.5 px-2.5 text-xs text-orange-300"
        >
          Wicket
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void sendAction({ action: 'step', forceOutcome: 'wide' }, 'Wide bowled')}
          className="kb-btn-secondary py-1.5 px-2.5 text-xs text-amber-300"
        >
          Wide
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void sendAction(
              { action: match.paused ? 'resume' : 'pause' },
              match.paused ? 'Simulator resumed' : 'Simulator paused'
            )
          }
          className="kb-btn-secondary py-1.5 px-3 text-xs"
        >
          {match.paused ? (
            <>
              <Play className="h-3.5 w-3.5 text-emerald-400" /> Resume
            </>
          ) : (
            <>
              <Pause className="h-3.5 w-3.5 text-amber-400" /> Pause
            </>
          )}
        </button>
      </div>
    </section>
  );
}
