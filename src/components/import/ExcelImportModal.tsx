import React, { useState, useRef } from 'react';
import { Upload, Download, CheckCircle2, AlertTriangle, FileSpreadsheet } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Common';
import { useToast } from '../../context/ToastContext';
import { useApp } from '../../context/AppContext';
import { apiCall } from '../../utils/helpers';

interface ImportRow {
  rowNumber: number;
  status: 'VALID' | 'DUPLICATE' | 'ERROR';
  data: Record<string, string>;
  issues: string[];
}

interface PreviewState {
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  errorCount: number;
  rows: ImportRow[];
}

interface ExcelImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  kind: 'students' | 'teachers';
  onImported: () => void;
}

export function ExcelImportModal({ isOpen, onClose, kind, onImported }: ExcelImportModalProps) {
  const { academicYear } = useApp();
  const { success, error: showError } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [createMissingClasses, setCreateMissingClasses] = useState(true);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);

  const reset = () => {
    setFile(null);
    setPreview(null);
    setLoading(false);
    setCommitting(false);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleDownloadTemplate = async () => {
    try {
      const saved = await apiCall(() => window.api.imports.saveTemplate(kind));
      if (saved) success(`Template saved: ${saved}`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to save template');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    e.target.value = '';
    if (!selected) return;
    if (!selected.name.toLowerCase().endsWith('.xlsx')) {
      showError('Select an Excel workbook (.xlsx) file.');
      return;
    }
    setFile(selected);
    setLoading(true);
    try {
      const buf = await selected.arrayBuffer();
      const result = await apiCall(() => window.api.imports.preview(kind, buf));
      setPreview(result);
    } catch (err) {
      setFile(null);
      setPreview(null);
      showError(err instanceof Error ? err.message : 'Could not read Excel file');
    } finally {
      setLoading(false);
    }
  };

  const handleCommit = async () => {
    if (!file || !preview || preview.validCount === 0) return;
    setCommitting(true);
    try {
      const buf = await file.arrayBuffer();
      const res = await apiCall(() =>
        window.api.imports.commit(kind, buf, {
          academicYearId: academicYear?.id,
          createMissingClasses,
        })
      );
      success(
        `Imported ${res.importedCount} ${kind}! (${res.skippedCount} skipped` +
          (res.createdClasses.length ? `, created classes: ${res.createdClasses.join(', ')}` : '') +
          ')'
      );
      onImported();
      handleClose();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Bulk import failed');
    } finally {
      setCommitting(false);
    }
  };

  const title = kind === 'students' ? 'Bulk Import Students from Excel (.xlsx)' : 'Bulk Import Teachers from Excel (.xlsx)';

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={title} size="xl">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-surface-muted border border-subtle">
          <div className="flex items-center gap-2.5 text-sm text-ink-secondary">
            <FileSpreadsheet className="w-5 h-5 text-primary flex-shrink-0" />
            <span>Download the formatted template, fill your rows, then upload to preview before importing.</span>
          </div>
          <Button size="sm" variant="secondary" onClick={handleDownloadTemplate}>
            <Download className="w-4 h-4" /> Sample Template (.xlsx)
          </Button>
        </div>

        <div
          onClick={() => fileRef.current?.click()}
          className="border-2 border-dashed border-subtle hover:border-primary rounded-2xl p-6 text-center cursor-pointer bg-surface-muted/50 transition-colors"
        >
          <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={handleFileChange} />
          <Upload className="w-6 h-6 text-primary mx-auto mb-1.5" />
          <p className="text-sm font-medium text-ink">
            {loading ? 'Validating Excel rows...' : file ? file.name : 'Click to select an Excel (.xlsx) file'}
          </p>
          <p className="text-xs text-ink-muted mt-0.5">Maximum 10 MB • Up to 2,000 rows per import</p>
        </div>

        {preview && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="info">Total: {preview.totalRows}</Badge>
                <Badge variant="success">Valid: {preview.validCount}</Badge>
                <Badge variant="warning">Duplicates: {preview.duplicateCount}</Badge>
                <Badge variant="danger">Errors: {preview.errorCount}</Badge>
              </div>
              {kind === 'students' && (
                <label className="inline-flex items-center gap-2 text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createMissingClasses}
                    onChange={(e) => setCreateMissingClasses(e.target.checked)}
                    className="table-checkbox"
                  />
                  Auto-create missing Classes &amp; Sections
                </label>
              )}
            </div>

            <div className="max-h-64 overflow-auto border border-subtle rounded-xl">
              <table className="w-full text-xs">
                <thead className="table-head sticky top-0">
                  <tr>
                    <th className="p-2.5 text-left">Row</th>
                    <th className="p-2.5 text-left">Status</th>
                    <th className="p-2.5 text-left">Name</th>
                    <th className="p-2.5 text-left">{kind === 'students' ? 'Adm No / Class' : 'Employee ID / Subject'}</th>
                    <th className="p-2.5 text-left">Notes / Issues</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 100).map((r) => (
                    <tr key={r.rowNumber} className="border-t border-subtle">
                      <td className="p-2.5 font-mono text-ink-muted">{r.rowNumber}</td>
                      <td className="p-2.5">
                        {r.status === 'VALID' ? (
                          <span className="inline-flex items-center gap-1 text-[var(--status-success-fg)] font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Valid
                          </span>
                        ) : (
                          <span className={`inline-flex items-center gap-1 font-semibold ${r.status === 'DUPLICATE' ? 'text-[var(--status-warning-fg)]' : 'text-[var(--status-danger-fg)]'}`}>
                            <AlertTriangle className="w-3.5 h-3.5" /> {r.status === 'DUPLICATE' ? 'Duplicate' : 'Error'}
                          </span>
                        )}
                      </td>
                      <td className="p-2.5 font-medium text-ink">{r.data.name || '-'}</td>
                      <td className="p-2.5 text-ink-secondary">
                        {kind === 'students'
                          ? `${r.data.admissionNumber || 'Auto'} / ${r.data.className || '-'}${r.data.sectionName ? `-${r.data.sectionName}` : ''}`
                          : `${r.data.employeeId || '-'} / ${r.data.subject || '-'}`}
                      </td>
                      <td className="p-2.5 text-ink-muted">{r.issues.join(' ') || 'Ready to import'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {preview.rows.length > 100 && (
              <p className="text-[11px] text-ink-muted">Showing first 100 rows of {preview.rows.length}.</p>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
          <Button variant="secondary" onClick={handleClose}>Cancel</Button>
          <Button
            onClick={handleCommit}
            loading={committing}
            disabled={!preview || preview.validCount === 0 || committing}
          >
            Import {preview ? preview.validCount : 0} Valid Row(s)
          </Button>
        </div>
      </div>
    </Modal>
  );
}
