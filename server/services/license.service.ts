import crypto from 'crypto';
import os from 'os';
import { getPrismaClient } from '../database/client';
import { createCreatorAuditLog, createAuditLog } from './auth.service';

const LICENSE_PREFIX = 'CKCALIC1';
const TRANSFER_PREFIX = 'CKCAXFER1';
const CONFIG_ACTIVE_LICENSE = 'commercial_active_license';
const CONFIG_TRUSTED_PUBKEY = 'commercial_license_pubkey';
const CONFIG_TRANSFER_LOG = 'commercial_transfer_receipts';

export interface LicensePayload {
  version: 1;
  licenseId: string;
  type: 'LIFETIME';
  schoolName: string;
  schoolCode: string;
  plan: 'BASIC' | 'STANDARD' | 'PREMIUM' | 'LIFETIME';
  maxStudents: number;
  maxStaff: number;
  machineId: string;
  issuedAt: string;
}

export interface TransferReceiptPayload {
  version: 1;
  receiptId: string;
  licenseId: string;
  oldMachineId: string;
  schoolName: string;
  schoolCode: string;
  plan: string;
  deactivatedAt: string;
  nonce: string;
}

export interface LicenseStatus {
  status: 'ACTIVE' | 'UNLICENSED' | 'INVALID' | 'WRONG_MACHINE';
  machineId: string;
  hasTrustedPublicKey: boolean;
  trustedPublicKey: string | null;
  license: LicensePayload | null;
  activatedAt: string | null;
  error: string | null;
}

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

/**
 * Generates a deterministic offline hardware fingerprint (Machine ID)
 * without sending any information over the network.
 */
export function getMachineId(): string {
  const macs: string[] = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const iface of list || []) {
      if (!iface.internal && iface.mac && iface.mac !== '00:00:00:00:00:00') {
        macs.push(iface.mac.toLowerCase());
      }
    }
  }
  macs.sort();
  const cpuModel = os.cpus()?.[0]?.model || 'unknown-cpu';
  const raw = [
    process.platform,
    process.arch,
    os.hostname().toLowerCase(),
    cpuModel,
    macs.slice(0, 3).join(','),
  ].join('|');

  const digest = crypto.createHash('sha256').update(raw).digest('hex').toUpperCase();
  return `CKCA-${digest.slice(0, 4)}-${digest.slice(4, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}`;
}

/**
 * Vendor helper: generates a fresh Ed25519 signing keypair.
 * The private key must be kept strictly offline by the vendor — never embedded in client builds.
 */
export function generateVendorKeyPair(): { publicKeyPem: string; privateKeyPem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKeyPem: publicKey, privateKeyPem: privateKey };
}

/**
 * Vendor helper: signs a lifetime offline activation key bound to a specific Machine ID.
 */
