import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Users, GraduationCap, School, ClipboardCheck, Wallet,
  AlertTriangle, UserPlus, TrendingUp, RefreshCw, CreditCard,
} from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  LineChart, Line, PieChart, Pie, Cell,
} from 'recharts';
import { useApp } from '../context/AppContext';
import { useToast } from '../context/ToastContext';
import { StatCard, LoadingSpinner } from '../components/ui/Common';
import { Button } from '../components/ui/Button';
import { formatCurrency, formatDate, apiCall, cn } from '../utils/helpers';

// Donut uses distinct purple + orange theme variables
const DONUT_COLORS = [
  'var(--chart-primary)',
  'var(--chart-tertiary)',
  'var(--color-primary-400)',
  'var(--status-warning-fg)',
  'var(--color-primary-800)',
  'var(--chart-secondary)',
];

const TOOLTIP_STYLE = {
  backgroundColor: 'var(--bg-surface)',
  borderColor: 'var(--border-subtle)',
  borderRadius: '12px',
  color: 'var(--text-primary)',
  boxShadow: 'var(--shadow-card)',
};

export default function DashboardPage() {
  const { academicYear, settingsReady, isFeatureEnabled, licenseWarning } = useApp();
  const { error: showError, success } = useToast();
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastSynced, setLastSynced] = useState<Date>(new Date());
  const latestReqIdRef = useRef(0);

  const loadDashboard = useCallback(async (isManual = false) => {
    if (!settingsReady) return;
    const reqId = ++latestReqIdRef.current;
    if (isManual) setRefreshing(true);
    else setLoading(true);
    try {
      const stats = await apiCall(() => window.api.dashboard.getStats(academicYear?.id));
      if (reqId !== latestReqIdRef.current) return;
      setData(stats as Record<string, unknown>);
      setLastSynced(new Date());
      if (isManual) success('Dashboard synchronized successfully');
    } catch (err) {
      if (reqId !== latestReqIdRef.current) return;
      showError(err instanceof Error ? err.message : 'Failed to load dashboard');
    } finally {
      if (reqId === latestReqIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [academicYear?.id, settingsReady]);

  useEffect(() => {
    if (settingsReady) {
      loadDashboard();
    }
  }, [loadDashboard, settingsReady]);

  // Auto-sync when window is focused
  useEffect(() => {
    const handleFocus = () => {
      if (settingsReady) {
        loadDashboard();
      }
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [loadDashboard, settingsReady]);

  if (loading && !data) return <LoadingSpinner message="Loading dashboard..." />;
  if (!data) return null;

  const stats = (data.stats || {}) as Record<string, number>;
  const charts = (data.charts || {}) as Record<string, unknown[]>;
  const activity = (data.recentActivity || {}) as Record<string, unknown[]>;
  const rawClassDist = (charts.classDistribution as { name: string; students: number }[]) || [];
  const classDistMap = new Map<string, number>();
  for (const item of rawClassDist) {
    const count = Number(item.students) || 0;
    if (count <= 0) continue;
    const raw = item.name.trim();
    const label = raw.toLowerCase() === 'unassigned'
      ? 'Unassigned'
      : `Class ${raw.replace(/^(class\s+)+/i, '') || raw}`;
    classDistMap.set(label, (classDistMap.get(label) || 0) + count);
  }
  const classDist = Array.from(classDistMap.entries()).map(([name, students]) => ({ name, students }));
  const totalClassStudents = classDist.reduce((acc, c) => acc + c.students, 0);
  const donutRenderKey = `${academicYear?.id || 'all'}-${classDist.map((c) => `${c.name}:${c.students}`).join('|')}`;
  const attendanceData = (charts.attendance as { month: string; present: number }[]) || [];
  const hasAttendanceData = attendanceData.some((d) => (d.present || 0) > 0);

  return (
    <div className="space-y-5">
      {licenseWarning && (
        <div className="p-4 rounded-2xl bg-[var(--status-warning-bg)] border border-subtle text-[var(--status-warning-fg)] flex items-center gap-3">
          <AlertTriangle className="w-5 h-5 flex-shrink-0" />
          <div className="text-sm">
            <span className="font-semibold">Licence Renewal Alert: </span>
            {licenseWarning}
          </div>
        </div>
      )}

      {/* Single White Container with Heading + 4 Pastel KPI Tints (lavender, sky, peach, mint) */}
      <div className="card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-ink tracking-tight">Admin Dashboard</h1>
            <p className="text-xs text-ink-muted mt-0.5">
              Overview for academic year {academicYear?.name || 'All'} • Last synced:{' '}
              {lastSynced.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => loadDashboard(true)}
            disabled={refreshing || loading}
          >
            <RefreshCw className={cn('w-3.5 h-3.5 text-primary', (refreshing || loading) && 'animate-spin')} />
            {refreshing ? 'Syncing...' : 'Sync Dashboard'}
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {isFeatureEnabled('students') && (
            <StatCard
              title="Total Students"
              value={stats.totalStudents?.toLocaleString() || '0'}
              icon={<Users className="w-8 h-8" />}
              tone="purple"
            />
          )}
          {isFeatureEnabled('teachers') && (
            <StatCard
              title="Teachers"
              value={stats.totalTeachers || 0}
              icon={<GraduationCap className="w-8 h-8" />}
              tone="sky"
            />
          )}
          {isFeatureEnabled('fees') && (
            <StatCard
              title="Pending Fees"
              value={formatCurrency(stats.pendingFeesPaise || 0)}
              icon={<AlertTriangle className="w-8 h-8" />}
              tone="peach"
            />
          )}
          {isFeatureEnabled('payments') && (
            <StatCard
              title="Today's Collection"
              value={formatCurrency(stats.todayCollectionPaise || 0)}
              icon={<Wallet className="w-8 h-8" />}
              tone="mint"
            />
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {isFeatureEnabled('classes') && (
            <StatCard
              title="Total Classes"
              value={stats.totalClasses || 0}
              icon={<School className="w-8 h-8" />}
              tone="purple"
            />
          )}
          {isFeatureEnabled('attendance') && (
            <StatCard
              title="Today's Attendance"
              value={`${stats.todayAttendancePercent || 0}%`}
              icon={<ClipboardCheck className="w-8 h-8" />}
              tone="sky"
            />
          )}
          {isFeatureEnabled('admissions') && (
            <StatCard
              title="Total Admissions"
              value={stats.totalAdmissions || 0}
              icon={<UserPlus className="w-8 h-8" />}
              tone="peach"
            />
          )}
          {isFeatureEnabled('payments') && (
            <StatCard
              title="Monthly Collection"
              value={formatCurrency(stats.monthlyCollectionPaise || 0)}
              icon={<TrendingUp className="w-8 h-8" />}
              tone="mint"
            />
          )}
        </div>
      </div>

      {/* Charts Grid: Line chart stays purple + sky-blue; Donut chart uses rounded purple + orange */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {isFeatureEnabled('attendance') && (
          <div className="card p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-base text-ink">Attendance Trend</h3>
              {hasAttendanceData && (
                <div className="flex items-center gap-3 text-xs font-medium text-ink-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[var(--chart-primary)]" /> Target
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[var(--chart-secondary)]" /> Attendance %
                  </span>
                </div>
              )}
            </div>
            {hasAttendanceData ? (
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={attendanceData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 12, fill: 'var(--chart-tick)' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 12, fill: 'var(--chart-tick)' }} domain={[0, 100]} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: number) => [`${v}%`, 'Attendance']} />
                  <Line
                    type="monotone"
                    dataKey="present"
                    stroke="var(--chart-primary)"
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: 'var(--chart-secondary)', strokeWidth: 2, stroke: 'var(--bg-surface)' }}
                    activeDot={{ r: 6, fill: 'var(--chart-secondary)' }}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-[240px] flex flex-col items-center justify-center text-center px-4">
                <div className="w-11 h-11 rounded-2xl pastel-sky flex items-center justify-center mb-3">
                  <ClipboardCheck className="w-5 h-5" />
                </div>
                <p className="text-sm font-medium text-ink">No attendance data yet</p>
                <p className="text-xs text-ink-muted mt-1">Monthly attendance percentages will appear here once marked.</p>
              </div>
            )}
          </div>
        )}

        {isFeatureEnabled('classes') && (
          <div className="card p-5">
            <div className="flex items-center justify-between mb-2">
              <h3 className="font-semibold text-base text-ink">Class-wise Students</h3>
            </div>
            {classDist.length > 0 ? (
              <>
                <div className="relative h-[225px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart key={donutRenderKey}>
                      <Pie
                        key={donutRenderKey}
                        data={classDist}
                        dataKey="students"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={58}
                        outerRadius={84}
                        paddingAngle={classDist.length > 1 ? 2 : 0}
                        cornerRadius={5}
                        startAngle={90}
                        endAngle={-270}
                        stroke="none"
                        isAnimationActive={false}
                      >
                        {classDist.map((item, i) => (
                          <Cell key={item.name} fill={DONUT_COLORS[i % DONUT_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={TOOLTIP_STYLE}
                        formatter={(value: number, name: string) => [
                          `${value} students (${totalClassStudents > 0 ? ((value / totalClassStudents) * 100).toFixed(1) : '0'}%)`,
                          name,
                        ]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span className="text-xs text-ink-muted font-medium">Total</span>
                    <span className="text-2xl font-semibold text-ink">{totalClassStudents}</span>
                  </div>
                </div>
                <div className="flex flex-wrap justify-center gap-x-4 gap-y-1.5 mt-2 text-xs text-ink-secondary">
                  {classDist.map((item, i) => (
                    <span key={item.name} className="inline-flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: DONUT_COLORS[i % DONUT_COLORS.length] }}
                      />
                      {item.name} ({item.students})
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <div className="h-[240px] flex flex-col items-center justify-center text-center px-4">
                <div className="w-11 h-11 rounded-2xl pastel-purple flex items-center justify-center mb-3">
                  <School className="w-5 h-5" />
                </div>
                <p className="text-sm font-medium text-ink">No students enrolled yet</p>
                <p className="text-xs text-ink-muted mt-1">Class distribution will appear once students are enrolled.</p>
              </div>
            )}
          </div>
        )}

        {isFeatureEnabled('payments') && (
          <div className="card p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-base text-ink">Monthly Fee Collection</h3>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                <span className="w-2.5 h-2.5 rounded-full bg-[var(--chart-primary)]" /> Collection
              </span>
            </div>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={charts.monthlyFees as { month: string; amount: number }[]}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: 'var(--chart-tick)' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: 'var(--chart-tick)' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: number) => [`₹${v.toLocaleString()}`, 'Amount']} />
                <Bar dataKey="amount" fill="var(--chart-primary)" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {isFeatureEnabled('examinations') && (
          <div className="card p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-base text-ink">Exam Performance</h3>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                <span className="w-2.5 h-2.5 rounded-full bg-[var(--chart-secondary)]" /> Average %
              </span>
            </div>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={charts.examPerformance as { name: string; average: number }[]} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" horizontal={false} />
                <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 12, fill: 'var(--chart-tick)' }} axisLine={false} tickLine={false} />
                <YAxis dataKey="name" type="category" tick={{ fontSize: 11, fill: 'var(--chart-tick)' }} width={100} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: number) => [`${v}%`, 'Average']} />
                <Bar dataKey="average" fill="var(--chart-secondary)" radius={[0, 8, 8, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Activity Lists: small tinted icon tile on left, title + grey subtext, time/date on right */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {isFeatureEnabled('payments') && (
          <div className="card p-5">
            <h3 className="font-semibold text-base text-ink mb-4">Recent Fee Payments</h3>
            <div className="divide-y divide-[var(--border-subtle)]">
              {(activity.payments as { receiptNumber: string; amountPaise: number; paymentDate: string; student: { name: string } }[]).map((p, i) => (
                <div key={i} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0', i % 2 === 0 ? 'pastel-sky' : 'pastel-mint')}>
                      <CreditCard className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink truncate">{p.student?.name}</p>
                      <p className="text-xs text-ink-muted truncate">
                        {p.receiptNumber} • {formatCurrency(p.amountPaise)}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-medium text-ink-muted whitespace-nowrap flex-shrink-0">
                    {formatDate(p.paymentDate)}
                  </span>
                </div>
              ))}
              {(!activity.payments || (activity.payments as unknown[]).length === 0) && (
                <p className="text-sm text-ink-muted text-center py-6">No recent payments</p>
              )}
            </div>
          </div>
        )}

        {isFeatureEnabled('admissions') && (
          <div className="card p-5">
            <h3 className="font-semibold text-base text-ink mb-4">Recent Admissions</h3>
            <div className="divide-y divide-[var(--border-subtle)]">
              {(activity.admissions as { name: string; admissionNumber: string; admissionDate?: string; createdAt?: string; status: string }[]).map((a, i) => (
                <div key={i} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0', i % 2 === 0 ? 'pastel-purple' : 'pastel-peach')}>
                      <UserPlus className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink truncate">{a.name}</p>
                      <p className="text-xs text-ink-muted truncate">
                        {a.admissionNumber} • {a.status}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-medium text-ink-muted whitespace-nowrap flex-shrink-0">
                    {(a.admissionDate || a.createdAt) ? formatDate((a.admissionDate || a.createdAt) as string) : '-'}
                  </span>
                </div>
              ))}
              {(!activity.admissions || (activity.admissions as unknown[]).length === 0) && (
                <p className="text-sm text-ink-muted text-center py-6">No recent admissions</p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
