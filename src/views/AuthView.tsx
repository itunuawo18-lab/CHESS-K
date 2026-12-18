import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { MailCheck, RefreshCw, ShieldCheck, KeyRound, UserPlus, LogIn } from 'lucide-react';
import { AppView } from '../types/chess';

interface AuthViewProps {
  onNavigate: (view: AppView) => void;
}

export const AuthView: React.FC<AuthViewProps> = ({ onNavigate }) => {
  const {
    firebaseUser,
    loginWithGoogle,
    loginWithEmail,
    signupWithEmail,
    resetPassword,
    resendVerification,
    refreshVerification,
    logout,
  } = useAuth();

  const [mode, setMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (firebaseUser && !firebaseUser.emailVerified) {
    return (
      <div className="max-w-lg mx-auto py-12 px-4">
        <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8 shadow-sm">
          <div className="flex items-center gap-3 text-amber-600 dark:text-amber-500 mb-4">
            <MailCheck className="w-6 h-6 shrink-0" />
            <h2 className="text-xl font-semibold text-slate-900 dark:text-zinc-100">
              Verify your email address
            </h2>
          </div>
          <p className="text-sm text-slate-600 dark:text-zinc-400 leading-relaxed mb-6">
            A verification link was sent to <span className="font-medium text-slate-900 dark:text-zinc-100">{firebaseUser.email}</span>.
            Confirm your email before playing rated matches, joining clubs, or registering in tournaments.
          </p>
          {error && (
            <div className="mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-sm text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}
          {message && (
            <div className="mb-4 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-sm text-emerald-600 dark:text-emerald-400">
              {message}
            </div>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={loading}
              onClick={async () => {
                setLoading(true);
                setError(null);
                try {
                  const verified = await refreshVerification();
                  if (verified) {
                    onNavigate('dashboard');
                  } else {
                    setMessage('Email is not verified yet. Check your inbox and spam folder, then try again.');
                  }
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Unable to refresh verification status.');
                } finally {
                  setLoading(false);
                }
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium transition-colors disabled:opacity-50"
            >
              <RefreshCw className="w-4 h-4" />
              I verified my email
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={async () => {
                setLoading(true);
                setError(null);
                try {
                  await resendVerification();
                  setMessage('Verification email sent again.');
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to resend verification email.');
                } finally {
                  setLoading(false);
                }
              }}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 text-sm font-medium transition-colors"
            >
              Resend email
            </button>
            <button
              type="button"
              onClick={logout}
              className="px-4 py-2 text-sm text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        await loginWithEmail(email.trim(), password);
        onNavigate('dashboard');
      } else if (mode === 'signup') {
        if (username.trim().length < 2) {
          throw new Error('Username must be at least 2 characters.');
        }
        await signupWithEmail(email.trim(), password, username.trim());
        setMessage('Account created. Check your inbox to verify your email address.');
      } else {
        await resetPassword(email.trim());
        setMessage('Password reset instructions sent to your email address.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto py-10 px-4">
      <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8 shadow-sm">
        <div className="mb-6">
          <div className="flex items-center gap-2 text-amber-600 dark:text-amber-500 text-xs font-medium mb-2">
            <ShieldCheck className="w-4 h-4" />
            <span>Chess Kingdom Member Access</span>
          </div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-zinc-100">
            {mode === 'login' ? 'Sign in to your account' : mode === 'signup' ? 'Create your player profile' : 'Reset your password'}
          </h1>
        </div>

        <div className="flex gap-1 p-1 rounded-lg bg-slate-100 dark:bg-zinc-800 mb-6">
          <button
            type="button"
            onClick={() => { setMode('login'); setError(null); setMessage(null); }}
            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'login'
                ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => { setMode('signup'); setError(null); setMessage(null); }}
            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'signup'
                ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
            }`}
          >
            Create Account
          </button>
          <button
            type="button"
            onClick={() => { setMode('reset'); setError(null); setMessage(null); }}
            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'reset'
                ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
            }`}
          >
            Reset
          </button>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-sm text-rose-600 dark:text-rose-400">
            {error}
          </div>
        )}
        {message && (
          <div className="mb-4 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-sm text-emerald-600 dark:text-emerald-400">
            {message}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'signup' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                Username
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={32}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="GrandmasterName"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
              Email address
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="player@example.com"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          {mode !== 'reset' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium transition-colors disabled:opacity-50"
          >
            {mode === 'login' ? <LogIn className="w-4 h-4" /> : mode === 'signup' ? <UserPlus className="w-4 h-4" /> : <KeyRound className="w-4 h-4" />}
            {loading
              ? 'Please wait...'
              : mode === 'login'
                ? 'Sign In'
                : mode === 'signup'
                  ? 'Create Account'
                  : 'Send Reset Link'}
          </button>
        </form>

        <div className="my-6 flex items-center gap-3">
          <div className="h-px flex-1 bg-slate-200 dark:bg-zinc-800" />
          <span className="text-xs text-slate-400 dark:text-zinc-500">or</span>
          <div className="h-px flex-1 bg-slate-200 dark:bg-zinc-800" />
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={async () => {
            setError(null);
            setLoading(true);
            try {
              await loginWithGoogle();
              onNavigate('dashboard');
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Google sign-in failed.');
            } finally {
              setLoading(false);
            }
          }}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-800 dark:text-zinc-100 text-sm font-medium transition-colors"
        >
          Continue with Google
        </button>

        <p className="mt-5 text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
          If you enable Email/Password sign-up, ensure the Email/Password provider is enabled under Firebase Authentication → Sign-in method in the Firebase Console.
        </p>
      </div>
    </div>
  );
};
