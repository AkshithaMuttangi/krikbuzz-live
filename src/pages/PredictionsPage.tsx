import { Loader2 } from 'lucide-react';
import { useMatchStream } from '../lib/useMatchStream';
import { PredictionWidget } from '../components/PredictionWidget';
import { LeaderboardPanel } from '../components/LeaderboardPanel';
import { Scoreboard } from '../components/Scoreboard';

export function PredictionsPage() {
  const { detail, leaderboard, loading, error, wsStatus, refreshLeaderboard } =
    useMatchStream('demo');

  if (loading) {
    return (
      <div className="kb-card flex items-center justify-center gap-3 p-12 text-slate-300">
        <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
        <span>Loading predictions...</span>
      </div>
    );
  }

  if (error || !detail) {
    return <div className="kb-card p-8 text-center text-rose-300">{error ?? 'Match unavailable'}</div>;
  }

  return (
    <div className="space-y-5">
      <Scoreboard detail={detail} wsStatus={wsStatus} />
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <PredictionWidget match={detail.match} onPredicted={() => void refreshLeaderboard()} />
        </div>
        <div className="lg:col-span-5">
          <LeaderboardPanel entries={leaderboard} limit={10} />
        </div>
      </div>
    </div>
  );
}