export function issueLifetimeLicenseKey(
  privateKeyPem: string,
  params: {
    schoolName: string;
    schoolCode: string;
    machineId: string;
    plan?: LicensePayload['plan'];
    maxStudents?: number;
    maxStaff?: number;
    licenseId?: string;
  }
): { licenseKey: string; payload: LicensePayload } {
  const machineId = params.machineId.trim().toUpperCase();
  if (!/^CKCA-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(machineId)) {
    throw new Error('Invalid Machine ID format (expected CKCA-XXXX-XXXX-XXXX-XXXX).');
  }
  if (!params.schoolName.trim() || !params.schoolCode.trim()) {
    throw new Error('School name and school code are required.');
  }

  const payload: LicensePayload = {
    version: 1,
    licenseId: params.licenseId?.trim() || `LIC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    type: 'LIFETIME',
    schoolName: params.schoolName.trim(),
    schoolCode: params.schoolCode.trim().toUpperCase(),
    plan: params.plan || 'LIFETIME',
    maxStudents: Math.max(1, Number(params.maxStudents) || 5000),
    maxStaff: Math.max(1, Number(params.maxStaff) || 500),
    machineId,
    issuedAt: new Date().toISOString(),
  };

  const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const payloadPart = toBase64Url(payloadBytes);
  const signature = crypto.sign(null, payloadBytes, crypto.createPrivateKey(privateKeyPem));
  const licenseKey = `${LICENSE_PREFIX}.${payloadPart}.${toBase64Url(signature)}`;
  return { licenseKey, payload };
}

export function verifyLicenseKey(
  licenseKey: string,
  publicKeyPem: string,
  expectedMachineId?: string
): LicensePayload {
  const cleaned = String(licenseKey || '').trim().replace(/\s+/g, '');
  const parts = cleaned.split('.');
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX) {
    throw new Error('Invalid activation key format.');
  }

  const payloadBytes = fromBase64Url(parts[1]);
  const signatureBytes = fromBase64Url(parts[2]);

  let valid = false;
  try {
    valid = crypto.verify(null, payloadBytes, crypto.createPublicKey(publicKeyPem), signatureBytes);
  } catch {
    throw new Error('Activation key signature could not be verified.');
  }
  if (!valid) {
    throw new Error('Activation key signature is invalid or has been tampered with.');
  }

  let payload: LicensePayload;
  try {
    payload = JSON.parse(payloadBytes.toString('utf8'));
  } catch {
    throw new Error('Activation key payload is corrupted.');
  }
  if (payload.version !== 1 || payload.type !== 'LIFETIME' || !payload.machineId || !payload.licenseId) {
    throw new Error('Unsupported or incomplete activation key.');
  }
  if (expectedMachineId && payload.machineId.toUpperCase() !== expectedMachineId.toUpperCase()) {
    throw new Error(`This license is bound to a different computer (${payload.machineId}). Request a license transfer.`);
  }
  return payload;
}

export async function getTrustedPublicKey(): Promise<string | null> {
  const db = getPrismaClient();
  const row = await db.systemConfig.findUnique({ where: { key: CONFIG_TRUSTED_PUBKEY } });
  return row?.value?.trim() || null;
}

export async function setTrustedPublicKey(publicKeyPem: string, creatorUserId?: string): Promise<void> {
  const trimmed = String(publicKeyPem || '').trim();
  if (!trimmed) throw new Error('Public key PEM is required.');
  // Validate it parses as an Ed25519 public key
  const keyObj = crypto.createPublicKey(trimmed);
  if (keyObj.asymmetricKeyType !== 'ed25519') {
    throw new Error('Only Ed25519 public keys are supported.');
  }
  const db = getPrismaClient();
  await db.systemConfig.upsert({
    where: { key: CONFIG_TRUSTED_PUBKEY },
    update: { value: trimmed, updatedAt: new Date() },
    create: { key: CONFIG_TRUSTED_PUBKEY, value: trimmed },
  });
  if (creatorUserId) {
    await createCreatorAuditLog(creatorUserId, 'LICENSE_PUBKEY_SET', 'SystemConfig', CONFIG_TRUSTED_PUBKEY, 'Updated trusted license verification public key');
  }
}

export async function getLicenseStatus(machineIdOverride?: string): Promise<LicenseStatus> {
  const machineId = (machineIdOverride || getMachineId()).toUpperCase();
  const trustedPublicKey = await getTrustedPublicKey();
  const db = getPrismaClient();
  const row = await db.systemConfig.findUnique({ where: { key: CONFIG_ACTIVE_LICENSE } });

  if (!row?.value) {
    return {
      status: 'UNLICENSED',
      machineId,
      hasTrustedPublicKey: Boolean(trustedPublicKey),
      trustedPublicKey,
      license: null,
      activatedAt: null,
      error: null,
    };
  }

  try {
    const stored = JSON.parse(row.value) as { licenseKey: string; activatedAt: string };
    if (!trustedPublicKey) {
      return {
        status: 'INVALID',
        machineId,
        hasTrustedPublicKey: false,
        trustedPublicKey: null,
        license: null,
        activatedAt: stored.activatedAt || null,
        error: 'Trusted license public key is not configured.',
      };
    }
    const payload = verifyLicenseKey(stored.licenseKey, trustedPublicKey, machineId);
    return {
      status: 'ACTIVE',
      machineId,
      hasTrustedPublicKey: true,
      trustedPublicKey,
      license: payload,
      activatedAt: stored.activatedAt || null,
      error: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'License verification failed.';
    return {
      status: message.includes('different computer') ? 'WRONG_MACHINE' : 'INVALID',
      machineId,
      hasTrustedPublicKey: Boolean(trustedPublicKey),
      trustedPublicKey,
      license: null,
      activatedAt: null,
      error: message,
    };
  }
}

export async function activateLicense(
  licenseKey: string,
  params: { userId?: string | null; isCreator?: boolean; schoolId?: string; machineIdOverride?: string; publicKeyOverride?: string } = {}
): Promise<LicenseStatus> {
  const machineId = (params.machineIdOverride || getMachineId()).toUpperCase();
  const pubKey = params.publicKeyOverride || (await getTrustedPublicKey());
  if (!pubKey) {
    throw new Error('Configure the trusted Ed25519 public key before activating a license.');
  }

  const payload = verifyLicenseKey(licenseKey, pubKey, machineId);
  const db = getPrismaClient();
  const activatedAt = new Date().toISOString();

  await db.systemConfig.upsert({
    where: { key: CONFIG_ACTIVE_LICENSE },
    update: { value: JSON.stringify({ licenseKey: licenseKey.trim(), activatedAt }), updatedAt: new Date() },
    create: { key: CONFIG_ACTIVE_LICENSE, value: JSON.stringify({ licenseKey: licenseKey.trim(), activatedAt }) },
  });

  // Apply license limits to matching school if present
  const school = await db.school.findFirst({ where: { code: payload.schoolCode, deletedAt: null } });
  if (school) {
    await db.school.update({
      where: { id: school.id },
      data: {
        maxStudents: payload.maxStudents,
        maxStaff: payload.maxStaff,
        licenseExpiresAt: null, // Lifetime!
      },
    });
  }

  const msg = `Activated Lifetime License ${payload.licenseId} for ${payload.schoolCode} on ${machineId}`;
  if (params.isCreator && params.userId) {
    await createCreatorAuditLog(params.userId, 'LICENSE_ACTIVATED', 'SystemConfig', payload.licenseId, msg);
  } else {
    await createAuditLog(params.userId || null, 'LICENSE_ACTIVATED', 'SystemConfig', payload.licenseId, msg, params.schoolId);
  }

  return getLicenseStatus(machineId);
}

/**
 * Deactivates the license on the current PC and produces an offline Transfer Receipt
 * that the vendor uses to re-issue the Lifetime License bound to a new Machine ID.
 */
export async function deactivateForTransfer(params: {
  userId?: string | null;
  isCreator?: boolean;
  schoolId?: string;
  machineIdOverride?: string;
} = {}): Promise<{ transferReceipt: string; payload: TransferReceiptPayload }> {
  const status = await getLicenseStatus(params.machineIdOverride);
  if (status.status !== 'ACTIVE' || !status.license) {
    throw new Error('No active license on this computer to transfer.');
  }

  const payload: TransferReceiptPayload = {
    version: 1,
    receiptId: `XFER-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    licenseId: status.license.licenseId,
    oldMachineId: status.machineId,
    schoolName: status.license.schoolName,
    schoolCode: status.license.schoolCode,
    plan: status.license.plan,
    deactivatedAt: new Date().toISOString(),
    nonce: crypto.randomBytes(12).toString('hex').toUpperCase(),
  };

  const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const checksum = crypto.createHash('sha256').update(payloadBytes).digest('hex').slice(0, 32).toUpperCase();
  const transferReceipt = `${TRANSFER_PREFIX}.${toBase64Url(payloadBytes)}.${checksum}`;

  const db = getPrismaClient();
  await db.systemConfig.deleteMany({ where: { key: CONFIG_ACTIVE_LICENSE } });

  const logRow = await db.systemConfig.findUnique({ where: { key: CONFIG_TRANSFER_LOG } });
  let history: TransferReceiptPayload[] = [];
  if (logRow?.value) {
    try { history = JSON.parse(logRow.value); } catch { history = []; }
  }
  history.unshift(payload);
  await db.systemConfig.upsert({
    where: { key: CONFIG_TRANSFER_LOG },
    update: { value: JSON.stringify(history.slice(0, 20)), updatedAt: new Date() },
    create: { key: CONFIG_TRANSFER_LOG, value: JSON.stringify(history.slice(0, 20)) },
  });

  const msg = `Deactivated license ${payload.licenseId} on ${payload.oldMachineId} (Transfer Receipt: ${payload.receiptId})`;
  if (params.isCreator && params.userId) {
    await createCreatorAuditLog(params.userId, 'LICENSE_DEACTIVATED_FOR_TRANSFER', 'SystemConfig', payload.receiptId, msg);
  } else {
    await createAuditLog(params.userId || null, 'LICENSE_DEACTIVATED_FOR_TRANSFER', 'SystemConfig', payload.receiptId, msg, params.schoolId);
  }

  return { transferReceipt, payload };
}

