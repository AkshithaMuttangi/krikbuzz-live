import { Flame, Pause, Radio, ShieldAlert, TrendingUp, WifiOff } from 'lucide-react';
import type { BallItem, MatchDetail } from '../types';
import type { WsStatus } from '../lib/useMatchStream';
import { displayOverNumber, formatBallBadge, teamInitials } from '../lib/format';

interface ScoreboardProps {
  detail: MatchDetail;
  wsStatus: WsStatus;
  replayedCount?: number;
  liveBalls?: BallItem[];
}

export function Scoreboard({ detail, wsStatus, replayedCount = 0 }: ScoreboardProps) {
  const { match, currentBatters, currentBowler, lastSix, currentOver } = detail;
  const requiredRuns = match.target !== null ? Math.max(0, match.target - match.runs) : null;
  const ballsRemaining = Math.max(0, match.oversPerInnings * 6 - match.legalBalls);

  const statusMeta =
    wsStatus === 'live'
      ? { label: 'WS LIVE', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35', icon: Radio }
      : wsStatus === 'reconnecting'
        ? { label: 'RECONNECTING', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35', icon: ShieldAlert }
        : wsStatus === 'offline'
          ? { label: 'OFFLINE', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/35', icon: WifiOff }
          : { label: 'CONNECTING', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/35', icon: Radio };
  const StatusIcon = statusMeta.icon;

  return (
    <section className="kb-card overflow-hidden">
      {/* Top strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 bg-slate-950/40 px-5 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 px-2.5 py-1 text-xs font-bold text-emerald-300 uppercase tracking-wider">
            <span className={`h-2 w-2 rounded-full ${match.paused ? 'bg-amber-400' : 'bg-emerald-400 live-dot'}`} />
            {match.paused ? 'Paused' : 'Live'}
          </span>
          <span className="text-xs font-medium text-slate-300">
            Innings {match.displayInnings} • Cycle #{match.cycle} • {match.oversPerInnings}-Over Match
          </span>
          {match.paused && (
            <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
              <Pause className="h-3 w-3" /> Sim Paused
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {replayedCount > 0 && (
            <span className="rounded-full bg-sky-500/15 border border-sky-500/30 px-2.5 py-0.5 text-[11px] font-medium text-sky-300">
              Recovered {replayedCount} missed
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusMeta.cls}`}
          >
            <StatusIcon className="h-3 w-3" />
            {statusMeta.label}
          </span>
          <span className="font-mono text-[11px] text-slate-400">seq #{match.lastSeq}</span>
        </div>
      </div>

      {/* Main score display */}
      <div className="grid gap-6 p-5 lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-7 space-y-4">
          {/* Batting team */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500/25 to-sky-500/20 border border-emerald-400/35 text-lg font-extrabold text-emerald-300">
                {teamInitials(match.battingTeam)}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                    {match.battingTeam}
                  </h1>
                  <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                    Batting
                  </span>
                </div>
                <p className="text-xs text-slate-400">vs {match.bowlingTeam} (Bowling)</p>
              </div>
            </div>

            <div className="text-right">
              <div className="font-mono text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                {match.runs}
                <span className="text-orange-400">/{match.wickets}</span>
              </div>
              <div className="mt-0.5 flex items-center justify-end gap-3 text-xs text-slate-300 font-mono">
                <span>({match.overs} ov)</span>
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <TrendingUp className="h-3.5 w-3.5" /> RR {match.runRate.toFixed(2)}
                </span>
              </div>
            </div>
          </div>

          {/* 1st innings summary / Target banner */}
          {match.inningsOneSummary ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-2.5 text-xs">
              <span className="text-slate-300">
                1st Innings: <strong className="text-white">{match.inningsOneSummary.team}</strong>{' '}
                <span className="font-mono text-slate-200">
                  {match.inningsOneSummary.runs}/{match.inningsOneSummary.wickets} ({match.inningsOneSummary.overs})
                </span>
              </span>
              {requiredRuns !== null && (
                <span className="font-semibold text-orange-300">
                  Need {requiredRuns} run{requiredRuns === 1 ? '' : 's'} from {ballsRemaining} ball{ballsRemaining === 1 ? '' : 's'}
                </span>
              )}
            </div>
          ) : match.lastResult ? (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200">
              <Flame className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              <span>Previous result: {match.lastResult}</span>
            </div>
          ) : null}

          {/* Last 6 & Current Over */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="kb-card-subtle px-3.5 py-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Last 6 Deliveries
                </span>
                <span className="font-mono text-[10px] text-slate-500">Latest right</span>
              </div>
              {lastSix.length === 0 ? (
                <p className="text-xs text-slate-500">Waiting for first delivery...</p>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  {lastSix.map((b) => {
                    const badge = formatBallBadge(b);
                    return (
                      <span
                        key={b.seq}
                        title={`Seq #${b.seq} • ${badge.title}`}
                        className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 font-mono text-xs ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="kb-card-subtle px-3.5 py-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Current Over ({displayOverNumber(match.currentOverNumber)})
                </span>
                <span className="font-mono text-[10px] text-emerald-300">
                  {currentOver.reduce((acc, b) => acc + b.totalRuns, 0)} runs
                </span>
              </div>
              {currentOver.length === 0 ? (
                <p className="text-xs text-slate-500">New over about to begin...</p>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  {currentOver.map((b) => {
                    const badge = formatBallBadge(b);
                    return (
                      <span
                        key={b.seq}
                        title={`Over ${b.over}.${b.ball} • ${badge.title}`}
                        className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 font-mono text-xs ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Batters & Bowler */}
        <div className="lg:col-span-5 grid gap-3">
          {/* Current Batters */}
          <div className="kb-card-subtle overflow-hidden">
            <div className="grid grid-cols-12 border-b border-slate-800/80 px-3.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              <span className="col-span-5">Batter</span>
              <span className="col-span-2 text-right">R</span>
              <span className="col-span-1 text-right">B</span>
              <span className="col-span-2 text-right">4s/6s</span>
              <span className="col-span-2 text-right">SR</span>
            </div>
            <div className="divide-y divide-slate-800/50">
              {currentBatters.length === 0 ? (
                <div className="px-3.5 py-3 text-xs text-slate-500">Opening batters ready</div>
              ) : (
                currentBatters.map((batter) => (
                  <div
                    key={batter.name}
                    className={`grid grid-cols-12 items-center px-3.5 py-2.5 text-sm ${
                      batter.onStrike ? 'bg-emerald-500/[0.06]' : ''
                    }`}
                  >
                    <span className="col-span-5 flex items-center gap-1.5 font-medium text-white truncate">
                      <span className="truncate">{batter.name}</span>
                      {batter.onStrike && (
                        <span className="text-emerald-400 font-bold" title="On strike">
                          *
                        </span>
                      )}
                    </span>
                    <span className="col-span-2 text-right font-mono font-bold text-white">
                      {batter.runs}
                    </span>
                    <span className="col-span-1 text-right font-mono text-xs text-slate-400">
                      {batter.balls}
                    </span>
                    <span className="col-span-2 text-right font-mono text-xs text-slate-300">
                      {batter.fours}/{batter.sixes}
                    </span>
                    <span className="col-span-2 text-right font-mono text-xs text-emerald-300">
                      {batter.strikeRate.toFixed(0)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Current Bowler */}
          <div className="kb-card-subtle overflow-hidden">
            <div className="grid grid-cols-12 border-b border-slate-800/80 px-3.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              <span className="col-span-5">Bowler</span>
              <span className="col-span-2 text-right">O</span>
              <span className="col-span-2 text-right">R</span>
              <span className="col-span-1 text-right">W</span>
              <span className="col-span-2 text-right">ECON</span>
            </div>
            <div className="grid grid-cols-12 items-center px-3.5 py-2.5 text-sm">
              <span className="col-span-5 font-medium text-white truncate">
                {currentBowler.name}
              </span>
              <span className="col-span-2 text-right font-mono text-xs text-slate-300">
                {currentBowler.overs}
              </span>
              <span className="col-span-2 text-right font-mono text-xs text-slate-300">
                {currentBowler.runsConceded}
              </span>
              <span className="col-span-1 text-right font-mono font-bold text-orange-400">
                {currentBowler.wickets}
              </span>
              <span className="col-span-2 text-right font-mono text-xs text-sky-300">
                {currentBowler.economy.toFixed(1)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
