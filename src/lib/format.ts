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
      className: 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 font-semibold',
      title: 'Bye',
    };
  }
  if (ball.extraType === 'leg_bye') {
    return {
      label: `${ball.extras}lb`,
      className: 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 font-semibold',
      title: 'Leg-bye',
    };
  }
  if (ball.runs === 6) {
    return {
      label: '6',
      className: 'bg-[#2563EB] text-white font-bold ring-1 ring-[#60A5FA]/70',
      title: 'Six!',
    };
  }
  if (ball.runs === 4) {
    return {
      label: '4',
      className: 'bg-blue-500/20 text-blue-300 border border-blue-400/50 font-bold',
      title: 'Four!',
    };
  }
  if (ball.runs === 0) {
    return {
      label: '•',
      className: 'bg-[#14223B] text-slate-400 border border-[#263B5C] font-semibold',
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