export function verifyTransferReceipt(receipt: string): TransferReceiptPayload {
  const parts = String(receipt || '').trim().replace(/\s+/g, '').split('.');
  if (parts.length !== 3 || parts[0] !== TRANSFER_PREFIX) {
    throw new Error('Invalid transfer receipt format.');
  }
  const payloadBytes = fromBase64Url(parts[1]);
  const expected = crypto.createHash('sha256').update(payloadBytes).digest('hex').slice(0, 32).toUpperCase();
  if (parts[2].toUpperCase() !== expected) {
    throw new Error('Transfer receipt checksum mismatch or damaged.');
  }
  const payload = JSON.parse(payloadBytes.toString('utf8')) as TransferReceiptPayload;
  if (payload.version !== 1 || !payload.licenseId || !payload.oldMachineId) {
    throw new Error('Incomplete transfer receipt.');
  }
  return payload;
}

/**
 * Vendor helper: verifies a deactivation receipt and issues a replacement Lifetime key for the new PC.
 */
export function reissueLicenseForNewMachine(
  privateKeyPem: string,
  transferReceipt: string,
  newMachineId: string
): { licenseKey: string; payload: LicensePayload; transfer: TransferReceiptPayload } {
  const transfer = verifyTransferReceipt(transferReceipt);
  const issued = issueLifetimeLicenseKey(privateKeyPem, {
    licenseId: transfer.licenseId,
    schoolName: transfer.schoolName,
    schoolCode: transfer.schoolCode,
    machineId: newMachineId,
    plan: (transfer.plan as LicensePayload['plan']) || 'LIFETIME',
  });
  return { ...issued, transfer };
}
