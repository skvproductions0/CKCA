import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, LogOut, Moon, Sun, ChevronDown, User, Search, Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useApp } from '../../context/AppContext';
import { ROLE_LABELS, apiCall, hasPermission } from '../../utils/helpers';
import { navItems } from './Sidebar';
import { requestScreenLock } from '../security/ScreenLockOverlay';

export function TopNav() {
  const { user, logout } = useAuth();
  const { academicYear, academicYears, setAcademicYear, darkMode, toggleDarkMode, isFeatureEnabled } = useApp();
  const navigate = useNavigate();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [quickQuery, setQuickQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.api) {
      apiCall(() => window.api.notifications.list())
        .then(notifications => {
          const unread = (notifications as { isRead: boolean }[]).filter(n => !n.isRead).length;
          setUnreadCount(unread);
        })
        .catch(() => { });
    }
  }, []);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const accessibleNavItems = useMemo(() => {
    return navItems.filter((item) => {
      if (!user || !hasPermission(user, item.permission, 'read')) return false;
      if (item.featureId && !isFeatureEnabled(item.featureId)) return false;
      return true;
    });
  }, [user, isFeatureEnabled]);

  const matchingPages = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    if (!q) return accessibleNavItems.slice(0, 6);
    return accessibleNavItems.filter(
      (item) => item.label.toLowerCase().includes(q) || item.path.toLowerCase().includes(q)
    );
  }, [quickQuery, accessibleNavItems]);

  const handleQuickJump = (path: string) => {
    setQuickQuery('');
    setSearchFocused(false);
    navigate(path);
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const handleYearChange = async (yearId: string) => {
    const year = academicYears.find(y => y.id === yearId);
    if (year) {
      setAcademicYear({ id: year.id, name: year.name });
    }
  };

  const activeYear = academicYears.find(y => y.isCurrent);
  const isViewingHistorical = academicYear && activeYear && academicYear.id !== activeYear.id;

  return (
    <header
      className="h-16 w-full flex-shrink-0 bg-surface text-ink border-b border-subtle z-30 flex items-center justify-between gap-3 px-4 lg:px-5"
    >
      {/* Left: Compact Pill Quick-Jump Search + Session Switcher */}
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <div ref={searchBoxRef} className="relative w-32 sm:w-40 lg:w-52 flex-shrink min-w-[110px]">
          <input
            type="text"
            value={quickQuery}
            onFocus={() => setSearchFocused(true)}
            onChange={(e) => {
              setQuickQuery(e.target.value);
              setSearchFocused(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matchingPages.length > 0) {
                e.preventDefault();
                handleQuickJump(matchingPages[0].path);
              } else if (e.key === 'Escape') {
                setSearchFocused(false);
              }
            }}
            placeholder="Quick find..."
            className="w-full h-9 pl-3.5 pr-8 rounded-full bg-surface-muted border border-subtle text-xs sm:text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-primary focus:bg-surface transition-all"
          />
          <Search className="w-4 h-4 text-primary absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />

          {searchFocused && matchingPages.length > 0 && (
            <div className="absolute left-0 top-full mt-2 w-60 bg-surface border border-subtle rounded-2xl shadow-modal py-1.5 z-50 max-h-72 overflow-y-auto scrollbar-subtle">
              <p className="px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Quick Jump
              </p>
              {matchingPages.map((item) => (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => handleQuickJump(item.path)}
                  className="flex items-center gap-2.5 w-full px-3.5 py-2 text-sm text-ink hover:bg-surface-hover transition-colors text-left"
                >
                  <item.icon className="w-4 h-4 text-primary flex-shrink-0" />
                  <span className="font-medium truncate">{item.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {academicYears.length > 0 && (
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-medium text-ink-muted hidden xl:inline flex-shrink-0">Session:</span>
            <select
              value={academicYear?.id || ''}
              onChange={e => handleYearChange(e.target.value)}
              className="h-9 max-w-[120px] sm:max-w-[160px] rounded-full bg-surface-muted border border-subtle px-2.5 sm:px-3 text-xs font-semibold text-ink cursor-pointer focus:outline-none focus:border-primary truncate"
            >
              {academicYears.map(y => (
                <option key={y.id} value={y.id} className="bg-surface text-ink">
                  {y.name} {y.isCurrent ? '★ (Active)' : '(Closed)'}
                </option>
              ))}
            </select>
            {isViewingHistorical ? (
              <span className="badge-warning whitespace-nowrap flex-shrink-0">
                Historical (Read-Only)
              </span>
            ) : (
              <span className="badge-success whitespace-nowrap flex-shrink-0">
                Active Session
              </span>
            )}
          </div>
        )}
      </div>

      {/* Right: Circular Theme Toggle, Notifications & User Pill */}
      <div className="flex items-center gap-2 flex-shrink-0">
        <button
          onClick={requestScreenLock}
          className="w-9 h-9 rounded-full bg-surface-muted border border-subtle hover:bg-surface-hover text-ink-secondary flex items-center justify-center transition-colors"
          title="Lock Screen (Ctrl+Shift+L)"
        >
          <Lock className="w-4 h-4" />
        </button>

        <button
          onClick={toggleDarkMode}
          className="w-9 h-9 rounded-full bg-surface-muted border border-subtle hover:bg-surface-hover text-ink-secondary flex items-center justify-center transition-colors"
          title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {darkMode ? <Sun className="w-4 h-4 text-[var(--color-accent-peach)]" /> : <Moon className="w-4 h-4" />}
        </button>

        <button
          onClick={() => navigate('/notifications')}
          className="relative w-9 h-9 rounded-full bg-surface-muted border border-subtle hover:bg-surface-hover text-ink-secondary flex items-center justify-center transition-colors"
          title="Notifications"
        >
          <Bell className="w-4 h-4" />
          {unreadCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[17px] h-[17px] px-1 bg-primary text-white text-[10px] font-bold rounded-full flex items-center justify-center">
              {unreadCount}
            </span>
          )}
        </button>

        <div className="relative pl-0.5">
          <button
            onClick={() => setShowUserMenu(!showUserMenu)}
            className="flex items-center gap-2 py-1 px-2 rounded-full hover:bg-surface-hover transition-colors"
          >
            <div className="w-8 h-8 rounded-full pastel-purple flex items-center justify-center font-semibold">
              <User className="w-4 h-4" />
            </div>
            <div className="text-left hidden md:block leading-tight">
              <p className="text-sm font-semibold text-ink">{user?.fullName}</p>
              <p className="text-[11px] text-ink-muted">{user && ROLE_LABELS[user.role]}</p>
            </div>
            <ChevronDown className="w-4 h-4 text-ink-muted" />
          </button>

          {showUserMenu && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setShowUserMenu(false)} />
              <div className="absolute right-0 top-full mt-2 w-48 bg-surface rounded-2xl shadow-modal border border-subtle py-1.5 z-50">
                <button
                  onClick={handleLogout}
                  className="flex items-center gap-2 w-full px-4 py-2.5 text-sm font-medium text-[var(--status-danger-fg)] hover:bg-surface-hover transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  Logout
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
