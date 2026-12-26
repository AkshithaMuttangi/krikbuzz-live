import { Loader2, Trophy } from 'lucide-react';
import { useMatchStream } from '../lib/useMatchStream';
import { LeaderboardPanel } from '../components/LeaderboardPanel';

export function LeaderboardPage() {
  const { leaderboard, loading, error } = useMatchStream('demo');

  if (loading) {
    return (
      <div className="kb-card flex items-center justify-center gap-3 p-12 text-slate-300">
        <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
        <span>Loading leaderboard...</span>
      </div>
    );
  }

  if (error) {
    return <div className="kb-card p-8 text-center text-rose-300">{error}</div>;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="kb-card p-6 flex items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold text-white">
            <Trophy className="h-6 w-6 text-amber-400" />
            Prediction Leaderboard
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Updated automatically inside a SQL transaction whenever an over completes.
          </p>
        </div>
        <div className="hidden sm:flex items-center gap-2 text-xs shrink-0">
          <span className="rounded-lg bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 text-emerald-300 font-semibold whitespace-nowrap">
            Exact: 10 pts
          </span>
          <span className="rounded-lg bg-sky-500/15 border border-sky-500/30 px-2.5 py-1 text-sky-300 font-semibold whitespace-nowrap">
            Adjacent: 3 pts
          </span>
        </div>
      </div>

      <LeaderboardPanel entries={leaderboard} />
    </div>
  );
}
