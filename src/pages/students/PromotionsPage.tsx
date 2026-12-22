import { useState, useEffect } from 'react';
import { ArrowUpRight, Users, CheckCircle2, RotateCcw } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, EmptyState, Badge, NameAvatar, TableCheckbox } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import { apiCall, formatCurrency } from '../../utils/helpers';

interface PreviewRow {
  student: {
    id: string;
    name: string;
    admissionNumber: string;
    rollNumber?: string | null;
    photoPath?: string | null;
    class?: { id: string; name: string } | null;
    section?: { id: string; name: string } | null;
  };
  examStatus: 'PASS' | 'FAIL' | 'PENDING';
  percentage: number | null;
  pendingDuePaise: number;
  recommendedAction: 'PROMOTE' | 'RETAIN';
}

export default function PromotionsPage() {
  const { academicYear, academicYears, refreshSettings } = useApp();
  const { success, error: showError } = useToast();

  const [classes, setClasses] = useState<{ id: string; name: string; sections: { id: string; name: string }[] }[]>([]);
  const [sourceYearId, setSourceYearId] = useState('');
  const [sourceClassId, setSourceClassId] = useState('');
  const [sourceSectionId, setSourceSectionId] = useState('');

  const [targetYearId, setTargetYearId] = useState('');
  const [targetClassId, setTargetClassId] = useState('');
  const [targetSectionId, setTargetSectionId] = useState('');
  const [carryForwardDue, setCarryForwardDue] = useState(true);

  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [actions, setActions] = useState<Record<string, 'PROMOTE' | 'RETAIN' | 'ALUMNI'>>({});
  const [loading, setLoading] = useState(false);
  const [executing, setExecuting] = useState(false);

  useEffect(() => {
    loadClasses();
    refreshSettings();
  }, []);

  useEffect(() => {
    if (academicYear?.id && !sourceYearId) {
      setSourceYearId(academicYear.id);
    }
    if (academicYears.length > 0 && !targetYearId) {
      const effectiveSourceId = sourceYearId || academicYear?.id;
      const effectiveSource = academicYears.find((y) => y.id === effectiveSourceId);
      const laterYear = effectiveSource
        ? academicYears.find((y) => y.id !== effectiveSourceId && y.name > effectiveSource.name)
        : undefined;
      const other = laterYear || academicYears.find((y) => y.id !== effectiveSourceId);
      setTargetYearId(other?.id || academicYears[0].id);
    }
  }, [academicYear?.id, academicYears]);

  useEffect(() => {
    if (sourceYearId && sourceClassId) {
      loadPreview();
    } else {
      setRows([]);
    }
  }, [sourceYearId, sourceClassId, sourceSectionId]);

  const loadClasses = async () => {
    try {
      const res = (await apiCall(() => window.api.classes.list())) as typeof classes;
      setClasses(res || []);
      if (res && res.length > 0) {
        setSourceClassId(res[0].id);
        setTargetClassId(res[1]?.id || res[0].id);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load classes');
    }
  };

  const loadPreview = async () => {
    setLoading(true);
    try {
      const res = (await apiCall(() =>
        window.api.promotions.preview(sourceYearId, sourceClassId, sourceSectionId || undefined)
      )) as PreviewRow[];
      const list = res || [];
      setRows(list);
      const nextSel: Record<string, boolean> = {};
      const nextAct: Record<string, 'PROMOTE' | 'RETAIN' | 'ALUMNI'> = {};
      list.forEach((r) => {
        nextSel[r.student.id] = true;
        nextAct[r.student.id] = r.recommendedAction;
      });
      setSelectedIds(nextSel);
      setActions(nextAct);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load students for promotion');
    } finally {
      setLoading(false);
    }
  };

  const handleExecute = async () => {
    if (!targetYearId) {
      showError('Please select Target Academic Session.');
      return;
    }
    const chosen = rows.filter((r) => selectedIds[r.student.id]);
    if (chosen.length === 0) {
      showError('Select at least one student to promote/retain.');
      return;
    }
    const anyPromote = chosen.some((r) => (actions[r.student.id] || 'PROMOTE') === 'PROMOTE');
    if (anyPromote && !targetClassId) {
      showError('Please select Target Next Class for promoted students.');
      return;
    }

    setExecuting(true);
    try {
      const res = (await apiCall(() =>
        window.api.promotions.execute({
          sourceYearId,
          targetYearId,
          items: chosen.map((r) => {
            const action = actions[r.student.id] || 'PROMOTE';
            return {
              studentId: r.student.id,
              action,
              ...(action === 'PROMOTE'
                ? {
                    targetClassId: targetClassId || undefined,
                    targetSectionId: targetSectionId || null,
                  }
                : {}),
              carryForwardDue,
            };
          }),
        })
      )) as { promoted: number; retained: number; graduated: number };
      success(
        `Promotion completed! Promoted: ${res.promoted}, Retained: ${res.retained}, Passed Out: ${res.graduated}`
      );
      await loadPreview();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to execute promotion');
    } finally {
      setExecuting(false);
    }
  };

  const sourceCls = classes.find((c) => c.id === sourceClassId);
  const targetCls = classes.find((c) => c.id === targetClassId);
  const selectedCount = rows.filter((r) => selectedIds[r.student.id]).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Student Promotions & Rollover"
        subtitle="Promote passed students to the next class/session, retain failed students, and carry forward dues"
        actions={
          selectedCount > 0 ? (
            <Button onClick={handleExecute} loading={executing}>
              <ArrowUpRight className="w-4 h-4" /> Execute Promotion ({selectedCount})
            </Button>
          ) : undefined
        }
      />

      <div className="card p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Select
            label="From Session"
            options={academicYears.map((y) => ({ value: y.id, label: y.name }))}
            placeholder="Select source session"
            value={sourceYearId}
            onChange={(e) => setSourceYearId(e.target.value)}
          />
          <Select
            label="From Class"
            options={classes.map((c) => ({
              value: c.id,
              label: /^class\s+/i.test(c.name) ? c.name : `Class ${c.name}`,
            }))}
            placeholder="Select source class"
            value={sourceClassId}
            onChange={(e) => {
              const cid = e.target.value;
              setSourceClassId(cid);
              setSourceSectionId('');
              const idx = classes.findIndex((c) => c.id === cid);
              if (idx >= 0 && classes[idx + 1]) setTargetClassId(classes[idx + 1].id);
            }}
          />
          <Select
            label="From Section"
            options={(sourceCls?.sections || []).map((s) => ({ value: s.id, label: `Section ${s.name}` }))}
            placeholder="All sections"
            value={sourceSectionId}
            onChange={(e) => setSourceSectionId(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-subtle">
          <Select
            label="Promote Into Session"
            options={academicYears.map((y) => ({ value: y.id, label: y.name }))}
            placeholder="Select target session"
            value={targetYearId}
            onChange={(e) => setTargetYearId(e.target.value)}
          />
          <Select
            label="Target Next Class"
            options={classes.map((c) => ({
              value: c.id,
              label: /^class\s+/i.test(c.name) ? c.name : `Class ${c.name}`,
            }))}
            placeholder="Select target class"
            value={targetClassId}
            onChange={(e) => {
              setTargetClassId(e.target.value);
              setTargetSectionId('');
            }}
          />
          <Select
            label="Target Section (Optional)"
            options={(targetCls?.sections || []).map((s) => ({ value: s.id, label: `Section ${s.name}` }))}
            placeholder="Assign section later"
            value={targetSectionId}
            onChange={(e) => setTargetSectionId(e.target.value)}
          />
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
          <input
            type="checkbox"
            checked={carryForwardDue}
            onChange={(e) => setCarryForwardDue(e.target.checked)}
            className="rounded border-subtle text-primary"
          />
          Carry forward unpaid fee balance as Previous Due in target session
        </label>
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <LoadingSpinner message="Evaluating students for promotion..." />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Users className="w-10 h-10" />}
            title="No Students Found"
            description="No active students in the selected source session & class."
          />
        ) : (
          <div className="overflow-x-auto">
            <div className="p-3 border-b border-subtle flex justify-between items-center bg-surface-muted/40 text-xs">
              <span className="text-ink-secondary font-medium">
                {selectedCount} of {rows.length} students selected
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const next: Record<string, 'PROMOTE' | 'RETAIN' | 'ALUMNI'> = {};
                    rows.forEach((r) => {
                      next[r.student.id] = 'PROMOTE';
                    });
                    setActions(next);
                  }}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Set All Promote
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const next: Record<string, 'PROMOTE' | 'RETAIN' | 'ALUMNI'> = {};
                    rows.forEach((r) => {
                      next[r.student.id] = r.recommendedAction;
                    });
                    setActions(next);
                  }}
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Auto by Result
                </Button>
              </div>
            </div>

            <table className="w-full text-sm">
              <thead className="table-head">
                <tr>
                  <th className="p-3.5 w-10">
                    <TableCheckbox
                      checked={selectedCount === rows.length && rows.length > 0}
                      onChange={() => {
                        const allOn = selectedCount === rows.length;
                        const next: Record<string, boolean> = {};
                        rows.forEach((r) => {
                          next[r.student.id] = !allOn;
                        });
                        setSelectedIds(next);
                      }}
                      ariaLabel="Select all"
                    />
                  </th>
                  <th className="text-left p-3.5">Student</th>
                  <th className="text-center p-3.5">Section / Roll</th>
                  <th className="text-center p-3.5">Exam Result</th>
                  <th className="text-right p-3.5">Pending Due</th>
                  <th className="text-right p-3.5 w-48">Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.student.id} className="border-t border-subtle hover:bg-surface-hover/40">
                    <td className="p-3.5">
                      <TableCheckbox
                        checked={Boolean(selectedIds[r.student.id])}
                        onChange={() =>
                          setSelectedIds((prev) => ({ ...prev, [r.student.id]: !prev[r.student.id] }))
                        }
                        ariaLabel={`Select ${r.student.name}`}
                      />
                    </td>
                    <td className="p-3.5">
                      <div className="flex items-center gap-2.5">
                        <NameAvatar name={r.student.name} photoPath={r.student.photoPath} />
                        <div>
                          <div className="font-medium text-ink">{r.student.name}</div>
                          <div className="text-xs text-ink-muted">{r.student.admissionNumber}</div>
                        </div>
                      </div>
                    </td>
                    <td className="p-3.5 text-center text-ink-secondary">
                      {r.student.section?.name || '-'} / {r.student.rollNumber || '-'}
                    </td>
                    <td className="p-3.5 text-center">
                      {r.examStatus === 'PASS' ? (
                        <Badge variant="success">PASS ({r.percentage}%)</Badge>
                      ) : r.examStatus === 'FAIL' ? (
                        <Badge variant="danger">FAIL ({r.percentage}%)</Badge>
                      ) : (
                        <Badge variant="gray">PENDING</Badge>
                      )}
                    </td>
                    <td className="p-3.5 text-right font-medium">
                      {r.pendingDuePaise > 0 ? (
                        <span className="text-[var(--status-warning-fg)]">
                          {formatCurrency(r.pendingDuePaise)}
                        </span>
                      ) : (
                        <span className="text-[var(--status-success-fg)]">Cleared</span>
                      )}
                    </td>
                    <td className="p-3.5 text-right">
                      <select
                        value={actions[r.student.id] || 'PROMOTE'}
                        onChange={(e) =>
                          setActions((prev) => ({
                            ...prev,
                            [r.student.id]: e.target.value as 'PROMOTE' | 'RETAIN' | 'ALUMNI',
                          }))
                        }
                        className="input-base text-xs py-1.5"
                      >
                        <option value="PROMOTE">Promote to Next Class</option>
                        <option value="RETAIN">Retain in Same Class</option>
                        <option value="ALUMNI">Mark Passed Out / Alumni</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
