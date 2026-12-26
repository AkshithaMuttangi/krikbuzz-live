import { Link } from 'react-router-dom';
import { ArrowRight, MessageSquare, Radio, Sparkles, Target, Trophy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { MatchSummary } from '../types';
import { teamInitials } from '../lib/format';

export function HomePage() {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await apiRequest<{ matches: MatchSummary[] }>('/api/matches');
        if (!active) return;
        setMatches(res.matches);
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load live matches');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    const timer = window.setInterval(() => void load(), 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const demoMatch = matches.find((m) => m.id === 'demo') ?? matches[0];

  return (
    <div className="space-y-8">
      {/* Hero section */}
      <section className="kb-card p-6 sm:p-8 lg:p-10 relative overflow-hidden">
        <div
          className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full opacity-20 blur-3xl"
          style={{ background: 'radial-gradient(circle, #10b981, transparent 70%)' }}
        />

        <div className="max-w-2xl space-y-4">
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400 live-dot" />
            Real-Time Cricket Match Centre
          </span>
          <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.1]">
            Every ball live.{' '}
            <span className="text-emerald-400">Zero gaps.</span> Grounded AI.
          </h1>
          <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
            Watch the always-live demo match with WebSocket replay recovery, instant AI ball
            commentary, over-run predictions, moderated fan chat, and a PostgreSQL-grounded match
            assistant.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link to="/match/demo" className="kb-btn-primary">
              <Radio className="h-4 w-4" />
              Open Live Match Centre
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link to="/predictions" className="kb-btn-secondary">
              <Target className="h-4 w-4 text-emerald-400" />
              Make a Prediction
            </Link>
          </div>
        </div>
      </section>

      {/* Featured Match Listing */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">Live Matches</h2>
          <span className="text-xs text-slate-400">Auto-refreshes every 3s</span>
        </div>

        {loading ? (
          <div className="kb-card p-8 text-center text-sm text-slate-400">
            Loading live matches...
          </div>
        ) : error ? (
          <div role="alert" className="kb-card p-6 text-center text-sm text-rose-300">
            {error}
          </div>
        ) : !demoMatch ? (
          <div className="kb-card p-8 text-center text-sm text-slate-400">
            No live matches available right now.
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {matches.map((match) => (
              <Link
                key={match.id}
                to={`/match/${match.id}`}
                className="kb-card p-5 space-y-4 hover:border-emerald-500/45 transition group block"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 px-2.5 py-0.5 text-[11px] font-bold uppercase text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 live-dot" />
                    {match.paused ? 'Paused' : 'Live'}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    ID: {match.id} • Innings {match.displayInnings} • Cycle #{match.cycle}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/20 text-xs font-bold text-emerald-300">
                        {teamInitials(match.battingTeam)}
                      </span>
                      <span className="text-base font-bold text-white group-hover:text-emerald-300 transition">
                        {match.battingTeam}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5 text-slate-400">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800 text-xs font-bold text-slate-300">
                        {teamInitials(match.bowlingTeam)}
                      </span>
                      <span className="text-sm">{match.bowlingTeam}</span>
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="font-mono text-3xl font-extrabold text-white">
                      {match.runs}
                      <span className="text-orange-400">/{match.wickets}</span>
                    </div>
                    <div className="font-mono text-xs text-slate-300">
                      {match.overs} ov • RR {match.runRate.toFixed(2)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-slate-800/80 pt-3 text-xs text-slate-400">
                  <span>
                    {match.target
                      ? `Target: ${match.target}`
                      : `Seq #${match.lastSeq} • ${match.oversPerInnings} overs/innings`}
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-400">
                    Enter Match Centre <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Feature shortcuts */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            to: '/predictions',
            icon: Target,
            title: 'Over Predictions',
            desc: 'Predict 0–5, 6–10, or 11+ runs before the over starts.',
          },
          {
            to: '/leaderboard',
            icon: Trophy,
            title: 'Live Leaderboard',
            desc: 'Score 10 pts exact, 3 pts adjacent. Auto-scored on completion.',
          },
          {
            to: '/chat',
            icon: MessageSquare,
            title: 'Moderated Chat',
            desc: 'Real-time fan banter with 5/10s rate limits & AI moderation.',
          },
          {
            to: '/ask',
            icon: Sparkles,
            title: 'Ask the Match',
            desc: 'Facts queried straight from PostgreSQL and verbalized by AI.',
          },
        ].map(({ to, icon: Icon, title, desc }) => (
          <Link
            key={to}
            to={to}
            className="kb-card p-4 space-y-2 hover:border-emerald-500/40 transition block"
          >
            <Icon className="h-5 w-5 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">{title}</h3>
            <p className="text-xs text-slate-400 leading-relaxed">{desc}</p>
          </Link>
        ))}
      </section>
    </div>
  );
}
