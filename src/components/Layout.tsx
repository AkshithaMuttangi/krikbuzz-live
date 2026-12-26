import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Home,
  LogIn,
  LogOut,
  MessageSquare,
  Radio,
  Sparkles,
  Target,
  Trophy,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { ReactNode } from 'react';

const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/match/demo', label: 'Match Centre', icon: Radio },
  { to: '/predictions', label: 'Predictions', icon: Target },
  { to: '/leaderboard', label: 'Leaderboard', icon: Trophy },
  { to: '/chat', label: 'Fan Chat', icon: MessageSquare },
  { to: '/ask', label: 'Ask AI', icon: Sparkles },
];

export function Layout({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  function isActive(to: string): boolean {
    if (to === '/') return location.pathname === '/';
    return location.pathname.startsWith(to);
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#06090f] text-slate-100">
      {/* Subtle radial atmosphere */}
      <div
        className="pointer-events-none fixed inset-0 -z-10"
        style={{
          background:
            'radial-gradient(circle at 18% 0%, rgba(16, 185, 129, 0.12), transparent 36%), radial-gradient(circle at 82% 8%, rgba(56, 189, 248, 0.08), transparent 32%), radial-gradient(circle at 50% 100%, rgba(249, 115, 22, 0.05), transparent 40%)',
        }}
      />

      {/* Top Header */}
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#06090f]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          {/* Brand */}
          <Link to="/" className="flex items-center gap-2.5 shrink-0 group">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 group-hover:bg-emerald-500/25 transition">
              <Activity className="h-5 w-5" />
            </div>
            <div className="flex flex-col leading-none">
              <span className="text-base font-extrabold tracking-tight text-white">
                KRIKBUZZ <span className="text-emerald-400">LIVE</span>
              </span>
              <span className="mt-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 live-dot" />
                Live Match Engine
              </span>
            </div>
          </Link>

          {/* Desktop nav */}
          <nav className="hidden lg:flex items-center gap-1" aria-label="Primary navigation">
            {NAV_ITEMS.map(({ to, label, icon: Icon }) => {
              const active = isActive(to);
              return (
                <Link
                  key={to}
                  to={to}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
                    active
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'text-slate-300 hover:bg-slate-800/70 hover:text-white border border-transparent'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </Link>
              );
            })}
          </nav>

          {/* User actions */}
          <div className="flex items-center gap-2 shrink-0">
            {user ? (
              <>
                <Link
                  to="/profile"
                  className="flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/80 px-3 py-1.5 text-sm hover:border-emerald-500/40 transition"
                >
                  <UserIcon className="h-4 w-4 text-emerald-400" />
                  <span className="hidden sm:inline font-medium text-white max-w-[120px] truncate">
                    {user.name}
                  </span>
                  {user.role === 'admin' && (
                    <span className="rounded-md bg-orange-500/20 border border-orange-500/40 px-1.5 py-0.5 text-[10px] font-bold uppercase text-orange-300">
                      Admin
                    </span>
                  )}
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    logout();
                    navigate('/login');
                  }}
                  title="Logout"
                  className="flex items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900/80 p-2 text-slate-300 hover:border-slate-500 hover:text-white transition cursor-pointer"
                  aria-label="Log out"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <Link to="/login" className="kb-btn-secondary py-1.5 px-3 text-sm">
                  <LogIn className="h-4 w-4" />
                  <span>Login</span>
                </Link>
                <Link to="/signup" className="kb-btn-primary py-1.5 px-3 text-sm hidden sm:inline-flex">
                  Sign Up
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 pb-24 sm:px-6 lg:pb-10">
        {children}
      </main>

      {/* Mobile bottom nav */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 inset-x-0 z-40 flex lg:hidden items-center justify-around border-t border-slate-800/90 bg-[#080d18]/95 backdrop-blur-md px-1 py-2"
      >
        {NAV_ITEMS.slice(0, 5).map(({ to, label, icon: Icon }) => {
          const active = isActive(to);
          return (
            <Link
              key={to}
              to={to}
              className={`flex flex-col items-center gap-0.5 rounded-lg px-2.5 py-1 text-[10px] font-medium transition ${
                active ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{label === 'Match Centre' ? 'Live' : label === 'Leaderboard' ? 'Ranks' : label}</span>
            </Link>
          );
        })}
        <Link
          to="/ask"
          className={`flex flex-col items-center gap-0.5 rounded-lg px-2.5 py-1 text-[10px] font-medium transition ${
            isActive('/ask') ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Sparkles className="h-4 w-4" />
          <span>Ask AI</span>
        </Link>
      </nav>
    </div>
  );
}
