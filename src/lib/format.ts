import type { BallItem } from '../types';

export function formatBallBadge(ball: BallItem): {
  label: string;
  className: string;
  title: string;
} {
  if (ball.isWicket) {
    return {
      label: 'W',
      className: 'bg-orange-500 text-slate-950 font-bold ring-1 ring-orange-300/60',
      title: `Wicket (${ball.dismissalType ?? 'out'})`,
    };
  }
  if (ball.extraType === 'wide') {
    return {
      label: `${ball.extras}wd`,
      className: 'bg-amber-500/20 text-amber-300 border border-amber-500/40 font-semibold',
      title: 'Wide ball (illegal delivery)',
    };
  }
  if (ball.extraType === 'no_ball') {
    return {
      label: ball.runs > 0 ? `${ball.runs}+nb` : 'nb',
      className: 'bg-amber-500/20 text-amber-300 border border-amber-500/40 font-semibold',
      title: 'No-ball (illegal delivery)',
    };
  }
  if (ball.extraType === 'bye') {
    return {
      label: `${ball.extras}b`,
      className: 'bg-sky-500/20 text-sky-300 border border-sky-500/40 font-semibold',
      title: 'Bye',
    };
  }
  if (ball.extraType === 'leg_bye') {
    return {
      label: `${ball.extras}lb`,
      className: 'bg-sky-500/20 text-sky-300 border border-sky-500/40 font-semibold',
      title: 'Leg-bye',
    };
  }
  if (ball.runs === 6) {
    return {
      label: '6',
      className: 'bg-emerald-500 text-slate-950 font-bold ring-1 ring-emerald-300/70',
      title: 'Six!',
    };
  }
  if (ball.runs === 4) {
    return {
      label: '4',
      className: 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/50 font-bold',
      title: 'Four!',
    };
  }
  if (ball.runs === 0) {
    return {
      label: '•',
      className: 'bg-slate-800 text-slate-400 border border-slate-700 font-semibold',
      title: 'Dot ball',
    };
  }
  return {
    label: String(ball.runs),
    className: 'bg-slate-700/70 text-slate-100 border border-slate-600/60 font-semibold',
    title: `${ball.runs} run(s)`,
  };
}

export function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export function teamInitials(name: string): string {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
}

export function displayOverNumber(zeroBasedOver: number): number {
  return zeroBasedOver + 1;
}
