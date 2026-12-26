import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Lock, Target } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { MatchSummary, PredictionBucket, PredictionItem } from '../types';
import { displayOverNumber } from '../lib/format';

const BUCKETS: Array<{ value: PredictionBucket; label: string; desc: string }> = [
  { value: '0-5', label: '0–5', desc: 'Quiet over' },
  { value: '6-10', label: '6–10', desc: 'Steady over' },
  { value: '11+', label: '11+', desc: 'Big over' },
];

export function PredictionWidget({
  match,
  compact = false,
  onPredicted,
}: {
  match: MatchSummary;
  compact?: boolean;
  onPredicted?: () => void;
}) {
  const { user } = useAuth();
  const [predictions, setPredictions] = useState<PredictionItem[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Next predict-able over is always currentOverNumber + 1 (locked once its first ball begins)
  const targetOver = match.currentOverNumber + 1;
  const targetInnings = match.currentInnings;
  const isFinalOver = targetOver >= match.oversPerInnings;

  const loadPredictions = useCallback(async () => {
    if (!user) {
      setPredictions([]);
      return;
    }
    try {
      const data = await apiRequest<{ predictions: PredictionItem[] }>(
        `/api/matches/${encodeURIComponent(match.id)}/predictions`
      );
      setPredictions(data.predictions);
    } catch {
      // ignore transient error
    }
  }, [match.id, user]);

  useEffect(() => {
    void loadPredictions();
  }, [loadPredictions, match.currentOverNumber, match.currentInnings]);

  const existingForTarget = predictions.find(
    (p) => p.innings === targetInnings && p.over === targetOver
  );

  async function handleSubmit() {
    if (!user) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/matches/${encodeURIComponent(match.id)}/predictions`, {
        method: 'POST',
        body: JSON.stringify({
          innings: targetInnings,
          over: targetOver,
          bucket: selectedBucket,
        }),
      });
      setSuccess(
        `Locked in "${selectedBucket}" for Over ${displayOverNumber(targetOver)}!`
      );
      await loadPredictions();
      onPredicted?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not submit prediction');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="kb-card p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-white">
            <Target className="h-4 w-4 text-emerald-400" />
            Over-Run Prediction
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Exact = <span className="text-emerald-300 font-semibold">10 pts</span> • Adjacent ={' '}
            <span className="text-sky-300 font-semibold">3 pts</span>
          </p>
        </div>

        <span className="rounded-lg bg-slate-800/90 border border-slate-700 px-2.5 py-1 text-xs font-mono text-slate-200">
          {isFinalOver ? 'Innings Ending' : `Next: Over ${displayOverNumber(targetOver)}`}
        </span>
      </div>

      {!user ? (
        <div className="kb-card-subtle p-4 text-center space-y-2.5">
          <p className="text-xs text-slate-300">
            Log in as a fan to predict total runs for upcoming overs and climb the leaderboard.
          </p>
          <Link to="/login" className="kb-btn-primary text-xs py-2 px-4">
            Login to Predict
          </Link>
        </div>
      ) : isFinalOver ? (
        <div className="kb-card-subtle flex items-center gap-2.5 p-3.5 text-xs text-slate-300">
          <Lock className="h-4 w-4 text-amber-400 shrink-0" />
          <span>
            Final over of Innings {match.displayInnings} is underway. Next over predictions open when the next innings begins.
          </span>
        </div>
      ) : existingForTarget ? (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 flex items-center gap-2.5 text-sm text-emerald-200">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>
            You predicted <strong className="font-mono">{existingForTarget.bucket}</strong> runs for
            Over {displayOverNumber(targetOver)}. Waiting for it to complete!
          </span>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            {BUCKETS.map((b) => {
              const active = selectedBucket === b.value;
              return (
                <button
                  key={b.value}
                  type="button"
                  onClick={() => setSelectedBucket(b.value)}
                  className={`rounded-xl border p-3 text-center transition cursor-pointer ${
                    active
                      ? 'border-emerald-400 bg-emerald-500/20 text-white shadow-sm'
                      : 'border-slate-700/80 bg-slate-900/70 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  <div className="font-mono text-base font-bold">{b.label}</div>
                  <div className="mt-0.5 text-[10px] text-slate-400">{b.desc}</div>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            className="kb-btn-primary w-full"
          >
            {submitting
              ? 'Submitting...'
              : `Predict ${selectedBucket} runs for Over ${displayOverNumber(targetOver)}`}
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </p>
      )}
      {success && (
        <p className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          {success}
        </p>
      )}

      {/* Prediction history */}
      {user && predictions.length > 0 && (
        <div className="space-y-2 pt-1">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Your Predictions
          </h3>
          <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
            {predictions.slice(0, compact ? 4 : 15).map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-slate-300">
                    Inn {p.innings} • Ov {displayOverNumber(p.over)}
                  </span>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono font-semibold text-white">
                    {p.bucket}
                  </span>
                </div>
                {p.scored ? (
                  <div className="flex items-center gap-2">
                    <span className="text-slate-400">Actual: {p.actualRuns}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono font-bold ${
                        p.points === 10
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : p.points === 3
                            ? 'bg-sky-500/20 text-sky-300'
                            : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      +{p.points}
                    </span>
                  </div>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <Lock className="h-3 w-3" /> Pending
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
