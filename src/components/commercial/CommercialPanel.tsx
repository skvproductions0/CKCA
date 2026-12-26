import { useState, useEffect, useCallback } from 'react';
import {
  Key,
  ArrowRightLeft,
  Wifi,
  Copy,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Play,
  Square,
  ShieldCheck,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { apiCall, formatDateTime } from '../../utils/helpers';

export function CommercialPanel() {
  const { success, error: showError } = useToast();

  // License status
  const [licStatus, setLicStatus] = useState<{
    status: 'ACTIVE' | 'UNLICENSED' | 'INVALID' | 'WRONG_MACHINE';
    machineId: string;
    hasTrustedPublicKey: boolean;
    trustedPublicKey: string | null;
    license: {
      licenseId: string;
      type: string;
      schoolName: string;
      schoolCode: string;
      plan: string;
      maxStudents: number;
      maxStaff: number;
      machineId: string;
      issuedAt: string;
    } | null;
    activatedAt: string | null;
    error: string | null;
  } | null>(null);

  const [pubKeyInput, setPubKeyInput] = useState('');
  const [activateKeyInput, setActivateKeyInput] = useState('');
  const [transferReceipt, setTransferReceipt] = useState<string | null>(null);
  const [busyLic, setBusyLic] = useState(false);

  // Vendor offline signer helper (optional collapsible)
  const [showIssuer, setShowIssuer] = useState(false);
  const [generatedPair, setGeneratedPair] = useState<{ publicKeyPem: string; privateKeyPem: string } | null>(null);
  const [issuerPrivKey, setIssuerPrivKey] = useState('');
  const [issueSchoolName, setIssueSchoolName] = useState('CK CAREER ACADEMY');
  const [issueSchoolCode, setIssueSchoolCode] = useState('CKCA01');
  const [issueMachineId, setIssueMachineId] = useState('');
  const [issuedKey, setIssuedKey] = useState<string | null>(null);
  const [reissueReceipt, setReissueReceipt] = useState('');
  const [reissueNewMachine, setReissueNewMachine] = useState('');

  // Offline LAN server
  const [lanStatus, setLanStatus] = useState<{
    running: boolean;
    port: number | null;
    urls: string[];
    activeClients: number;
    startedAt: string | null;
    firewallNote: string;
  } | null>(null);
  const [lanPort, setLanPort] = useState('4747');
  const [busyLan, setBusyLan] = useState(false);

  const loadAll = useCallback(async () => {
    if (!window.api?.license || !window.api?.lan) return;
    try {
      const [lic, lan] = await Promise.all([
        apiCall(() => window.api.license.status()),
        apiCall(() => window.api.lan.status()),
      ]);
      setLicStatus(lic);
      setIssueMachineId((prev) => prev || lic.machineId);
      setPubKeyInput((prev) => prev || lic.trustedPublicKey || '');
      setLanStatus(lan);
      if (lan.port) setLanPort(String(lan.port));
    } catch {
      // ignore on load
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      success(`${label} copied`);
    } catch {
      showError(`Could not copy ${label.toLowerCase()}`);
    }
  };

  const handleSavePublicKey = async () => {
    setBusyLic(true);
    try {
      const next = await apiCall(() => window.api.license.setPublicKey(pubKeyInput));
      setLicStatus(next);
      success('Trusted Ed25519 public key saved.');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Invalid public key');
    } finally {
      setBusyLic(false);
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activateKeyInput.trim()) return;
    setBusyLic(true);
    try {
      const next = await apiCall(() => window.api.license.activate(activateKeyInput.trim()));
      setLicStatus(next);
      setActivateKeyInput('');
      success('Lifetime license activated offline!');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Activation failed');
    } finally {
      setBusyLic(false);
    }
  };

  const handleDeactivateTransfer = async () => {
    setBusyLic(true);
    try {
      const res = await apiCall(() => window.api.license.deactivateForTransfer());
      setTransferReceipt(res.transferReceipt);
      await loadAll();
      success('License deactivated on this computer. Save the Transfer Receipt to re-activate on the new PC.');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Transfer deactivation failed');
    } finally {
      setBusyLic(false);
    }
  };

  const handleGenVendorPair = async () => {
    try {
      const pair = await apiCall(() => window.api.license.generateKeyPair());
      setGeneratedPair(pair);
      setPubKeyInput(pair.publicKeyPem);
      setIssuerPrivKey(pair.privateKeyPem);
      success('Generated Ed25519 vendor keypair. Store private key safely offline!');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Key generation failed');
    }
  };

  const handleIssueKey = async () => {
    try {
      const res = await apiCall(() =>
        window.api.license.issueKey(issuerPrivKey, {
          schoolName: issueSchoolName,
          schoolCode: issueSchoolCode,
          machineId: issueMachineId,
          plan: 'LIFETIME',
        })
      );
      setIssuedKey(res.licenseKey);
      success('Signed Lifetime Activation Key generated.');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to issue license key');
    }
  };

  const handleReissue = async () => {
    try {
      const res = await apiCall(() =>
        window.api.license.reissueFromReceipt(issuerPrivKey, reissueReceipt, reissueNewMachine)
      );
      setIssuedKey(res.licenseKey);
      success(`Re-issued license ${res.payload.licenseId} for ${reissueNewMachine}`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Transfer re-issue failed');
    }
  };

  const handleToggleLan = async () => {
    setBusyLan(true);
    try {
      if (lanStatus?.running) {
        const next = await apiCall(() => window.api.lan.stop());
        setLanStatus(next);
        success('Offline LAN server stopped.');
      } else {
        const next = await apiCall(() => window.api.lan.start(Number(lanPort) || 4747));
        setLanStatus(next);
        success(`Offline LAN server running on port ${next.port}`);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'LAN server action failed');
    } finally {
      setBusyLan(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Lifetime License & Transfer */}
      <div className="bg-[#0f172a] border border-slate-800 rounded-xl p-6 shadow-lg space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-800">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 flex-shrink-0">
              <Key className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white">Lifetime Activation Key &amp; Computer Transfer</h3>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                    licStatus?.status === 'ACTIVE'
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                      : licStatus?.status === 'WRONG_MACHINE' || licStatus?.status === 'INVALID'
                        ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                        : 'bg-slate-800 text-slate-300 border-slate-700'
                  }`}
                >
                  {licStatus?.status === 'ACTIVE' ? 'LIFETIME ACTIVE' : licStatus?.status || 'LOADING'}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Offline Ed25519 cryptographically signed license bound to this computer&apos;s hardware Machine ID. No internet required.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-lg border border-slate-700"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>

        {/* Machine ID */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3.5 rounded-lg bg-slate-900/70 border border-slate-800">
          <div>
            <p className="text-[11px] text-slate-400 uppercase font-semibold">This Computer&apos;s Machine ID</p>
            <p className="font-mono text-sm font-bold text-amber-300 mt-0.5">{licStatus?.machineId || 'Detecting...'}</p>
          </div>
          {licStatus?.machineId && (
            <button
              type="button"
              onClick={() => void copyText(licStatus.machineId, 'Machine ID')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700"
            >
              <Copy className="w-3.5 h-3.5" /> Copy ID
            </button>
          )}
        </div>

        {/* Active license info or error */}
        {licStatus?.status === 'ACTIVE' && licStatus.license && (
          <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2 text-xs">
            <p className="font-bold text-emerald-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" /> Lifetime License Verified ({licStatus.license.licenseId})
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-slate-300">
              <div>School: <strong className="text-white">{licStatus.license.schoolName} ({licStatus.license.schoolCode})</strong></div>
              <div>Limits: <strong className="text-white">{licStatus.license.maxStudents} students / {licStatus.license.maxStaff} staff</strong></div>
              <div>Activated: <strong className="text-white">{licStatus.activatedAt ? formatDateTime(licStatus.activatedAt) : '-'}</strong></div>
            </div>
            <div className="pt-2">
              <button
                type="button"
                disabled={busyLic}
                onClick={handleDeactivateTransfer}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/30 font-semibold"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" /> Deactivate &amp; Export Transfer Receipt (Change Computer)
              </button>
            </div>
          </div>
        )}

        {licStatus?.error && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>{licStatus.error}</span>
          </div>
        )}

        {transferReceipt && (
          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/40 space-y-2 text-xs">
            <p className="font-bold text-amber-300">Offline License Transfer Receipt (Send to Vendor / Re-issue for New PC)</p>
            <textarea readOnly value={transferReceipt} rows={3} className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 font-mono text-[11px] text-amber-200" />
            <button
              type="button"
              onClick={() => void copyText(transferReceipt, 'Transfer receipt')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold"
            >
              <Copy className="w-3.5 h-3.5" /> Copy Receipt
            </button>
          </div>
        )}

        {/* Activation form */}
        <form onSubmit={handleActivate} className="space-y-2.5">
          <label className="block text-xs font-semibold text-slate-300">Activate with Signed Lifetime Key</label>
          <textarea
            rows={2}
            value={activateKeyInput}
            onChange={(e) => setActivateKeyInput(e.target.value)}
            placeholder="Paste CKCALIC1.... key here"
            className="w-full bg-[#111827] border border-slate-700 text-white text-xs font-mono rounded-lg px-3 py-2 focus:outline-none focus:border-amber-500"
          />
          <button
            type="submit"
            disabled={busyLic || !activateKeyInput.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold disabled:opacity-50"
          >
            <ShieldCheck className="w-4 h-4" /> Activate Lifetime License
          </button>
        </form>

        {/* Vendor Offline Signing Tool Toggle */}
        <div className="pt-3 border-t border-slate-800 space-y-3">
          <button
            type="button"
            onClick={() => setShowIssuer((v) => !v)}
            className="text-xs font-semibold text-slate-400 hover:text-amber-300"
          >
            {showIssuer ? '▾ Hide' : '▸ Show'} Vendor Key Configuration &amp; Offline License Issuer
          </button>

          {showIssuer && (
            <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 space-y-3 text-xs">
              <p className="text-slate-400">
                Only the vendor Ed25519 <strong>public key</strong> is stored in the app database. Never leave your private key inside a client installation.
              </p>

              <div className="space-y-1.5">
                <label className="font-semibold text-slate-300">Trusted Ed25519 Public Key (PEM)</label>
                <textarea
                  rows={3}
                  value={pubKeyInput}
                  onChange={(e) => setPubKeyInput(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 font-mono text-[11px] text-slate-200"
                  placeholder="-----BEGIN PUBLIC KEY-----"
                />
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={handleSavePublicKey} disabled={busyLic} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-semibold">
                    Save Trusted Public Key
                  </button>
                  <button type="button" onClick={handleGenVendorPair} className="px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 font-semibold">
                    Generate New Vendor Keypair
                  </button>
                </div>
              </div>

              {generatedPair && (
                <p className="text-amber-300 text-[11px]">
                  Keypair generated and loaded below. Copy and store the private key safely offline before closing!
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input value={issueSchoolName} onChange={(e) => setIssueSchoolName(e.target.value)} placeholder="School Name" className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white" />
                <input value={issueSchoolCode} onChange={(e) => setIssueSchoolCode(e.target.value)} placeholder="School Code" className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white" />
                <input value={issueMachineId} onChange={(e) => setIssueMachineId(e.target.value)} placeholder="Target Machine ID" className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono" />
              </div>

              <textarea
                rows={3}
                value={issuerPrivKey}
                onChange={(e) => setIssuerPrivKey(e.target.value)}
                placeholder="Vendor Ed25519 Private Key (PEM — kept only in memory while signing)"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 font-mono text-[11px] text-slate-200"
              />
              <button type="button" onClick={handleIssueKey} className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold">
                Sign Lifetime Activation Key
              </button>

              <div className="pt-2 border-t border-slate-800 space-y-2">
                <p className="font-semibold text-slate-300">Re-issue From Transfer Receipt (New PC)</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input value={reissueReceipt} onChange={(e) => setReissueReceipt(e.target.value)} placeholder="Paste CKCAXFER1... receipt" className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono" />
                  <input value={reissueNewMachine} onChange={(e) => setReissueNewMachine(e.target.value)} placeholder="New PC Machine ID" className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono" />
                </div>
                <button type="button" onClick={handleReissue} className="px-3.5 py-1.5 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/30 font-semibold">
                  Verify Receipt &amp; Re-issue Key
                </button>
              </div>

              {issuedKey && (
                <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 space-y-1.5">
                  <p className="font-semibold text-emerald-300">Issued Activation Key:</p>
                  <textarea readOnly value={issuedKey} rows={2} className="w-full bg-slate-950 border border-slate-700 rounded p-2 font-mono text-[11px] text-emerald-200" />
                  <button type="button" onClick={() => void copyText(issuedKey, 'Activation key')} className="px-2.5 py-1 rounded bg-slate-800 text-slate-200 font-semibold">
                    Copy Key
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 2. Offline LAN Support */}
      <div className="bg-[#0f172a] border border-slate-800 rounded-xl p-6 shadow-lg space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 border ${lanStatus?.running ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400' : 'bg-slate-800 border-slate-700 text-slate-400'}`}>
              <Wifi className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white">Offline LAN Server (Local School Wi-Fi)</h3>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${lanStatus?.running ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-800 text-slate-400'}`}>
                  {lanStatus?.running ? 'RUNNING' : 'STOPPED'}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Lets staff phones, tablets, or other PCs on the same Wi-Fi view read-only school summary, students, classes, and documents with staff login.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1024}
              max={65535}
              disabled={lanStatus?.running}
              value={lanPort}
              onChange={(e) => setLanPort(e.target.value)}
              className="w-24 bg-[#111827] border border-slate-700 text-white text-xs rounded-lg px-2.5 py-2 font-mono disabled:opacity-50"
              aria-label="LAN server port"
            />
            <button
              type="button"
              disabled={busyLan}
              onClick={handleToggleLan}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold transition-colors ${
                lanStatus?.running
                  ? 'bg-rose-600 hover:bg-rose-500 text-white'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
              }`}
            >
              {lanStatus?.running ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {lanStatus?.running ? 'Stop LAN' : 'Start LAN'}
            </button>
          </div>
        </div>

        {lanStatus?.running && (
          <div className="p-3.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 space-y-2 text-xs">
            <p className="font-semibold text-emerald-300">
              Open any of these URLs on devices connected to the same local network ({lanStatus.activeClients} active client(s)):
            </p>
            <div className="flex flex-wrap gap-2">
              {lanStatus.urls.map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => void copyText(u, 'LAN URL')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-950 border border-emerald-500/40 font-mono text-emerald-200 hover:bg-slate-900"
                >
                  {u} <Copy className="w-3 h-3" />
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-400">{lanStatus.firewallNote}</p>
          </div>
        )}
      </div>
    </div>
  );
}
