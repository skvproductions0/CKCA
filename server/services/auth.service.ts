import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { getPrismaClient } from '../database/client';
import { checkSchoolLimits } from './feature.service';
import { isMaintenanceModeActive, getMaintenanceMessage } from './system.service';
import {
  CrudAction,
  UserPermissionsMap,
  checkModuleCrudPermission,
  normalizePermissionsMap,
  parseUserPermissions,
} from '../../shared/permissions';

export type Role = 'CREATOR' | 'SUPER_ADMIN' | 'PRINCIPAL' | 'ACCOUNTANT' | 'TEACHER' | 'RECEPTIONIST';

export const SCHOOL_USER_ROLES: ReadonlySet<string> = new Set([
  'SUPER_ADMIN',
  'PRINCIPAL',
  'ACCOUNTANT',
  'TEACHER',
  'RECEPTIONIST',
]);

const SALT_ROUNDS = 12;
const SESSION_DURATION_MS = 8 * 60 * 60 * 1000; // 8 hours
const MAX_AUTH_FAILURES = 5;
const AUTH_LOCKOUT_MS = 60 * 1000; // 60 seconds cooldown after 5 consecutive failures

const failedAuthAttempts = new Map<string, { count: number; lockedUntil: number }>();

export function assertNotRateLimited(key: string): void {
  const entry = failedAuthAttempts.get(key);
  if (!entry) return;
  if (Date.now() < entry.lockedUntil) {
    const secs = Math.max(1, Math.ceil((entry.lockedUntil - Date.now()) / 1000));
    throw new Error(`Too many failed password attempts. Please wait ${secs}s and try again.`);
  }
  if (entry.lockedUntil > 0 && Date.now() >= entry.lockedUntil) {
    failedAuthAttempts.delete(key);
  }
}

export function recordFailedAuthAttempt(key: string): void {
  const current = failedAuthAttempts.get(key) || { count: 0, lockedUntil: 0 };
  const nextCount = current.count + 1;
  failedAuthAttempts.set(key, {
    count: nextCount,
    lockedUntil: nextCount >= MAX_AUTH_FAILURES ? Date.now() + AUTH_LOCKOUT_MS : 0,
  });
}

export function clearFailedAuthAttempts(key: string): void {
  failedAuthAttempts.delete(key);
}

// Reject former demo credentials for every new password, including resets.
const retiredPasswords = ['admin123', 'Creator@2026!'];
const retiredHashCache = new Map<string, boolean>();

async function isRetiredPasswordHash(passwordHash: string): Promise<boolean> {
  if (!passwordHash) return false;
  const cached = retiredHashCache.get(passwordHash);
  if (cached !== undefined) return cached;
  const matches = (
    await Promise.all(retiredPasswords.map((p) => verifyPassword(p, passwordHash)))
  ).some(Boolean);
  if (retiredHashCache.size > 200) retiredHashCache.clear();
  retiredHashCache.set(passwordHash, matches);
  return matches;
}

export function validatePasswordStrength(password: unknown, label: string = 'Password'): string {
  if (typeof password !== 'string' || password.length === 0 || password.trim().length === 0) {
    throw new Error(`${label} is required.`);
  }
  if (retiredPasswords.includes(password)) throw new Error('Choose a password different from the old demo credentials.');
  if (password.length < 6) {
    throw new Error(`${label} must be at least 6 characters.`);
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error(`${label} must not exceed 72 bytes.`);
  }
  return password;
}

