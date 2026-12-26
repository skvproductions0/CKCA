import { useState, useEffect, useRef, useCallback } from 'react';
import { Lock, LogOut, ShieldCheck, Eye, EyeOff } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiCall } from '../../utils/helpers';

export const LOCK_SCREEN_EVENT = 'ckca:lock-screen';
export const LOCK_SETTINGS_UPDATED_EVENT = 'ckca:lock-settings-updated';

export function requestScreenLock(): void {
  window.dispatchEvent(new CustomEvent(LOCK_SCREEN_EVENT));
}

export function notifyLockSettingsUpdated(settings: { enabled: boolean; timeoutMinutes: number }): void {
  window.dispatchEvent(new CustomEvent(LOCK_SETTINGS_UPDATED_EVENT, { detail: settings }));
}

export function ScreenLockOverlay() {
  const { user, logout, isAuthenticated } = useAuth();
  const { error: showError } = useToast();
  const navigate = useNavigate();

  const [locked, setLocked] = useState(false);
  const [lockSettings, setLockSettings] = useState<{ enabled: boolean; timeoutMinutes: number }>({
    enabled: true,
    timeoutMinutes: 10,
  });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState('');
  const lastActivityRef = useRef<number>(Date.now());
  const lockingRef = useRef(false);

  const performLock = useCallback(async () => {
    if (!isAuthenticated || lockingRef.current || locked) return;
    if (!window.api?.security?.lock) return;
    lockingRef.current = true;
    try {
      await apiCall(() => window.api.security.lock());
      setPassword('');
      setUnlockError('');
      setLocked(true);
    } catch {
      // ignore if session expired
    } finally {
      lockingRef.current = false;
    }
  }, [isAuthenticated, locked]);

  // Initial sync with main-process lock state & policy
  useEffect(() => {
    if (!isAuthenticated || !window.api?.security?.status) return;
    let active = true;
    apiCall(() => window.api.security.status())
      .then((res) => {
        if (!active) return;
        setLocked(Boolean(res.locked));
        if (res.lockSettings) setLockSettings(res.lockSettings);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  // Manual lock event & settings updates
  useEffect(() => {
    const onLock = () => void performLock();
    const onSettings = (e: Event) => {
      const detail = (e as CustomEvent<{ enabled: boolean; timeoutMinutes: number }>).detail;
      if (detail) {
        setLockSettings(detail);
        lastActivityRef.current = Date.now();
      }
    };
    window.addEventListener(LOCK_SCREEN_EVENT, onLock);
    window.addEventListener(LOCK_SETTINGS_UPDATED_EVENT, onSettings);
    return () => {
      window.removeEventListener(LOCK_SCREEN_EVENT, onLock);
      window.removeEventListener(LOCK_SETTINGS_UPDATED_EVENT, onSettings);
    };
  }, [performLock]);

  // Activity listener + Ctrl+Shift+L manual shortcut
  useEffect(() => {
    if (!isAuthenticated) return;
    const markActivity = () => {
      if (!locked) lastActivityRef.current = Date.now();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        void performLock();
        return;
      }
      markActivity();
    };

    const events = ['mousemove', 'mousedown', 'touchstart', 'scroll'] as const;
    for (const ev of events) window.addEventListener(ev, markActivity, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      for (const ev of events) window.removeEventListener(ev, markActivity);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isAuthenticated, locked, performLock]);

  // Inactivity checker interval
  useEffect(() => {
    if (!isAuthenticated || locked || !lockSettings.enabled) return;
    const timeoutMs = Math.max(1, lockSettings.timeoutMinutes) * 60 * 1000;
    const timer = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current >= timeoutMs) {
        void performLock();
      }
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [isAuthenticated, locked, lockSettings.enabled, lockSettings.timeoutMinutes, performLock]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setUnlockError('Enter your password to unlock.');
      return;
    }
    setUnlocking(true);
    setUnlockError('');
    try {
      await apiCall(() => window.api.security.unlock(password));
      setPassword('');
      setShowPassword(false);
      lastActivityRef.current = Date.now();
      setLocked(false);
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Incorrect password.');
    } finally {
      setUnlocking(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await logout();
      setLocked(false);
      navigate('/login');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to sign out');
    }
  };

  if (!isAuthenticated || !locked) return null;

  return (
    <div
      className="fixed inset-0 z-[99999] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Screen locked"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#0f172a] border border-slate-700/80 shadow-2xl p-7 text-slate-100 space-y-5">
        <div className="flex flex-col items-center text-center gap-2">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
            <Lock className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold text-white">Session Locked</h2>
          <p className="text-sm text-slate-400">
            Signed in as <strong className="text-slate-200">{user?.fullName || user?.username}</strong>
          </p>
          <p className="text-xs text-slate-500">
            All database actions are blocked until you verify your password.
          </p>
        </div>

        <form onSubmit={handleUnlock} className="space-y-4">
          <div className="relative">
            <label htmlFor="screen-lock-password" className="block text-xs font-semibold text-slate-300 mb-1.5">
              Password
            </label>
            <input
              id="screen-lock-password"
              type={showPassword ? 'text' : 'password'}
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password to unlock"
              className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3.5 py-2.5 pr-10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-[31px] text-slate-400 hover:text-slate-200"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          {unlockError && (
            <p role="alert" className="text-xs text-rose-400 font-medium">
              {unlockError}
            </p>
          )}

          <button
            type="submit"
            disabled={unlocking || !password}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm py-2.5 transition-colors disabled:opacity-50"
          >
            <ShieldCheck className="w-4 h-4" />
            {unlocking ? 'Verifying...' : 'Unlock Session'}
          </button>
        </form>

        <div className="pt-3 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
          <span>Shortcut: Ctrl+Shift+L</span>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 text-rose-400 hover:text-rose-300 font-semibold"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out Instead
          </button>
        </div>
      </div>
    </div>
  );
}
