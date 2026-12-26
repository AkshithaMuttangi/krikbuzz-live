import { useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useMatchStream } from '../lib/useMatchStream';
import { Scoreboard } from '../components/Scoreboard';
import { BallFeed } from '../components/BallFeed';
import { PredictionWidget } from '../components/PredictionWidget';
import { LeaderboardPanel } from '../components/LeaderboardPanel';
import { ChatPanel } from '../components/ChatPanel';
import { AskPanel } from '../components/AskPanel';
import { AdminControlBar } from '../components/AdminControlBar';

export function MatchCentrePage() {
  const { id } = useParams<{ id: string }>();
  const matchId = id || 'demo';

  const {
    detail,
    balls,
    messages,
    leaderboard,
    loading,
    error,
    wsStatus,
    replayedCount,
    refreshDetail,
    refreshLeaderboard,
    refreshChat,
  } = useMatchStream(matchId);

  if (loading) {
    return (
      <div className="kb-card flex items-center justify-center gap-3 p-12 text-slate-300">
        <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
        <span>Connecting to live match centre...</span>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div role="alert" className="kb-card p-8 text-center space-y-3">
        <p className="text-base font-semibold text-rose-300">
          {error ?? 'Could not load match'}
        </p>
        <button type="button" onClick={() => void refreshDetail()} className="kb-btn-secondary">
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminControlBar match={detail.match} onUpdated={() => void refreshDetail()} />

      <Scoreboard
        detail={detail}
        wsStatus={wsStatus}
        replayedCount={replayedCount}
        liveBalls={balls}
      />

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left main column: Ball-by-ball + Ask the Match */}
        <div className="lg:col-span-7 space-y-5">
          <BallFeed balls={balls.length > 0 ? balls : detail.recentBalls} />
          <AskPanel matchId={matchId} compact />
        </div>

        {/* Right rail: Predictions + Leaderboard + Fan Chat */}
        <div className="lg:col-span-5 space-y-5">
          <PredictionWidget
            match={detail.match}
            compact
            onPredicted={() => void refreshLeaderboard()}
          />
          <LeaderboardPanel entries={leaderboard} limit={5} />
          <ChatPanel matchId={matchId} messages={messages} onSent={() => void refreshChat()} />
        </div>
      </div>
    </div>
  );
}
