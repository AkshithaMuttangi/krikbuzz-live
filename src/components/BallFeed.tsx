import { Sparkles } from 'lucide-react';
import type { BallItem } from '../types';
import { formatBallBadge, formatTime } from '../lib/format';

export function BallFeed({ balls, maxItems = 25 }: { balls: BallItem[]; maxItems?: number }) {
  const items = balls.slice(0, maxItems);

  return (
    <section className="kb-card flex flex-col">
      <div className="flex items-center justify-between border-b border-slate-800/80 px-5 py-3.5">
        <div>
          <h2 className="text-base font-bold text-white">Ball-by-Ball Commentary</h2>
          <p className="text-xs text-slate-400">
            Live deliveries stream immediately; AI commentary attaches asynchronously.
          </p>
        </div>
        <span className="rounded-full bg-slate-800 px-2.5 py-1 font-mono text-[11px] text-slate-300">
          {items.length} balls
        </span>
      </div>

      {items.length === 0 ? (
        <div className="p-8 text-center text-sm text-slate-400">
          Waiting for the simulator to bowl the first delivery...
        </div>
      ) : (
        <ul className="divide-y divide-slate-800/60 max-h-[540px] overflow-y-auto">
          {items.map((ball) => {
            const badge = formatBallBadge(ball);
            return (
              <li
                key={ball.seq}
                className="flex items-start gap-3.5 px-5 py-3.5 hover:bg-slate-900/50 transition animate-slide-in"
              >
                <div className="flex flex-col items-center gap-1 pt-0.5 shrink-0">
                  <span
                    className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full px-1.5 font-mono text-xs ${badge.className}`}
                  >
                    {badge.label}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {ball.over}.{ball.ball}
                  </span>
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-white">
                      {ball.bowler} <span className="font-normal text-slate-400">to</span>{' '}
                      {ball.batter}
                      {ball.isWicket && (
                        <span className="ml-2 rounded bg-orange-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-orange-300">
                          Out ({ball.dismissalType ?? 'wicket'})
                        </span>
                      )}
                      {!ball.isLegal && (
                        <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
                          {ball.extraType?.replace('_', ' ')}
                        </span>
                      )}
                    </p>
                    <span className="font-mono text-[10px] text-slate-500">
                      #{ball.seq} • {formatTime(ball.createdAt)}
                    </span>
                  </div>

                  {ball.commentary ? (
                    <p className="flex items-start gap-1.5 text-xs leading-relaxed text-slate-300">
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400/80" />
                      <span>{ball.commentary}</span>
                    </p>
                  ) : (
                    <p className="text-xs italic text-slate-500">Generating commentary...</p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
