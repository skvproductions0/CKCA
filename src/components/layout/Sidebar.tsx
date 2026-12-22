import { useState, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard, Users, UserPlus, GraduationCap, BookOpen,
  CreditCard, Wallet, ClipboardCheck, FileText, BarChart3, PieChart,
  Bell, Database, Settings, ChevronLeft, ChevronRight, School,
  CalendarDays, ArrowUpRight, Receipt, FolderOpen,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useApp } from '../../context/AppContext';
import { hasPermission, cn, getLocalFileUrl } from '../../utils/helpers';

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
}

export const navItems = [
  { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, permission: 'dashboard' },
  { path: '/students', label: 'Students', icon: Users, permission: 'students', featureId: 'students' },
  { path: '/admissions', label: 'Admissions', icon: UserPlus, permission: 'admissions', featureId: 'admissions' },
  { path: '/promotions', label: 'Promotions', icon: ArrowUpRight, permission: 'students', featureId: 'students' },
  { path: '/classes', label: 'Classes & Sections', icon: School, permission: 'classes', featureId: 'classes' },
  { path: '/timetable', label: 'Timetable', icon: CalendarDays, permission: 'classes', featureId: 'classes' },
  { path: '/teachers', label: 'Teachers', icon: GraduationCap, permission: 'teachers', featureId: 'teachers' },
  { path: '/subjects', label: 'Subjects', icon: BookOpen, permission: 'subjects', featureId: 'subjects' },
  { path: '/fees', label: 'Fees', icon: CreditCard, permission: 'fees', featureId: 'fees' },
  { path: '/payments', label: 'Payments', icon: Wallet, permission: 'payments', featureId: 'payments' },
  { path: '/payroll', label: 'Payroll & Expenses', icon: Receipt, permission: 'fees', featureId: 'fees' },
  { path: '/attendance', label: 'Attendance', icon: ClipboardCheck, permission: 'attendance', featureId: 'attendance' },
  { path: '/examinations', label: 'Examinations', icon: FileText, permission: 'exams', featureId: 'examinations' },
  { path: '/results', label: 'Results', icon: BarChart3, permission: 'results', featureId: 'results' },
  { path: '/reports', label: 'Reports', icon: PieChart, permission: 'reports', featureId: 'reports' },
  { path: '/notifications', label: 'Notifications', icon: Bell, permission: 'notifications', featureId: 'notifications' },
  { path: '/documents', label: 'Forms / Documents', icon: FolderOpen, permission: 'documents' },
  { path: '/backup', label: 'Backup & Restore', icon: Database, permission: 'backup', featureId: 'backup' },
  { path: '/settings', label: 'Settings', icon: Settings, permission: 'settings' },
];

export function Sidebar({ collapsed, onToggle }: SidebarProps) {
  const { user } = useAuth();
  const { schoolSettings, isFeatureEnabled } = useApp();
  const logoUrl = getLocalFileUrl(schoolSettings?.logoPath as string | undefined);
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    setLogoError(false);
  }, [logoUrl]);

  const filteredItems = navItems.filter(item => {
    if (!user || !hasPermission(user, item.permission, 'read')) return false;
    if (item.featureId && !isFeatureEnabled(item.featureId)) return false;
    return true;
  });

  return (
    <aside className={cn(
      'flex-shrink-0 h-full bg-sidebar text-sidebar-text border-r border-subtle z-40 transition-[width] duration-300 ease-in-out flex flex-col overflow-hidden',
      collapsed ? 'w-[70px]' : 'w-[260px]'
    )}>
      {/* Brand header — matches TopNav h-16 so horizontal divider aligns seamlessly */}
      <div className={cn(
        'flex items-center h-16 border-b border-subtle flex-shrink-0',
        collapsed ? 'justify-center px-2' : 'gap-3 px-4'
      )}>
        <div
          className={cn(
            'w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 overflow-hidden',
            logoUrl && !logoError
              ? 'bg-surface border border-subtle'
              : 'bg-primary text-white shadow-primary'
          )}
        >
          {logoUrl && !logoError ? (
            <img
              key={logoUrl}
              src={logoUrl}
              alt="Logo"
              className="w-full h-full object-contain p-0.5"
              onError={() => setLogoError(true)}
            />
          ) : (
            <School className="w-4 h-4" />
          )}
        </div>
        {!collapsed && (
          <div className="overflow-hidden">
            <h1 className="font-semibold text-sm leading-tight truncate text-ink" title={(schoolSettings?.schoolName as string) || 'School Management'}>
              {(schoolSettings?.schoolName as string) || 'School Management'}
            </h1>
            <p className="text-[11px] font-medium text-ink-muted truncate">
              {(schoolSettings?.schoolCode as string) ? `Code: ${schoolSettings?.schoolCode}` : 'Management System'}
            </p>
          </div>
        )}
      </div>

      {/* Compact Flat Navigation: hides scrollbar while preserving wheel/trackpad scroll on smaller viewports */}
      <nav className="flex-1 overflow-y-auto overflow-x-hidden no-scrollbar py-2 px-2.5 space-y-0.5">
        {filteredItems.map(item => (
          <NavLink
            key={item.path}
            to={item.path}
            className={({ isActive }) => cn(
              'relative flex items-center gap-3 pl-[17px] pr-3 py-1.5 rounded-xl text-[13px] transition-colors duration-150 whitespace-nowrap',
              isActive
                ? 'bg-sidebar-active text-primary font-semibold'
                : 'text-sidebar-text font-medium hover:bg-sidebar-hover hover:text-ink'
            )}
            title={collapsed ? item.label : undefined}
          >
            {({ isActive }) => (
              <>
                {isActive && (
                  <span
                    className="absolute -left-2.5 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-r-full bg-primary"
                    aria-hidden="true"
                  />
                )}
                <item.icon className={cn('w-4 h-4 flex-shrink-0', isActive ? 'text-primary' : 'text-ink-muted')} />
                <span className={cn(
                  'truncate transition-opacity duration-200',
                  collapsed ? 'opacity-0 w-0 overflow-hidden' : 'opacity-100'
                )}>
                  {item.label}
                </span>
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <button
        onClick={onToggle}
        className="flex items-center justify-center p-2.5 border-t border-subtle text-ink-muted hover:text-primary hover:bg-sidebar-hover transition-colors flex-shrink-0"
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      >
        {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
      </button>
    </aside>
  );
}
