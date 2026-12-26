import { AskPanel } from '../components/AskPanel';
import { useMatchStream } from '../lib/useMatchStream';
import { Scoreboard } from '../components/Scoreboard';

export function AskPage() {
  const { detail, wsStatus } = useMatchStream('demo');

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold text-white">Ask the Match</h1>
        <p className="text-sm text-slate-400">
          Ask questions about the live demo match. Every answer is computed from PostgreSQL first so AI never fabricates numbers.
        </p>
      </div>
      {detail && <Scoreboard detail={detail} wsStatus={wsStatus} />}
      <AskPanel matchId="demo" />
    </div>
  );
}
