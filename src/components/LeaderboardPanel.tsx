import { Trophy } from 'lucide-react';
import type { LeaderboardEntry } from '../types';
import { useAuth } from '../context/AuthContext';

export function LeaderboardPanel({
  entries,
  limit,
}: {
  entries: LeaderboardEntry[];
  limit?: number;
}) {
  const { user } = useAuth();
  const visible = limit ? entries.slice(0, limit) : entries;

  return (
    <section className="kb-card p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-base font-bold text-white">
          <Trophy className="h-4 w-4 text-amber-400" />
          Leaderboard
        </h2>
        <span className="text-xs text-slate-400">{entries.length} player{entries.length === 1 ? '' : 's'}</span>
      </div>

      {visible.length === 0 ? (
        <div className="kb-card-subtle p-6 text-center text-xs text-slate-400">
          No predictions yet. Submit the first over-run prediction to take #1!
        </div>
      ) : (
        <ul className="space-y-2">
          {visible.map((entry) => {
            const isMe = user?.id === entry.userId;
            return (
              <li
                key={entry.userId}
                className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm ${
                  isMe
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-slate-800/80 bg-slate-900/60'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
                      entry.rank === 1
                        ? 'bg-amber-400 text-slate-950'
                        : entry.rank === 2
                          ? 'bg-slate-300 text-slate-950'
                          : entry.rank === 3
                            ? 'bg-orange-500/80 text-slate-950'
                            : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {entry.rank}
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate">
                      {entry.name} {isMe && <span className="text-xs text-emerald-400">(You)</span>}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {entry.predictionsCount} pred • {entry.exactCount} exact • {entry.adjacentCount} adj
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono text-base font-extrabold text-emerald-300">
                    {entry.points}
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">pts</div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
