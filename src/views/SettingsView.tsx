import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { getConfiguredSiteKey } from '../lib/firebase';
import { BoardTheme } from '../types/chess';
import { Save, Shield, Sun, Moon, Volume2, VolumeX, KeyRound } from 'lucide-react';

export const SettingsView: React.FC = () => {
  const {
    firebaseUser,
    playerProfile,
    theme,
    boardTheme,
    soundEnabled,
    setTheme,
    setBoardTheme,
    setSoundEnabled,
    updatePlayerProfile,
    resetPassword,
  } = useAuth();

  const [username, setUsername] = useState('');
  const [country, setCountry] = useState('');
  const [bio, setBio] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (playerProfile) {
      setUsername(playerProfile.username || '');
      setCountry(playerProfile.country || '');
      setBio(playerProfile.bio || '');
      setPhotoUrl(playerProfile.photoUrl || '');
    }
  }, [playerProfile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await updatePlayerProfile({ username, country, bio, photoUrl });
      setMessage('Profile settings updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  if (!firebaseUser) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 text-center text-sm text-slate-500">
        Sign in to manage your Chess Kingdom account settings.
      </div>
    );
  }

  const appCheckKeyConfigured = Boolean(getConfiguredSiteKey());

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-semibold">Account & Board Settings</h1>
        <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
          Manage your public chess profile, interface appearance, and security settings.
        </p>
      </div>

      {error && <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-sm text-rose-500">{error}</div>}
      {message && <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-sm text-emerald-500">{message}</div>}

      <form onSubmit={handleSave} className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
        <h2 className="text-lg font-semibold">Public Player Profile</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1">Username</label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={32}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Country</label>
            <input
              type="text"
              maxLength={64}
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              placeholder="United Kingdom, Nigeria, United States..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium mb-1">Profile Picture URL (optional)</label>
          <input
            type="url"
            maxLength={500}
            value={photoUrl}
            onChange={(e) => setPhotoUrl(e.target.value)}
            placeholder="https://..."
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium mb-1">Short Biography</label>
          <textarea
            rows={3}
            maxLength={400}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Share your favorite openings and chess goals..."
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={saving || !firebaseUser.emailVerified}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium disabled:opacity-50"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Saving...' : 'Save Profile'}
        </button>
      </form>

      {/* Theme & Chessboard Preferences */}
      <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-5">
        <h2 className="text-lg font-semibold">Theme & Chessboard Preferences</h2>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium">Appearance Theme</p>
            <p className="text-xs text-slate-500 dark:text-zinc-400">Switch between Obsidian Dark and Alabaster Light mode.</p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg border text-xs font-medium ${
                theme === 'dark' ? 'border-amber-500 bg-amber-500/10' : 'border-slate-300 dark:border-zinc-700'
              }`}
            >
              <Moon className="w-3.5 h-3.5" /> Dark
            </button>
            <button
              type="button"
              onClick={() => setTheme('light')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg border text-xs font-medium ${
                theme === 'light' ? 'border-amber-500 bg-amber-500/10' : 'border-slate-300 dark:border-zinc-700'
              }`}
            >
              <Sun className="w-3.5 h-3.5" /> Light
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium">Board Finish</p>
            <p className="text-xs text-slate-500 dark:text-zinc-400">Choose your preferred tournament chessboard wood or slate palette.</p>
          </div>
          <div className="flex gap-2">
            {(['walnut', 'slate', 'emerald'] as BoardTheme[]).map((bt) => (
              <button
                key={bt}
                type="button"
                onClick={() => setBoardTheme(bt)}
                className={`px-4 py-2 rounded-lg border text-xs font-medium capitalize ${
                  boardTheme === bt ? 'border-amber-500 bg-amber-500/10' : 'border-slate-300 dark:border-zinc-700'
                }`}
              >
                {bt}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium">Move & Clock Audio</p>
            <p className="text-xs text-slate-500 dark:text-zinc-400">Subtle synthesized chimes for moves, captures, and checks.</p>
          </div>
          <button
            type="button"
            onClick={() => setSoundEnabled(!soundEnabled)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-medium"
          >
            {soundEnabled ? <Volume2 className="w-4 h-4 text-amber-500" /> : <VolumeX className="w-4 h-4" />}
            {soundEnabled ? 'Enabled' : 'Muted'}
          </button>
        </div>
      </div>

      {/* Security & App Check Info */}
      <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="w-5 h-5 text-amber-600 dark:text-amber-500" />
          <h2 className="text-lg font-semibold">Account Security</h2>
        </div>
        <div className="text-xs text-slate-600 dark:text-zinc-400 space-y-1.5">
          <p>Email: <span className="font-medium text-slate-900 dark:text-zinc-100">{firebaseUser.email}</span> ({firebaseUser.emailVerified ? 'Verified' : 'Unverified'})</p>
          <p>App Check (reCAPTCHA Enterprise): {appCheckKeyConfigured ? 'Configured via site key' : 'Not configured (set VITE_RECAPTCHA_ENTERPRISE_SITE_KEY to enable)'}</p>
        </div>
        {firebaseUser.email && (
          <button
            type="button"
            onClick={async () => {
              try {
                await resetPassword(firebaseUser.email!);
                setMessage('Password reset link sent to your email.');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Unable to send reset link.');
              }
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-medium"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Send Password Reset Email
          </button>
        )}
      </div>
    </div>
  );
};