export async function hashPassword(password: string): Promise<string> {
  const validated = validatePasswordStrength(password);
  return bcrypt.hash(validated, SALT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (typeof password !== 'string' || !password || typeof hash !== 'string' || !hash) {
    return false;
  }
  return bcrypt.compare(password, hash);
}

export async function needsSetup(db: Pick<ReturnType<typeof getPrismaClient>, 'user' | 'creatorAccount' | 'school'> = getPrismaClient()) {
  return (await db.user.count()) === 0 && (await db.creatorAccount.count()) === 0 &&
    (await db.school.count()) === 1;
}

function validateInitialPassword(value: string) {
  validatePasswordStrength(value);
  if (value.trim().length < 10) throw new Error('Use at least 10 characters for the new password.');
}

export async function setupAccounts(admin: string, creator: string) {
  const db = getPrismaClient();
  if (!await needsSetup(db)) throw new Error('This installation is already configured.');
  validateInitialPassword(admin);
  validateInitialPassword(creator);
  if (admin === creator) throw new Error('Choose different passwords for Admin and Creator.');
  const [adminHash, creatorHash] = await Promise.all([hashPassword(admin), hashPassword(creator)]);
  await db.$transaction(async tx => {
    if (!await needsSetup(tx)) throw new Error('This installation is already configured.');
    const school = await tx.school.findFirstOrThrow({ where: { deletedAt: null } });
    await tx.user.create({ data: {
      schoolId: school.id, username: 'admin', email: 'admin@school.edu', fullName: 'Super Admin',
      role: 'SUPER_ADMIN', passwordHash: adminHash, isActive: true,
    } });
    await tx.creatorAccount.create({ data: {
      username: 'creator', email: 'creator@ckcareeracademy.com', fullName: 'System Creator & Owner',
      passwordHash: creatorHash, isActive: true,
    } });
  });
  return true;
}

// Called only after verifying the current credentials. A valid session is
// never issued until the required password change has completed.
async function rotateInitialPassword(
  account: { id: string; passwordHash: string; forcePasswordChange?: boolean },
  current: string, replacement: string | undefined, creator: boolean
) {
  if (!account.forcePasswordChange && !retiredPasswords.includes(current)) return;
  if (!replacement) throw new Error('PASSWORD_CHANGE_REQUIRED');
  validateInitialPassword(replacement);
  if (await verifyPassword(replacement, account.passwordHash)) throw new Error('Choose a different password.');
  const passwordHash = await hashPassword(replacement);
  const where = { id: account.id, passwordHash: account.passwordHash };
  await getPrismaClient().$transaction(async tx => {
    if (creator) {
      await tx.creatorAccount.update({ where, data: { passwordHash } });
      await tx.creatorSession.deleteMany({ where: { creatorId: account.id } });
    } else {
      await tx.user.update({ where, data: { passwordHash, forcePasswordChange: false } });
      await tx.session.deleteMany({ where: { userId: account.id } });
    }
  });
}

export async function login(
  username: string,
  password: string,
  schoolCode?: string,
  clientMetadata?: { device?: string; ipAddress?: string },
  replacement?: string
) {
  const db = getPrismaClient();
  const normalizedUsername = typeof username === 'string' ? username.trim() : '';
  if (!normalizedUsername || typeof password !== 'string' || !password) {
    throw new Error('Username and password are required.');
  }

  // Creator authenticates against the isolated CreatorAccount table (without a school code)
  if (!schoolCode || !schoolCode.trim()) {
    const rateKey = `creator:${normalizedUsername.toLowerCase()}`;
    assertNotRateLimited(rateKey);

    const creatorAccount = await db.creatorAccount.findFirst({
      where: {
        OR: [{ username: normalizedUsername }, { email: normalizedUsername }],
        isActive: true,
        deletedAt: null,
      },
    });

    const valid = creatorAccount
      ? await verifyPassword(password, creatorAccount.passwordHash)
      : false;
    if (!creatorAccount || !valid) {
      recordFailedAuthAttempt(rateKey);
      throw new Error('Invalid username or password.');
    }
    clearFailedAuthAttempts(rateKey);
    await rotateInitialPassword(creatorAccount, password, replacement, true);

    const token = uuidv4();
    const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

    await db.creatorSession.create({
      data: {
        creatorId: creatorAccount.id,
        token,
        expiresAt,
        device: clientMetadata?.device || 'Desktop Client (Windows)',
        ipAddress: clientMetadata?.ipAddress || '127.0.0.1',
        lastActiveAt: new Date(),
      },
    });

    await db.creatorAccount.update({
      where: { id: creatorAccount.id },
      data: { lastLoginAt: new Date() },
    });

    await createCreatorAuditLog(
      creatorAccount.id,
      'LOGIN',
      'CreatorAccount',
      creatorAccount.id,
      `Creator ${creatorAccount.username} logged in (Creator Portal)`
    );

    const { passwordHash: _, ...safeCreator } = creatorAccount;
    const permissions = parseUserPermissions('CREATOR', null);
    return {
      user: {
        ...safeCreator,
        role: 'CREATOR' as Role,
        schoolId: null,
        isLocked: false,
        lockReason: null,
        forcePasswordChange: false,
        permissions,
      },
      token,
      expiresAt,
      school: null,
    };
  }

  // Non-Creator login: Check global system maintenance mode
  const inMaintenance = await isMaintenanceModeActive();
  if (inMaintenance) {
    const msg = await getMaintenanceMessage();
    throw new Error(msg || 'System is currently undergoing scheduled maintenance. Please try again shortly.');
  }

  const normalizedSchoolCode = schoolCode.trim().toUpperCase();
  const rateKey = `school:${normalizedSchoolCode}:${normalizedUsername.toLowerCase()}`;
  assertNotRateLimited(rateKey);

  const school = await db.school.findFirst({
    where: {
      code: normalizedSchoolCode,
      deletedAt: null,
    },
  });

  if (!school) {
    recordFailedAuthAttempt(rateKey);
    throw new Error(`School with code "${schoolCode}" not found.`);
  }

  if (school.status === 'SUSPENDED') {
    throw new Error('This school account has been suspended. Please contact your system administrator.');
  }

  if (school.status === 'ARCHIVED') {
    throw new Error('This school account has been archived.');
  }

  if (school.maintenanceMode) {
    throw new Error(school.maintenanceMessage || 'School is currently under maintenance. Please try again later.');
  }

  let licenseWarning: string | null = null;
  if (school.licenseExpiresAt) {
    const msRemaining = new Date(school.licenseExpiresAt).getTime() - Date.now();
    const daysRemaining = Math.ceil(msRemaining / (1000 * 60 * 60 * 24));
    if (daysRemaining < 0) {
      throw new Error(
        `School licence has expired on ${new Date(school.licenseExpiresAt).toLocaleDateString(
          'en-IN'
        )}. Please contact system administrator.`
      );
    }
    if (daysRemaining <= 30) {
      licenseWarning = `School licence will expire in ${daysRemaining} day(s) on ${new Date(
        school.licenseExpiresAt
      ).toLocaleDateString('en-IN')}. Please renew your licence promptly.`;
    }
  }

  const activeSchool = { ...school, licenseWarning };

  // Look up school staff / Super Admin within this school
  const user = await db.user.findFirst({
    where: {
      schoolId: school.id,
      OR: [{ username: normalizedUsername }, { email: normalizedUsername }],
      deletedAt: null,
    },
    include: { school: true },
  });

  if (!user) {
    recordFailedAuthAttempt(rateKey);
    throw new Error('Invalid username or password for this school.');
  }

  if (!user.isActive || user.isLocked) {
    throw new Error(
      user.lockReason
        ? `Account is locked: ${user.lockReason}`
        : 'Your account has been locked or deactivated. Please contact your system administrator.'
    );
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    recordFailedAuthAttempt(rateKey);
    throw new Error('Invalid username or password.');
  }
  clearFailedAuthAttempts(rateKey);
  await rotateInitialPassword(user, password, replacement, false);
  user.forcePasswordChange = false;

  const token = uuidv4();
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

  await db.session.create({
    data: {
      userId: user.id,
      token,
      expiresAt,
      device: clientMetadata?.device || 'Desktop Client (Windows)',
      ipAddress: clientMetadata?.ipAddress || '127.0.0.1',
      lastActiveAt: new Date(),
    },
  });

  await db.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  await createAuditLog(
    user.id,
    'LOGIN',
    'User',
    user.id,
    `User ${user.username} logged in to ${activeSchool.name}`,
    user.schoolId
  );

  const { passwordHash: _, permissionsJson, ...safeUser } = user;
  const permissions = parseUserPermissions(user.role, permissionsJson);
  return { user: { ...safeUser, permissions }, token, expiresAt, school: activeSchool };
}

export async function logout(token: string) {
  const db = getPrismaClient();
  const session = await db.session.findUnique({ where: { token } });
  if (session) {
    await createAuditLog(session.userId, 'LOGOUT', 'User', session.userId, 'User logged out');
    await db.session.delete({ where: { token } });
    return;
  }

  const creatorSession = await db.creatorSession.findUnique({ where: { token } });
  if (creatorSession) {
    await createCreatorAuditLog(
      creatorSession.creatorId,
      'LOGOUT',
      'CreatorAccount',
      creatorSession.creatorId,
      'Creator logged out'
    );
    await db.creatorSession.delete({ where: { token } });
  }
}

export async function validateSession(token: string) {
  const db = getPrismaClient();

  const creatorSession = await db.creatorSession.findUnique({
    where: { token },
    include: { creator: true },
  });
  if (creatorSession) {
    if (creatorSession.expiresAt < new Date()) {
      await db.creatorSession.delete({ where: { token } });
      return null;
    }
    if (!creatorSession.creator.isActive || creatorSession.creator.deletedAt ||
        await isRetiredPasswordHash(creatorSession.creator.passwordHash)) {
      return null;
    }

    db.creatorSession.update({
      where: { token },
      data: { lastActiveAt: new Date() },
    }).catch(() => {});

    const { passwordHash: _, ...safeCreator } = creatorSession.creator;
    return {
      ...safeCreator,
      role: 'CREATOR' as Role,
      schoolId: null,
      school: null,
      isLocked: false,
      lockReason: null,
      forcePasswordChange: false,
      permissions: parseUserPermissions('CREATOR', null),
    };
  }

  const session = await db.session.findUnique({
    where: { token },
    include: {
      user: {
        include: { school: true },
      },
    },
  });

  if (!session || session.expiresAt < new Date()) {
    if (session) await db.session.delete({ where: { token } });
    return null;
  }

  if (!session.user.isActive || session.user.isLocked || session.user.deletedAt || session.user.forcePasswordChange ||
      await isRetiredPasswordHash(session.user.passwordHash)) {
    return null;
  }

  // If system maintenance mode is active, school user sessions are invalidated
  const inMaintenance = await isMaintenanceModeActive();
  if (inMaintenance) {
    return null;
  }
  // If user's school is suspended or archived, invalidate session
  if (session.user.school && session.user.school.status !== 'ACTIVE') {
    return null;
  }
  // If user's school licence has expired, block session
  if (session.user.school?.licenseExpiresAt && new Date(session.user.school.licenseExpiresAt) < new Date()) {
    return null;
  }

  // Update last active time (non-blocking)
  db.session.update({
    where: { token },
    data: { lastActiveAt: new Date() },
  }).catch(() => {});

  const { passwordHash: _, permissionsJson, ...safeUser } = session.user;
  const permissions = parseUserPermissions(session.user.role, permissionsJson);
  return { ...safeUser, permissions };
}

/**
 * Verifies an active IPC session token directly against the database so
 * force-logouts, account locks, school suspensions, and role/permission edits
 * take effect immediately on the backend.
 */
export async function verifyActiveSessionToken(token: string): Promise<{
  userId: string;
  role: Role;
  schoolId: string | null;
  permissions: UserPermissionsMap;
} | null> {
  if (!token) return null;
  const db = getPrismaClient();

  const creatorSession = await db.creatorSession.findUnique({
    where: { token },
    include: { creator: { select: { id: true, isActive: true, deletedAt: true } } },
  });
  if (creatorSession) {
    if (
      creatorSession.expiresAt < new Date() ||
      !creatorSession.creator.isActive ||
      creatorSession.creator.deletedAt
    ) {
      await db.creatorSession.deleteMany({ where: { token } }).catch(() => {});
      return null;
    }
    return {
      userId: creatorSession.creator.id,
      role: 'CREATOR',
      schoolId: null,
      permissions: parseUserPermissions('CREATOR', null),
    };
  }

  const session = await db.session.findUnique({
    where: { token },
    include: {
      user: {
        select: {
          id: true,
          role: true,
          schoolId: true,
          permissionsJson: true,
          forcePasswordChange: true,
          isActive: true,
          isLocked: true,
          deletedAt: true,
          school: {
            select: { status: true, maintenanceMode: true, licenseExpiresAt: true },
          },
        },
      },
    },
  });

  if (!session || session.expiresAt < new Date()) {
    if (session) await db.session.deleteMany({ where: { token } }).catch(() => {});
    return null;
  }

  const u = session.user;
  if (!u.isActive || u.isLocked || u.deletedAt || u.forcePasswordChange) {
    return null;
  }
  if (await isMaintenanceModeActive()) {
    return null;
  }
  if (u.school) {
    if (u.school.status !== 'ACTIVE') return null;
    if (u.school.licenseExpiresAt && new Date(u.school.licenseExpiresAt) < new Date()) {
      return null;
    }
  }

  return {
    userId: u.id,
    role: u.role as Role,
    schoolId: u.schoolId || null,
    permissions: parseUserPermissions(u.role, u.permissionsJson),
  };
}

export async function updateUserPassword(userId: string, newPassword: string) {
  const db = getPrismaClient();
  const passwordHash = await hashPassword(newPassword);

  const creator = await db.creatorAccount.findUnique({ where: { id: userId } });
  if (creator) {
    await db.creatorAccount.update({
      where: { id: userId },
      data: { passwordHash },
    });
    await db.creatorSession.deleteMany({ where: { creatorId: userId } });
    await createCreatorAuditLog(userId, 'PASSWORD_CHANGED', 'CreatorAccount', userId, 'Creator updated their password');
    return { success: true };
  }

  await db.user.update({
    where: { id: userId },
    data: {
      passwordHash,
      forcePasswordChange: false,
    },
  });
  await db.session.deleteMany({ where: { userId } });
  await createAuditLog(userId, 'PASSWORD_CHANGED', 'User', userId, 'User updated their password');
  return { success: true };
}

export async function createUser(data: {
  username: string;
  email: string;
  password: string;
  fullName: string;
  role: Role;
  schoolId?: string | null;
  permissions?: UserPermissionsMap | null;
  actorRole?: string;
}) {
  if (data.role === 'CREATOR') {
    throw new Error('Creator account cannot be created from the UI.');
  }
  if (!SCHOOL_USER_ROLES.has(data.role)) {
    throw new Error(`Invalid user role "${data.role}".`);
  }
  if (
    data.role === 'SUPER_ADMIN' &&
    data.actorRole &&
    data.actorRole !== 'CREATOR' &&
    data.actorRole !== 'SUPER_ADMIN'
  ) {
    throw new Error('Access denied. Only Creator or Super Admin can create Super Admin accounts.');
  }

  const username = data.username?.trim();
  const email = data.email?.trim();
  const fullName = data.fullName?.trim();
  if (!username || !email || !fullName) {
    throw new Error('Username, Full Name, and Email are required.');
  }
  const password = validatePasswordStrength(data.password);

  if (data.schoolId) {
    await checkSchoolLimits(data.schoolId, 'STAFF');
  }
  const db = getPrismaClient();
  const [existingUser, existingCreator] = await Promise.all([
    db.user.findFirst({
      where: { OR: [{ username }, { email }] },
      select: { id: true, username: true, email: true },
    }),
    db.creatorAccount.findFirst({
      where: { OR: [{ username }, { email }] },
      select: { id: true },
    }),
  ]);
  if (existingCreator) {
    throw new Error('Username or email is reserved.');
  }
  if (existingUser) {
    if (existingUser.username.toLowerCase() === username.toLowerCase()) {
      throw new Error(`Username "${username}" is already taken.`);
    }
    throw new Error(`Email "${email}" is already registered.`);
  }
  const passwordHash = await hashPassword(password);
  const normalizedPermissions = data.permissions
    ? normalizePermissionsMap(data.permissions, data.role)
    : null;
  const user = await db.user.create({
    data: {
      username,
      email,
      passwordHash,
      fullName,
      role: data.role,
      schoolId: data.schoolId || null,
      permissionsJson: normalizedPermissions ? JSON.stringify(normalizedPermissions) : null,
    },
  });
  const { passwordHash: _, permissionsJson, ...safeUser } = user;
  import('./localDataSync.service')
    .then((m) => m.scheduleLocalDataSync())
    .catch(() => {});
  return {
    ...safeUser,
    permissions: parseUserPermissions(user.role, permissionsJson),
  };
}

export async function createCreatorAuditLog(
  creatorId: string | null | undefined,
  action: string,
  entity?: string,
  entityId?: string,
  details?: string,
  schoolId?: string | null,
  ipAddress?: string | null
) {
  try {
    const db = getPrismaClient();
    let validCreatorId: string | null = null;
    if (creatorId) {
      const creator = await db.creatorAccount.findUnique({ where: { id: creatorId } });
      if (creator) {
        validCreatorId = creator.id;
      }
    }
    await db.creatorAuditLog.create({
      data: {
        creatorId: validCreatorId,
        schoolId: schoolId || null,
        action,
        entity,
        entityId,
        details,
        ipAddress: ipAddress || null,
      },
    });
    import('./localDataSync.service')
      .then((m) => m.scheduleLocalDataSync())
      .catch(() => {});
  } catch {
    // Non-blocking audit log failure
  }
}

export async function createAuditLog(
  userId: string | null | undefined,
  action: string,
  entity?: string,
  entityId?: string,
  details?: string,
  schoolId?: string | null
) {
  try {
    const db = getPrismaClient();
    let validUserId: string | null = null;
    let resolvedSchoolId: string | null = schoolId || null;
    if (userId) {
      const user = await db.user.findUnique({ where: { id: userId } });
      if (user) {
        validUserId = user.id;
        if (!resolvedSchoolId && user.schoolId) {
          resolvedSchoolId = user.schoolId;
        }
      } else {
        // If actor is a Creator (e.g. managing a school in impersonation mode), log to CreatorAuditLog
        const creator = await db.creatorAccount.findUnique({ where: { id: userId } });
        if (creator) {
          await createCreatorAuditLog(creator.id, action, entity, entityId, details, schoolId);
          return;
        }
      }
    }
    await db.auditLog.create({
      data: {
        userId: validUserId,
        action,
        entity,
        entityId,
        details,
        schoolId: resolvedSchoolId,
      },
    });
    import('./localDataSync.service')
      .then((m) => m.scheduleLocalDataSync())
      .catch(() => {});
  } catch {
    // Non-blocking audit log failure
  }
}

export const ROLE_PERMISSIONS: Record<Role, string[]> = {
  CREATOR: ['*'],
  SUPER_ADMIN: ['*'],
  PRINCIPAL: [
    'dashboard', 'students', 'admissions', 'classes', 'teachers', 'subjects',
    'attendance', 'exams', 'results', 'reports', 'notifications', 'settings.limited',
  ],
  ACCOUNTANT: [
    'students.view', 'fees', 'payments', 'reports.fees', 'receipts',
  ],
  TEACHER: [
    'students.view', 'attendance', 'results', 'classes.view',
  ],
  RECEPTIONIST: [
    'students', 'admissions', 'fees.view', 'students.search',
  ],
};

export function hasPermission(
  role: string,
  permission: string,
  action?: CrudAction | 'write',
  permissions?: UserPermissionsMap | null
): boolean {
  return checkModuleCrudPermission(role, permissions, permission, action);
}
