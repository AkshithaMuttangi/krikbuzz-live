import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LogOut, Shield, Trophy, User as UserIcon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import type { PredictionItem } from '../types';
import { displayOverNumber } from '../lib/format';

export function ProfilePage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [predictions, setPredictions] = useState<PredictionItem[]>([]);

  useEffect(() => {
    if (!user) return;
    apiRequest<{ predictions: PredictionItem[] }>('/api/matches/demo/predictions')
      .then((res) => setPredictions(res.predictions))
      .catch(() => undefined);
  }, [user]);

  if (!user) {
    return (
      <div className="mx-auto max-w-md kb-card p-8 text-center space-y-4">
        <UserIcon className="h-10 w-10 text-slate-500 mx-auto" />
        <h1 className="text-xl font-bold text-white">Sign in to view your profile</h1>
        <div className="flex justify-center gap-3">
          <Link to="/login" className="kb-btn-primary">
            Login
          </Link>
          <Link to="/signup" className="kb-btn-secondary">
            Sign Up
          </Link>
        </div>
      </div>
    );
  }

  const totalPoints = predictions.reduce((acc, p) => acc + p.points, 0);
  const exactCount = predictions.filter((p) => p.scored && p.points === 10).length;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="kb-card p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xl font-extrabold">
            {user.name.slice(0, 2).toUpperCase()}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-extrabold text-white">{user.name}</h1>
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                  user.role === 'admin'
                    ? 'bg-orange-500/20 border border-orange-500/40 text-orange-300'
                    : 'bg-emerald-500/15 border border-emerald-500/35 text-emerald-300'
                }`}
              >
                {user.role === 'admin' && <Shield className="h-3 w-3" />}
                {user.role}
              </span>
            </div>
            <p className="text-sm text-slate-400">{user.email}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            logout();
            navigate('/login');
          }}
          className="kb-btn-secondary"
        >
          <LogOut className="h-4 w-4" /> Logout
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="kb-card p-4">
          <div className="text-xs text-slate-400">Total Points</div>
          <div className="mt-1 font-mono text-2xl font-extrabold text-emerald-300">
            {totalPoints}
          </div>
        </div>
        <div className="kb-card p-4">
          <div className="text-xs text-slate-400">Predictions Made</div>
          <div className="mt-1 font-mono text-2xl font-extrabold text-white">
            {predictions.length}
          </div>
        </div>
        <div className="kb-card p-4">
          <div className="text-xs text-slate-400">Exact Hits (10 pts)</div>
          <div className="mt-1 font-mono text-2xl font-extrabold text-amber-300">
            {exactCount}
          </div>
        </div>
      </div>

      <section className="kb-card p-5 space-y-3">
        <h2 className="flex items-center gap-2 text-base font-bold text-white">
          <Trophy className="h-4 w-4 text-amber-400" />
          Prediction History (demo)
        </h2>
        {predictions.length === 0 ? (
          <p className="text-sm text-slate-400">
            You haven&apos;t made any predictions yet.{' '}
            <Link to="/predictions" className="text-emerald-400 hover:underline">
              Predict the next over →
            </Link>
          </p>
        ) : (
          <div className="space-y-2">
            {predictions.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2.5 text-sm"
              >
                <span className="font-mono text-slate-300">
                  Innings {p.innings} • Over {displayOverNumber(p.over)} — Bucket{' '}
                  <strong className="text-white">{p.bucket}</strong>
                </span>
                {p.scored ? (
                  <span className="font-mono text-emerald-300 font-bold">
                    Actual {p.actualRuns} → +{p.points} pts
                  </span>
                ) : (
                  <span className="text-xs text-amber-300">Pending</span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
