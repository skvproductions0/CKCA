import { useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { TopNav } from './TopNav';
import { useAuth } from '../../context/AuthContext';
import { useApp } from '../../context/AppContext';
import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { ScreenLockOverlay } from '../security/ScreenLockOverlay';

export function MainLayout() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const { isCreator, impersonatedSchoolId, exitSchool } = useAuth();
  const { schoolSettings } = useApp();
  const navigate = useNavigate();

  const handleExitSchool = async () => {
    await exitSchool();
    navigate('/creator/dashboard');
  };

  const hasCreatorBanner = isCreator && Boolean(impersonatedSchoolId);

  return (
    <div className="h-screen overflow-hidden bg-canvas text-ink flex flex-col">
      {hasCreatorBanner && (
        <div className="flex-shrink-0 z-50 h-9 bg-primary text-white px-4 flex items-center justify-between text-xs font-medium shadow-md">
          <div className="flex items-center gap-2">
            <span className="bg-black/25 px-2 py-0.5 rounded-md font-bold uppercase tracking-wider flex items-center gap-1">
              <ShieldAlert className="w-3.5 h-3.5" /> Creator Mode
            </span>
            <span className="hidden sm:inline">
              Viewing <strong>{(schoolSettings?.schoolName as string) || 'School'}</strong> with root manage privileges
            </span>
          </div>
          <button
            onClick={handleExitSchool}
            className="bg-surface hover:bg-surface-hover text-ink px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1.5 transition-all shadow-sm"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Exit to Creator Panel</span>
          </button>
        </div>
      )}

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
        />

        <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
          <TopNav />
          <main className="flex-1 overflow-y-auto overflow-x-hidden scrollbar-subtle">
            <div className="p-5">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
      <ScreenLockOverlay />
    </div>
  );
}
