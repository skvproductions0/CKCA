import { useState, useEffect, useCallback } from 'react';
import {
  Lock,
  Shield,
  Usb,
  KeyRound,
  RefreshCw,
  FolderOpen,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Copy,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiCall, cn, formatDateTime } from '../../utils/helpers';
import { notifyLockSettingsUpdated, requestScreenLock } from './ScreenLockOverlay';

interface DriveInfo {
  driveLetter: string;
  mountPath: string;
  label: string;
  freeBytes: number;
  totalBytes: number;
  freeFormatted: string;
  totalFormatted: string;
}

interface OfflineSecurityPanelProps {
  variant?: 'school' | 'creator';
  onRestored?: () => void;
}

export function OfflineSecurityPanel({ variant = 'school', onRestored }: OfflineSecurityPanelProps) {
  const { logout } = useAuth();
  const { success, error: showError } = useToast();
  const isCreator = variant === 'creator';

  // Encrypted backup state
  const [encPassword, setEncPassword] = useState('');
  const [encConfirm, setEncConfirm] = useState('');
  const [creatingEnc, setCreatingEnc] = useState(false);

  const [restoreFile, setRestoreFile] = useState('');
  const [restoreMeta, setRestoreMeta] = useState<{ scope: string; schoolCode: string | null; createdAt: string } | null>(null);
  const [restorePassword, setRestorePassword] = useState('');
  const [restoreCreatorPassword, setRestoreCreatorPassword] = useState('');
  const [restoringEnc, setRestoringEnc] = useState(false);

  // Pendrive backup state
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [loadingDrives, setLoadingDrives] = useState(false);
  const [selectedDrive, setSelectedDrive] = useState('');
  const [usbEncrypted, setUsbEncrypted] = useState(true);
  const [usbPassword, setUsbPassword] = useState('');
  const [usbConfirm, setUsbConfirm] = useState('');
  const [backingUpUsb, setBackingUpUsb] = useState(false);
  const [lastUsbResult, setLastUsbResult] = useState<{ backupPath: string; sha256: string; sizeFormatted: string } | null>(null);

  // Screen lock settings
  const [lockSettings, setLockSettings] = useState({ enabled: true, timeoutMinutes: 10 });
  const [savingLock, setSavingLock] = useState(false);

  // DB At-Rest Encryption status
  const [vaultStatus, setVaultStatus] = useState<{
    enabled: boolean;
    vaultExists: boolean;
    dpapiAvailable: boolean;
    dpapiProtected: boolean;
    lastSealedAt: string | null;
    note: string;
  } | null>(null);
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState<string | null>(null);
  const [busyVault, setBusyVault] = useState(false);
  const [disableSecret, setDisableSecret] = useState('');
  const [disableUseRecovery, setDisableUseRecovery] = useState(false);
  const [showDisableVault, setShowDisableVault] = useState(false);

  // Offline Recovery Codes
  const [recoveryStatus, setRecoveryStatus] = useState<{
    configured: boolean;
    total: number;
    remaining: number;
    generatedAt: string | null;
  } | null>(null);
  const [recPassword, setRecPassword] = useState('');
  const [freshCodes, setFreshCodes] = useState<string[] | null>(null);
  const [generatingCodes, setGeneratingCodes] = useState(false);

  const loadAll = useCallback(async () => {
    if (!window.api?.security) return;
    try {
      const [lock, vault, rec] = await Promise.all([
        apiCall(() => window.api.security.getLockSettings()),
        apiCall(() => window.api.security.getDbEncryptionStatus()),
        apiCall(() => window.api.security.getRecoveryCodesStatus()),
      ]);
      setLockSettings(lock);
      setVaultStatus(vault);
      setRecoveryStatus(rec);
    } catch {
      // ignore if user lacks privileges
    }
  }, []);

  const refreshDrives = useCallback(async () => {
    if (!window.api?.security?.listDrives) return;
    setLoadingDrives(true);
    try {
      const list = await apiCall(() => window.api.security.listDrives());
      setDrives(list || []);
      if (list && list.length > 0 && !selectedDrive) {
        setSelectedDrive(list[0].mountPath);
      }
    } catch {
      setDrives([]);
    } finally {
      setLoadingDrives(false);
    }
  }, [selectedDrive]);

  useEffect(() => {
    void loadAll();
    void refreshDrives();
  }, [loadAll, refreshDrives]);

  const cardClass = isCreator
    ? 'bg-[#0f172a] border border-slate-800 rounded-xl p-5 space-y-4 text-slate-100'
    : 'card p-5 space-y-4';
  const inputClass = isCreator
    ? 'w-full bg-[#111827] border border-slate-700 text-white text-xs rounded-lg px-3 py-2 focus:outline-none focus:border-amber-500'
    : 'input w-full text-sm';
  const subText = isCreator ? 'text-slate-400' : 'text-ink-muted';
  const headingText = isCreator ? 'text-white' : 'text-ink';
  const btnPrimary = isCreator
    ? 'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold disabled:opacity-50'
    : 'btn-primary btn-sm';
  const btnSecondary = isCreator
    ? 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold disabled:opacity-50'
    : 'btn-secondary btn-sm';

  const downloadTextFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      success(`${label} copied to clipboard`);
    } catch {
      showError(`Could not copy ${label.toLowerCase()}`);
    }
  };

  // === Handlers ===

  const handleCreateEncrypted = async (e: React.FormEvent) => {
    e.preventDefault();
    if (encPassword.trim().length < 10) {
      showError('Backup password must be at least 10 characters.');
      return;
    }
    if (encPassword !== encConfirm) {
      showError('Backup passwords do not match.');
      return;
    }
    setCreatingEnc(true);
    try {
      const res = await apiCall(() => window.api.security.createEncryptedBackup(encPassword));
      success(`Encrypted backup saved: ${res.filename} (${res.sizeFormatted})`);
      setEncPassword('');
      setEncConfirm('');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Encrypted backup failed');
    } finally {
      setCreatingEnc(false);
    }
  };

  const handlePickEncryptedFile = async () => {
    try {
      const file = await apiCall(() => window.api.security.selectEncryptedBackup());
      if (!file) return;
      const meta = await apiCall(() => window.api.security.inspectEncryptedBackup(file));
      setRestoreFile(file);
      setRestoreMeta(meta);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Invalid encrypted backup file');
    }
  };

  const handleRestoreEncrypted = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restoreFile || !restorePassword) {
      showError('Select an encrypted backup file and enter its password.');
      return;
    }
    if (isCreator && !restoreCreatorPassword) {
      showError('Enter your Creator password to authorize restore.');
      return;
    }
    setRestoringEnc(true);
    try {
      const res = await apiCall(() =>
        window.api.security.restoreEncryptedBackup(
          restoreFile,
          restorePassword,
          isCreator ? restoreCreatorPassword : undefined
        )
      );
      success(`Restored ${res.restoredFrom}. Please sign in again.`);
      setRestoreFile('');
      setRestoreMeta(null);
      setRestorePassword('');
      setRestoreCreatorPassword('');
      onRestored?.();
      await logout();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to restore encrypted backup');
    } finally {
      setRestoringEnc(false);
    }
  };

  const handlePickUsbFolder = async () => {
    try {
      const folder = await apiCall(() => window.api.security.selectPendriveFolder());
      if (folder) setSelectedDrive(folder);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to pick folder');
    }
  };

  const handleUsbBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDrive) {
      showError('Connect a USB pendrive or select a folder.');
      return;
    }
    if (usbEncrypted) {
      if (usbPassword.trim().length < 10) {
        showError('USB backup password must be at least 10 characters.');
        return;
      }
      if (usbPassword !== usbConfirm) {
        showError('USB backup passwords do not match.');
        return;
      }
    }
    setBackingUpUsb(true);
    setLastUsbResult(null);
    try {
      const res = await apiCall(() =>
        window.api.security.backupToPendrive({
          targetRoot: selectedDrive,
          encrypted: usbEncrypted,
          password: usbEncrypted ? usbPassword : undefined,
        })
      );
      setLastUsbResult({
        backupPath: res.backupPath,
        sha256: res.sha256,
        sizeFormatted: res.sizeFormatted,
      });
      setUsbPassword('');
      setUsbConfirm('');
      success(`Pendrive backup verified (${res.sizeFormatted}). Safely eject your drive.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Pendrive backup failed');
    } finally {
      setBackingUpUsb(false);
    }
  };

  const handleSaveLockPolicy = async (next: { enabled: boolean; timeoutMinutes: number }) => {
    setSavingLock(true);
    try {
      const saved = await apiCall(() => window.api.security.updateLockSettings(next));
      setLockSettings(saved);
      notifyLockSettingsUpdated(saved);
      success(saved.enabled ? `Screen lock set to ${saved.timeoutMinutes} min` : 'Automatic screen lock disabled');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to update screen lock');
    } finally {
      setSavingLock(false);
    }
  };

  const handleEnableVault = async () => {
    setBusyVault(true);
    try {
      const res = await apiCall(() => window.api.security.enableDbEncryption());
      setGeneratedRecoveryKey(res.recoveryKey);
      await loadAll();
      success('Database at-rest encryption enabled. Save your Recovery Key now!');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to enable encryption');
    } finally {
      setBusyVault(false);
    }
  };

  const handleSealVaultNow = async () => {
    setBusyVault(true);
    try {
      const res = await apiCall(() => window.api.security.sealDatabaseNow());
      setVaultStatus(res.status);
      success('Encrypted vault snapshot updated and verified.');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to seal vault');
    } finally {
      setBusyVault(false);
    }
  };

  const handleDisableVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disableSecret) {
      showError('Enter your password or Recovery Key.');
      return;
    }
    setBusyVault(true);
    try {
      await apiCall(() => window.api.security.disableDbEncryption(disableSecret, disableUseRecovery));
      setDisableSecret('');
      setShowDisableVault(false);
      await loadAll();
      success('Database at-rest encryption disabled.');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to disable encryption');
    } finally {
      setBusyVault(false);
    }
  };

  const handleGenerateCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recPassword) {
      showError('Enter your current password to generate recovery codes.');
      return;
    }
    setGeneratingCodes(true);
    try {
      const res = await apiCall(() => window.api.security.generateRecoveryCodes(recPassword));
      setFreshCodes(res.codes);
      setRecPassword('');
      await loadAll();
      success('Generated 8 single-use offline recovery codes. Save them somewhere safe!');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to generate recovery codes');
    } finally {
      setGeneratingCodes(false);
    }
  };

  return (
    <div className="space-y-5 mt-6">
      <div className="flex items-center gap-2">
        <Shield className={cn('w-5 h-5', isCreator ? 'text-amber-400' : 'text-primary')} />
        <h2 className={cn('text-lg font-bold', headingText)}>Offline Security Controls</h2>
      </div>

      {/* 1. Password-Protected Encrypted Backup (.ckcabak) */}
      <div className={cardClass}>
        <div className="flex items-start gap-3">
          <Lock className={cn('w-5 h-5 mt-0.5 flex-shrink-0', isCreator ? 'text-amber-400' : 'text-primary')} />
          <div>
            <h3 className={cn('font-semibold text-sm', headingText)}>Password-Protected Backup (.ckcabak)</h3>
            <p className={cn('text-xs mt-0.5', subText)}>
              Single portable file encrypted with AES-256-GCM + scrypt, including photos &amp; documents. If you forget the password, it cannot be recovered.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form onSubmit={handleCreateEncrypted} className="space-y-2.5 p-3.5 rounded-xl bg-black/5 dark:bg-slate-900/60 border border-subtle/50">
            <p className={cn('text-xs font-semibold', headingText)}>Create Encrypted Backup</p>
            <input
              type="password"
              placeholder="New backup password (min 10 chars)"
              value={encPassword}
              onChange={(e) => setEncPassword(e.target.value)}
              className={inputClass}
              autoComplete="new-password"
            />
            <input
              type="password"
              placeholder="Confirm backup password"
              value={encConfirm}
              onChange={(e) => setEncConfirm(e.target.value)}
              className={inputClass}
              autoComplete="new-password"
            />
            <button type="submit" disabled={creatingEnc} className={btnPrimary}>
              <Download className="w-3.5 h-3.5" />
              {creatingEnc ? 'Encrypting...' : 'Create Encrypted Backup'}
            </button>
          </form>

          <form onSubmit={handleRestoreEncrypted} className="space-y-2.5 p-3.5 rounded-xl bg-black/5 dark:bg-slate-900/60 border border-subtle/50">
            <p className={cn('text-xs font-semibold', headingText)}>Restore Encrypted Backup</p>
            <div className="flex gap-2">
              <button type="button" onClick={handlePickEncryptedFile} className={btnSecondary}>
                <Upload className="w-3.5 h-3.5" /> Select .ckcabak
              </button>
              {restoreFile && (
                <span className={cn('text-[11px] font-mono truncate self-center', subText)} title={restoreFile}>
                  {restoreFile.split(/[\\/]/).pop()}
                </span>
              )}
            </div>
            {restoreMeta && (
              <p className={cn('text-[11px]', subText)}>
                Scope: <strong>{restoreMeta.scope}</strong>
                {restoreMeta.schoolCode ? ` (${restoreMeta.schoolCode})` : ''} • {formatDateTime(restoreMeta.createdAt)}
              </p>
            )}
            <input
              type="password"
              placeholder="Backup file password"
              value={restorePassword}
              onChange={(e) => setRestorePassword(e.target.value)}
              className={inputClass}
            />
            {isCreator && (
              <input
                type="password"
                placeholder="Creator root password (required)"
                value={restoreCreatorPassword}
                onChange={(e) => setRestoreCreatorPassword(e.target.value)}
                className={inputClass}
              />
            )}
            <button type="submit" disabled={restoringEnc || !restoreFile} className={btnSecondary}>
              {restoringEnc ? 'Decrypting & Restoring...' : 'Decrypt & Restore'}
            </button>
          </form>
        </div>
      </div>

      {/* 2. Pendrive / USB Backup */}
      <div className={cardClass}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Usb className={cn('w-5 h-5 mt-0.5 flex-shrink-0', isCreator ? 'text-emerald-400' : 'text-primary')} />
            <div>
              <h3 className={cn('font-semibold text-sm', headingText)}>Pendrive / External USB Backup</h3>
              <p className={cn('text-xs mt-0.5', subText)}>
                Copies directly into <code>CKCA-Backups/</code> and verifies SHA-256 checksum by reading back from the drive.
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={refreshDrives} className={btnSecondary} disabled={loadingDrives}>
              <RefreshCw className={cn('w-3.5 h-3.5', loadingDrives && 'animate-spin')} /> Detect USB
            </button>
            <button type="button" onClick={handlePickUsbFolder} className={btnSecondary}>
              <FolderOpen className="w-3.5 h-3.5" /> Browse
            </button>
          </div>
        </div>

        <form onSubmit={handleUsbBackup} className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {drives.length === 0 ? (
              <p className={cn('text-xs', subText)}>
                No removable USB drives detected automatically. Plug in a pendrive and click Detect USB, or use Browse to pick an external folder.
              </p>
            ) : (
              drives.map((d) => (
                <button
                  key={d.mountPath}
                  type="button"
                  onClick={() => setSelectedDrive(d.mountPath)}
                  className={cn(
                    'px-3 py-2 rounded-lg text-xs border text-left transition-colors',
                    selectedDrive === d.mountPath
                      ? isCreator
                        ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                        : 'border-primary bg-primary-soft text-primary'
                      : isCreator
                        ? 'border-slate-700 bg-slate-900 text-slate-300'
                        : 'border-subtle bg-surface-muted text-ink-secondary'
                  )}
                >
                  <div className="font-bold">{d.driveLetter} {d.label}</div>
                  <div className="text-[10px] opacity-80">{d.freeFormatted} free of {d.totalFormatted}</div>
                </button>
              ))
            )}
          </div>

          {selectedDrive && (
            <p className={cn('text-[11px] font-mono break-all', subText)}>
              Target: {selectedDrive}
            </p>
          )}

          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={usbEncrypted}
              onChange={(e) => setUsbEncrypted(e.target.checked)}
              className="rounded"
            />
            <span className={headingText}>Encrypt pendrive backup with password (recommended)</span>
          </label>

          {usbEncrypted && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="password"
                placeholder="USB backup password (min 10 chars)"
                value={usbPassword}
                onChange={(e) => setUsbPassword(e.target.value)}
                className={inputClass}
              />
              <input
                type="password"
                placeholder="Confirm USB backup password"
                value={usbConfirm}
                onChange={(e) => setUsbConfirm(e.target.value)}
                className={inputClass}
              />
            </div>
          )}

          <button type="submit" disabled={backingUpUsb || !selectedDrive} className={btnPrimary}>
            <Usb className="w-3.5 h-3.5" />
            {backingUpUsb ? 'Writing & Verifying...' : 'Back Up to Pendrive'}
          </button>

          {lastUsbResult && (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs space-y-1">
              <p className="font-semibold text-emerald-500 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> Verified &amp; ready for safe eject ({lastUsbResult.sizeFormatted})
              </p>
              <p className={cn('font-mono text-[11px] break-all', subText)}>{lastUsbResult.backupPath}</p>
              <p className={cn('font-mono text-[10px] break-all', subText)}>SHA-256: {lastUsbResult.sha256}</p>
            </div>
          )}
        </form>
      </div>

      {/* 3. Automatic Screen Lock */}
      <div className={cardClass}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className={cn('font-semibold text-sm', headingText)}>Automatic Screen Lock</h3>
            <p className={cn('text-xs mt-0.5', subText)}>
              Blocks all IPC data requests after inactivity until you re-enter your password. Shortcut: <code>Ctrl+Shift+L</code>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer mr-2">
              <input
                type="checkbox"
                checked={lockSettings.enabled}
                disabled={savingLock}
                onChange={(e) => void handleSaveLockPolicy({ ...lockSettings, enabled: e.target.checked })}
              />
              <span className={headingText}>Enabled</span>
            </label>
            <select
              value={lockSettings.timeoutMinutes}
              disabled={savingLock || !lockSettings.enabled}
              onChange={(e) => void handleSaveLockPolicy({ ...lockSettings, timeoutMinutes: Number(e.target.value) })}
              className={cn(inputClass, 'w-32')}
              aria-label="Auto-lock timeout"
            >
              {[1, 5, 10, 15, 30].map((m) => (
                <option key={m} value={m}>{m} min</option>
              ))}
            </select>
            <button type="button" onClick={requestScreenLock} className={btnSecondary}>
              <Lock className="w-3.5 h-3.5" /> Lock Now
            </button>
          </div>
        </div>
      </div>

      {/* 4. Database At-Rest Encryption Vault */}
      <div className={cardClass}>
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className={cn('font-semibold text-sm', headingText)}>Database Encryption (At Rest)</h3>
              <span
                className={cn(
                  'px-2 py-0.5 rounded-full text-[10px] font-bold',
                  vaultStatus?.enabled ? 'bg-emerald-500/15 text-emerald-500' : 'bg-amber-500/15 text-amber-500'
                )}
              >
                {vaultStatus?.enabled ? 'AES-256-GCM Enabled' : 'Plain SQLite'}
              </span>
            </div>
            <p className={cn('text-xs mt-1 max-w-2xl', subText)}>
              {vaultStatus?.note || 'Checking vault status...'}
            </p>
            {vaultStatus?.lastSealedAt && (
              <p className={cn('text-[11px] mt-1', subText)}>
                Last sealed: {formatDateTime(vaultStatus.lastSealedAt)} • OS DPAPI: {vaultStatus.dpapiProtected ? 'Active' : 'Recovery Key only'}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2 flex-shrink-0">
            {!vaultStatus?.enabled ? (
              <button type="button" onClick={handleEnableVault} disabled={busyVault} className={btnPrimary}>
                <Shield className="w-3.5 h-3.5" /> {busyVault ? 'Enabling...' : 'Enable Encryption'}
              </button>
            ) : (
              <>
                <button type="button" onClick={handleSealVaultNow} disabled={busyVault} className={btnSecondary}>
                  Seal Vault Now
                </button>
                <button type="button" onClick={() => setShowDisableVault((v) => !v)} className={btnSecondary}>
                  Disable
                </button>
              </>
            )}
          </div>
        </div>

        {generatedRecoveryKey && (
          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/40 space-y-2">
            <p className="text-xs font-bold text-amber-500 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" /> Save This Database Recovery Key Offline (Shown Once)
            </p>
            <p className={cn('font-mono text-sm font-bold tracking-wider break-all', headingText)}>
              {generatedRecoveryKey}
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => copyText(generatedRecoveryKey, 'Recovery key')} className={btnSecondary}>
                <Copy className="w-3.5 h-3.5" /> Copy
              </button>
              <button
                type="button"
                onClick={() => downloadTextFile('CKCA-DB-Recovery-Key.txt', `CKCA Database Recovery Key\nGenerated: ${new Date().toISOString()}\n\n${generatedRecoveryKey}\n\nKeep this key offline in a safe place.`)}
                className={btnSecondary}
              >
                <Download className="w-3.5 h-3.5" /> Save .txt
              </button>
              <button type="button" onClick={() => setGeneratedRecoveryKey(null)} className={btnPrimary}>
                I Have Saved It
              </button>
            </div>
          </div>
        )}

        {showDisableVault && vaultStatus?.enabled && (
          <form onSubmit={handleDisableVault} className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-2.5">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={disableUseRecovery}
                onChange={(e) => setDisableUseRecovery(e.target.checked)}
              />
              <span className={headingText}>Verify using Recovery Key instead of password</span>
            </label>
            <div className="flex gap-2">
              <input
                type="password"
                placeholder={disableUseRecovery ? 'Enter 24-char Recovery Key' : 'Enter your current password'}
                value={disableSecret}
                onChange={(e) => setDisableSecret(e.target.value)}
                className={inputClass}
              />
              <button type="submit" disabled={busyVault} className={btnSecondary}>
                Confirm Disable
              </button>
            </div>
          </form>
        )}
      </div>

      {/* 5. Offline Recovery Codes */}
      <div className={cardClass}>
        <div className="flex items-start gap-3">
          <KeyRound className={cn('w-5 h-5 mt-0.5 flex-shrink-0', isCreator ? 'text-amber-400' : 'text-primary')} />
          <div className="flex-1">
            <h3 className={cn('font-semibold text-sm', headingText)}>Offline Password Recovery Codes</h3>
            <p className={cn('text-xs mt-0.5', subText)}>
              {recoveryStatus?.configured
                ? `${recoveryStatus.remaining} of ${recoveryStatus.total} unused single-use code(s) available (only bcrypt hashes are stored).`
                : 'No recovery codes configured yet. Generate 8 single-use codes to recover access offline if you forget your password.'}
            </p>
          </div>
        </div>

        <form onSubmit={handleGenerateCodes} className="flex flex-wrap gap-2">
          <input
            type="password"
            placeholder="Current password to generate / rotate codes"
            value={recPassword}
            onChange={(e) => setRecPassword(e.target.value)}
            className={cn(inputClass, 'flex-1 min-w-[220px]')}
          />
          <button type="submit" disabled={generatingCodes || !recPassword} className={btnPrimary}>
            <KeyRound className="w-3.5 h-3.5" />
            {generatingCodes ? 'Generating...' : recoveryStatus?.configured ? 'Regenerate 8 Codes' : 'Generate 8 Codes'}
          </button>
        </form>

        {freshCodes && (
          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/40 space-y-3">
            <p className="text-xs font-bold text-amber-500 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" /> Store These 8 Recovery Codes Safely (Shown Once)
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs font-bold">
              {freshCodes.map((c) => (
                <div key={c} className={cn('px-2.5 py-1.5 rounded-lg border text-center', isCreator ? 'bg-slate-900 border-slate-700 text-white' : 'bg-surface border-subtle text-ink')}>
                  {c}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => copyText(freshCodes.join('\n'), 'Recovery codes')} className={btnSecondary}>
                <Copy className="w-3.5 h-3.5" /> Copy All
              </button>
              <button
                type="button"
                onClick={() => downloadTextFile('CKCA-Recovery-Codes.txt', `CKCA Offline Single-Use Recovery Codes\nGenerated: ${new Date().toISOString()}\n\n${freshCodes.join('\n')}\n\nEach code can only be used once.`)}
                className={btnSecondary}
              >
                <Download className="w-3.5 h-3.5" /> Save .txt
              </button>
              <button type="button" onClick={() => setFreshCodes(null)} className={btnPrimary}>
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
