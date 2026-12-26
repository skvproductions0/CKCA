import { useState, useEffect } from 'react';
import { Database, Download, Upload, AlertTriangle, FolderOpen, HardDrive, RefreshCw, FileJson, RotateCcw } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { PageHeader, LoadingSpinner } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Modal';
import { OfflineSecurityPanel } from '../../components/security/OfflineSecurityPanel';
import { formatDateTime, apiCall } from '../../utils/helpers';

interface StorageInfo {
  schoolOnly: boolean;
  databasePath: string;
  uploadsPath: string;
  backupsPath: string;
  localDataPath: string;
  defaultLocalDataPath: string;
  isCustomLocalDataPath: boolean;
}

export default function BackupPage() {
  const { success, error: showError } = useToast();
  const { logout } = useAuth();
  const [backingUp, setBackingUp] = useState(false);
  const [backingUpJson, setBackingUpJson] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [syncingFolders, setSyncingFolders] = useState(false);
  const [updatingFolder, setUpdatingFolder] = useState(false);
  const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
  const [restorePath, setRestorePath] = useState('');
  const [auditLogs, setAuditLogs] = useState<Record<string, unknown>[]>([]);
  const [storageInfo, setStorageInfo] = useState<StorageInfo | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadAudit();
    loadStorageInfo();
  }, []);

  const loadStorageInfo = async () => {
    try {
      const info = await apiCall<StorageInfo>(() => window.api.backup.getStorageInfo());
      setStorageInfo(info);
    } catch { /* ignore */ }
  };

  const handleOpenFolder = async (folderPath: string) => {
    try {
      await apiCall(() => window.api.backup.openFolder(folderPath));
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to open folder');
    }
  };

  const handleSyncLocalData = async () => {
    setSyncingFolders(true);
    try {
      const result = await apiCall(() => window.api.backup.syncLocalData());
      await loadStorageInfo();
      success(
        `Synced JSON folders: ${result.studentsCount} students, ${result.teachersCount} teachers, ${result.classesCount} classes, ${result.admissionsCount} admissions, ${result.paymentsCount} payments, ${result.attendanceCount} attendance, ${result.examsCount} exams`
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to sync local JSON folders');
    } finally {
      setSyncingFolders(false);
    }
  };

  const handleChooseJsonFolder = async () => {
    setUpdatingFolder(true);
    try {
      const selected = await apiCall(() => window.api.backup.selectLocalDataLocation());
      if (!selected) return;
      const updated = await apiCall(() => window.api.backup.setLocalDataLocation(selected));
      await loadStorageInfo();
      success(`Local JSON data folder set to: ${updated.localDataPath}`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to update local JSON folder');
    } finally {
      setUpdatingFolder(false);
    }
  };

  const handleResetJsonFolder = async () => {
    setUpdatingFolder(true);
    try {
      const updated = await apiCall(() => window.api.backup.setLocalDataLocation(null));
      await loadStorageInfo();
      success(`Local JSON data folder reset to default: ${updated.localDataPath}`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to reset local JSON folder');
    } finally {
      setUpdatingFolder(false);
    }
  };

  const loadAudit = async () => {
    try {
      const data = await apiCall(() => window.api.audit.list({ action: 'BACKUP', limit: 10 }));
      setAuditLogs((data as { logs: Record<string, unknown>[] }).logs);
    } catch { /* ignore */ }
    finally { setLoading(false); }
  };

  const handleBackup = async () => {
    setBackingUp(true);
    try {
      const path = await apiCall(() => window.api.backup.create());
      success(`SQLite backup created: ${path}`);
      loadAudit();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Backup failed');
    } finally {
      setBackingUp(false);
    }
  };

  const handleJsonBackup = async () => {
    setBackingUpJson(true);
    try {
      const path = await apiCall(() => window.api.backup.createJson());
      success(`JSON backup created: ${path}`);
      loadAudit();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'JSON backup failed');
    } finally {
      setBackingUpJson(false);
    }
  };

  const handleSelectRestore = async () => {
    try {
      const path = await apiCall(() => window.api.backup.selectFile());
      if (path) {
        setRestorePath(path);
        setShowRestoreConfirm(true);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to select file');
    }
  };

  const handleRestore = async () => {
    setRestoring(true);
    try {
      await apiCall(() => window.api.backup.restore(restorePath));
      setShowRestoreConfirm(false);
      success('Database restored. Sign in again to load the restored school and academic year.');
      await logout();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div>
      <PageHeader title="Backup & Local JSON Storage" subtitle="Protect your school data and store all records locally in JSON format" />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
        <div className="card p-5">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-3 rounded-xl pastel-mint"><Download className="w-6 h-6" /></div>
            <div>
              <h3 className="font-semibold">Back Up This School</h3>
              <p className="text-sm text-ink-muted">Includes this school’s records, photos, documents and logos. Creator settings and other schools stay separate.</p>
            </div>
          </div>
          <p className="text-sm text-ink-secondary mb-4">
            JSON includes attachments in one file. When moving a SQLite backup, copy the <code>.assets</code> folder alongside the <code>.db</code> file to keep photos and documents.
          </p>
          <div className="flex flex-wrap gap-2.5">
            <Button onClick={handleJsonBackup} loading={backingUpJson}>
              <FileJson className="w-4 h-4" /> Backup as JSON
            </Button>
            <Button variant="secondary" onClick={handleBackup} loading={backingUp}>
              <Database className="w-4 h-4" /> Backup SQLite (.db)
            </Button>
          </div>
        </div>

        <div className="card p-5">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-3 rounded-xl pastel-peach"><Upload className="w-6 h-6" /></div>
            <div>
              <h3 className="font-semibold">Restore Backup</h3>
              <p className="text-sm text-ink-muted">Restore from a JSON (.json) or SQLite (.db) backup file</p>
            </div>
          </div>
          <div className="flex items-start gap-2 p-3 bg-[var(--status-warning-bg)] rounded-lg mb-4">
            <AlertTriangle className="w-5 h-5 text-[var(--status-warning-fg)] flex-shrink-0 mt-0.5" />
            <p className="text-sm text-[var(--status-warning-fg)]">A safety backup will be created before restoring.</p>
          </div>
          <Button variant="secondary" onClick={handleSelectRestore}><Upload className="w-4 h-4" /> Select Backup File (.json / .db)</Button>
        </div>
      </div>

      {storageInfo?.schoolOnly && (
        <div className="card p-5 mb-6 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-semibold">School backups</h3>
            <p className="text-xs text-ink-muted break-all">{storageInfo.backupsPath}</p>
          </div>
          <Button variant="secondary" onClick={() => handleOpenFolder(storageInfo.backupsPath)}>Open Folder</Button>
        </div>
      )}
      {storageInfo && !storageInfo.schoolOnly && (
        <div className="card p-5 mb-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2.5">
              <HardDrive className="w-5 h-5 text-primary" />
              <div>
                <h3 className="font-semibold">Local Device Storage Locations</h3>
                <p className="text-xs text-ink-muted">
                  All students, teachers, classes, admissions, fees &amp; payments, attendance, exams, results, settings, users, and audit logs are automatically synced to local JSON files.
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleSyncLocalData}
              loading={syncingFolders}
              className="flex-shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Sync All JSON Now
            </Button>
          </div>
          <div className="space-y-2.5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3 rounded-lg bg-primary-soft border border-subtle">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-xs font-semibold text-primary">
                    Local JSON Data Folder (All App Data in JSON)
                  </p>
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded pastel-purple">
                    {storageInfo.isCustomLocalDataPath ? 'Custom Folder' : 'Default'}
                  </span>
                </div>
                <p className="text-xs font-mono text-ink truncate mt-0.5" title={storageInfo.localDataPath}>
                  {storageInfo.localDataPath}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleChooseJsonFolder}
                  loading={updatingFolder}
                >
                  <FolderOpen className="w-3.5 h-3.5" /> Change Folder
                </Button>
                {storageInfo.isCustomLocalDataPath && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleResetJsonFolder}
                    loading={updatingFolder}
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reset Default
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleOpenFolder(storageInfo.localDataPath)}
                >
                  <FolderOpen className="w-3.5 h-3.5" /> Open Folder
                </Button>
              </div>
            </div>

            {[
              { label: 'Database File (SQLite Primary Engine)', path: storageInfo.databasePath },
              { label: 'Photos & Documents Folder', path: storageInfo.uploadsPath },
              { label: 'School backups (JSON & SQLite)', path: storageInfo.backupsPath },
            ].map((item) => (
              <div
                key={item.label}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg bg-surface-muted border border-subtle"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-ink-muted">{item.label}</p>
                  <p className="text-xs font-mono text-ink truncate" title={item.path}>
                    {item.path}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleOpenFolder(item.path)}
                  className="flex-shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" /> Open Folder
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card p-5">
        <h3 className="font-semibold mb-4">Recent Backup Activity</h3>
        {loading ? <LoadingSpinner /> : auditLogs.length === 0 ? (
          <p className="text-sm text-ink-muted">No backup activity yet</p>
        ) : (
          <div className="space-y-2">
            {auditLogs.map(log => (
              <div key={log.id as string} className="flex justify-between py-2 border-b border-subtle text-sm">
                <span>{log.details as string}</span>
                <span className="text-ink-muted">{formatDateTime(log.createdAt as string)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <OfflineSecurityPanel variant="school" onRestored={() => loadAudit()} />

      <ConfirmDialog
        isOpen={showRestoreConfirm}
        onClose={() => setShowRestoreConfirm(false)}
        onConfirm={handleRestore}
        title="Restore Database"
        message={`This will replace only this school’s records with the selected backup (${restorePath.split(/[\\/]/).pop()}). A safety backup will be created first. You will need to sign in again. Continue?`}
        confirmText="Restore"
        variant="danger"
        loading={restoring}
      />
    </div>
  );
}
