import React, { useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppView } from './types/chess';
import { HomeView } from './views/HomeView';
import { AuthView } from './views/AuthView';
import { PlayArenaView } from './views/PlayArenaView';
import { DashboardView } from './views/DashboardView';
import { ClubsView } from './views/ClubsView';
import { TournamentsView } from './views/TournamentsView';
import { LeaguesView } from './views/LeaguesView';
import { LeaderboardsView } from './views/LeaderboardsView';
import { AwardsRewardsView } from './views/AwardsRewardsView';
import { SocialView } from './views/SocialView';
import { SettingsView } from './views/SettingsView';
import { AdminView } from './views/AdminView';
import { Menu, X, Sun, Moon, LogOut } from 'lucide-react';

const ChessKingdomShell: React.FC = () => {
  const { firebaseUser, authReady, playerProfile, userPrivate, isAdmin, theme, setTheme, logout } = useAuth();
  const [view, setView] = useState<AppView>('home');
  const [activeGameId, setActiveGameId] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  const navigate = (nextView: AppView, gameId?: string) => {
    setActiveGameId(gameId || null);
    setView(nextView);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const primaryNav: Array<{ id: AppView; label: string }> = [
    { id: 'play', label: 'Play' },
    { id: 'clubs', label: 'Clubs' },
    { id: 'tournaments', label: 'Tournaments' },
    { id: 'leagues', label: 'Leagues' },
    { id: 'leaderboards', label: 'Leaderboards' },
  ];

  const memberNav: Array<{ id: AppView; label: string; show: boolean }> = [
    { id: 'dashboard', label: 'Dashboard', show: Boolean(firebaseUser) },
    { id: 'awards', label: 'Awards & Rewards', show: true },
    { id: 'social', label: 'Community & Inbox', show: true },
    { id: 'settings', label: 'Settings', show: Boolean(firebaseUser) },
    { id: 'admin', label: 'Admin', show: Boolean(isAdmin) },
  ];

  if (authReady && userPrivate?.banned) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-zinc-950 p-6">
        <div className="max-w-md w-full rounded-xl border border-rose-500/30 bg-white dark:bg-zinc-900 p-8 text-center space-y-4">
          <h1 className="text-xl font-semibold text-rose-600 dark:text-rose-400">Account Suspended</h1>
          <p className="text-sm text-slate-600 dark:text-zinc-400">
            Your Chess Kingdom account has been suspended by a platform administrator.
          </p>
          <button
            type="button"
            onClick={logout}
            className="px-4 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 text-sm font-medium"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const renderView = () => {
    if (!authReady) {
      return (
        <div className="max-w-7xl mx-auto px-4 py-20 text-center text-sm text-slate-500 dark:text-zinc-400">
          Connecting to Chess Kingdom...
        </div>
      );
    }

    // Protected routes gate
    if ((view === 'dashboard' || view === 'settings' || view === 'admin') && !firebaseUser) {
      return <AuthView onNavigate={navigate} />;
    }

    if (firebaseUser && !firebaseUser.emailVerified && view !== 'home' && view !== 'leaderboards') {
      return <AuthView onNavigate={navigate} />;
    }

    switch (view) {
      case 'home':
        return <HomeView onNavigate={navigate} />;
      case 'auth':
        return <AuthView onNavigate={navigate} />;
      case 'play':
        return <PlayArenaView initialGameId={activeGameId} />;
      case 'dashboard':
        return <DashboardView onNavigate={navigate} />;
      case 'clubs':
        return <ClubsView onNavigate={navigate} />;
      case 'tournaments':
        return <TournamentsView onNavigate={navigate} />;
      case 'leagues':
        return <LeaguesView />;
      case 'leaderboards':
        return <LeaderboardsView />;
      case 'awards':
        return <AwardsRewardsView />;
      case 'social':
        return <SocialView onNavigate={navigate} />;
      case 'settings':
        return <SettingsView />;
      case 'admin':
        return <AdminView />;
      default:
        return <HomeView onNavigate={navigate} />;
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-zinc-950 dark:text-zinc-100">
      {/* Three-Zone Top Bar */}
      <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Title */}
          <button
            type="button"
            onClick={() => navigate('home')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-zinc-100 whitespace-nowrap shrink-0"
          >
            Chess Kingdom
          </button>

          {/* Zone 2: 5 Single-Line Navigation Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-zinc-400">
            {primaryNav.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 dark:hover:text-zinc-100 ${
                  view === item.id ? 'text-amber-600 dark:text-amber-500 underline underline-offset-4' : ''
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Primary Action + Mobile Drawer Toggle */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigate(firebaseUser ? 'dashboard' : 'auth')}
              className="hidden md:inline-flex px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              {firebaseUser ? (playerProfile?.username || 'Dashboard') : 'Sign In'}
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen((o) => !o)}
              aria-label="Toggle navigation menu"
              className="md:hidden p-2 rounded-lg border border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-200"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="md:hidden border-t border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-4 py-4 space-y-2">
            {[...primaryNav, ...memberNav.filter((m) => m.show)].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`block w-full text-left px-3 py-2 rounded-lg text-sm font-medium ${
                  view === item.id
                    ? 'bg-amber-500/10 text-amber-600 dark:text-amber-500'
                    : 'text-slate-700 dark:text-zinc-300'
                }`}
              >
                {item.label}
              </button>
            ))}
            <div className="pt-2 border-t border-slate-200 dark:border-zinc-800 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 dark:text-zinc-300"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                {theme === 'dark' ? 'Light Theme' : 'Dark Theme'}
              </button>
              {firebaseUser ? (
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-600"
                >
                  <LogOut className="w-4 h-4" /> Sign Out
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => navigate('auth')}
                  className="px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-semibold"
                >
                  Sign In
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Secondary Workspace Sub-bar (Desktop) */}
      <div className="hidden md:block border-b border-slate-200 dark:border-zinc-800/80 bg-slate-100/70 dark:bg-zinc-900/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-10 flex items-center justify-between text-xs">
          <div className="flex items-center gap-5 text-slate-600 dark:text-zinc-400">
            {memberNav
              .filter((m) => m.show)
              .map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`whitespace-nowrap shrink-0 hover:text-slate-900 dark:hover:text-zinc-100 ${
                    view === item.id ? 'font-semibold text-amber-600 dark:text-amber-500' : ''
                  }`}
                >
                  {item.label}
                </button>
              ))}
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="inline-flex items-center gap-1.5 text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 whitespace-nowrap shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {theme === 'dark' ? 'Light mode' : 'Dark mode'}
            </button>
            {firebaseUser && (
              <button
                type="button"
                onClick={logout}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-rose-500 whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign out
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1">{renderView()}</main>

      {/* Clean Footer */}
      <footer className="border-t border-slate-200 dark:border-zinc-800 py-8 mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-zinc-400">
          <span>Chess Kingdom · International Online Chess Community</span>
          <div className="flex items-center gap-5">
            <button type="button" onClick={() => navigate('play')} className="hover:text-slate-900 dark:hover:text-zinc-100">
              Play Arena
            </button>
            <button type="button" onClick={() => navigate('awards')} className="hover:text-slate-900 dark:hover:text-zinc-100">
              Reward Rules
            </button>
            <button type="button" onClick={() => navigate('leaderboards')} className="hover:text-slate-900 dark:hover:text-zinc-100">
              Leaderboards
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <SocketProvider>
          <ChessKingdomShell />
        </SocketProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
