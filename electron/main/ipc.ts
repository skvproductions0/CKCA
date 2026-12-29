import { ipcMain, IpcMainInvokeEvent } from 'electron';
import {
  login,
  needsSetup,
  hasSchools,
  setupAccounts,
  logout,
  validateSession,
  verifyActiveSessionToken,
  createUser,
  hasPermission,
} from '../../server/services/auth.service';
import { getDashboardStats } from '../../server/services/dashboard.service';
import * as studentService from '../../server/services/student.service';
import * as feeService from '../../server/services/fee.service';
import * as attendanceService from '../../server/services/attendance.service';
import * as academicService from '../../server/services/academic.service';
import * as settingsService from '../../server/services/settings.service';
import * as fileService from '../../server/services/file.service';
import * as localDataSyncService from '../../server/services/localDataSync.service';
import * as creatorService from '../../server/services/creator.service';
import * as featureService from '../../server/services/feature.service';
import * as sessionService from '../../server/services/session.service';
import * as systemService from '../../server/services/system.service';
import * as operationsService from '../../server/services/operations.service';
import * as documentService from '../../server/services/document.service';
import * as securityService from '../../server/services/security.service';
import * as licenseService from '../../server/services/license.service';
import * as lanService from '../../server/services/lan.service';
import * as importService from '../../server/services/import.service';
import {
  verifyPassword,
  assertNotRateLimited,
  recordFailedAuthAttempt,
  clearFailedAuthAttempts,
} from '../../server/services/auth.service';
import { getPrismaClient } from '../../server/database/client';
import { CrudAction, UserPermissionsMap } from '../../shared/permissions';
import type { DocumentCategoryTone } from '../../shared/documents';

type IpcHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>;

interface SessionData {
  token: string;
  userId: string;
  role: string;
  permissions?: UserPermissionsMap;
  schoolId?: string | null;
  impersonatedSchoolId?: string | null;
  locked?: boolean;
}

const sessions = new Map<number, SessionData>();

function getSession(event: IpcMainInvokeEvent): SessionData | undefined {
  return sessions.get(event.sender.id);
}

function getEffectiveSchoolId(event: IpcMainInvokeEvent): string | undefined {
  const session = getSession(event);
  if (!session) return undefined;
  if (session.role === 'CREATOR') {
    return session.impersonatedSchoolId || undefined;
  }
  return session.schoolId || undefined;
}

function requireAuth(
  event: IpcMainInvokeEvent,
  permission?: string,
  action: CrudAction | 'write' = 'read'
) {
  const session = getSession(event);
  if (!session) throw new Error('Not authenticated. Please login.');
  if (permission && !hasPermission(session.role, permission, action, session.permissions)) {
    throw new Error('You do not have permission to perform this action.');
  }
  return session;
}

function requireCreator(event: IpcMainInvokeEvent) {
  const session = requireAuth(event);
  if (session.role !== 'CREATOR') {
    throw new Error('Access denied. Creator role required.');
  }
  return session;
}

async function resolveVerifiedSession(
  event: IpcMainInvokeEvent,
  permission?: string,
  action: CrudAction | 'write' = 'read',
  requireSchoolContext = true
): Promise<SessionData> {
  const cached = getSession(event);
  if (!cached) throw new Error('Not authenticated. Please login.');

  const live = await verifyActiveSessionToken(cached.token);
  if (!live) {
    sessions.delete(event.sender.id);
    throw new Error('Session expired or terminated. Please login again.');
  }

  cached.userId = live.userId;
  cached.role = live.role;
  cached.schoolId = live.schoolId;
  cached.permissions = live.permissions;

  if (requireSchoolContext && cached.role !== 'CREATOR' && !cached.schoolId) {
    throw new Error('Access denied. School context is required.');
  }

  if (permission && !hasPermission(cached.role, permission, action, cached.permissions)) {
    throw new Error('You do not have permission to perform this action.');
  }

  return cached;
}

// The database swap must not race another request or a pending write.
let activeRequests = 0;
let restoring = false;
let shuttingDown = false;
let drained: (() => void) | undefined;

export async function runScheduledBackup() {
  if (restoring || shuttingDown || activeRequests) return;
  activeRequests++;
  try {
    await systemService.checkAndRunScheduledDailyBackup();
  } finally {
    activeRequests--;
    if (!activeRequests) drained?.();
  }
}

export async function finishPendingRequests() {
  shuttingDown = true;
  if (activeRequests) await new Promise<void>(resolve => { drained = resolve; });
}

function handle(
  channel: string,
  handler: IpcHandler,
  permission?: string,
  action: CrudAction | 'write' = 'read'
) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (shuttingDown) return { success: false, error: 'CKCA is closing.' };
    const restore =
      channel === 'backup:restore' ||
      channel === 'creator:backup:restore' ||
      channel === 'security:restoreEncryptedBackup';
    if (restoring || (restore && activeRequests > 0)) {
      return { success: false, error: 'Database busy. Wait for the current operation to finish and try again.' };
    }
    if (restore) restoring = true;
    activeRequests++;
    try {
      const publicChannels = [
        'auth:login',
        'auth:validate',
        'auth:logout',
        'auth:needsSetup',
        'auth:hasSchools',
        'auth:setup',
        'security:resetWithRecoveryCode',
      ];
      if (!publicChannels.includes(channel)) {
        const lockAllowed = ['security:unlock', 'security:status', 'security:lock'];
        const cached = getSession(event);
        if (cached?.locked && !lockAllowed.includes(channel)) {
          throw new Error('SESSION_LOCKED');
        }
        const isCreatorChannel = channel.startsWith('creator:');
        const session =
          channel === 'fees:reports' && args[0] === 'pending'
            ? await (async () => {
                const s = await resolveVerifiedSession(event, undefined, 'read', true);
                const canFees = hasPermission(s.role, 'fees', 'read', s.permissions);
                const canReports = hasPermission(s.role, 'reports', 'read', s.permissions);
                if (!canFees && !canReports) {
                  throw new Error('You do not have permission to perform this action.');
                }
                return s;
              })()
            : await resolveVerifiedSession(event, permission, action, !isCreatorChannel);

        if (isCreatorChannel && session.role !== 'CREATOR') {
          throw new Error('Access denied. Creator role required.');
        }

        if (channel.startsWith('backup:') && session.role !== 'CREATOR' &&
            ['backup:setLocalDataLocation', 'backup:selectLocalDataLocation', 'backup:syncLocalData'].includes(channel)) {
          if (session.schoolId && (await fileService.getStorageInfo(session.schoolId)).schoolOnly) {
            throw new Error('Only the Creator can manage shared storage.');
          }
        }

        const mappedFeature = featureService.CHANNEL_FEATURE_MAP[channel];
        if (mappedFeature && session.role !== 'CREATOR') {
          const effectiveSchoolId = getEffectiveSchoolId(event);
          if (effectiveSchoolId) {
            if (channel === 'fees:reports' && args[0] === 'pending') {
              await featureService.assertAnyFeatureEnabled(effectiveSchoolId, ['fees', 'reports'], 'reports');
            } else {
              await featureService.assertFeatureEnabled(effectiveSchoolId, mappedFeature);
            }
          }
        }
      }
      const result = await handler(event, ...args);
      if (restore) sessions.clear();
      return { success: true, data: result };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'An unexpected error occurred.';
      return { success: false, error: message };
    } finally {
      activeRequests--;
      if (!activeRequests) drained?.();
      if (restore) restoring = false;
    }
  });
}

export function registerIpcHandlers(): void {
  // Auth
  handle('auth:needsSetup', async () => needsSetup());
  handle('auth:hasSchools', async () => hasSchools());
  handle('auth:setup', async (_event, admin: unknown, creator: unknown) => setupAccounts(admin as string, creator as string));
  handle('auth:login', async (event, username: unknown, password: unknown, schoolCode?: unknown, replacement?: unknown) => {
    const result = await login(username as string, password as string, schoolCode as string | undefined, undefined, replacement as string | undefined);
    sessions.set(event.sender.id, {
      token: result.token,
      userId: result.user.id,
      role: result.user.role,
      permissions: result.user.permissions,
      schoolId: result.user.schoolId || (result as any).school?.id || null,
      impersonatedSchoolId: null,
    });
    return result;
  });

  handle('auth:logout', async (event) => {
    const session = getSession(event);
    if (session) {
      await logout(session.token);
      sessions.delete(event.sender.id);
    }
    return true;
  });

  handle('auth:validate', async (event, token: unknown) => {
    const user = await validateSession(token as string);
    if (user) {
      const existing = sessions.get(event.sender.id);
      sessions.set(event.sender.id, {
        token: token as string,
        userId: user.id,
        role: user.role,
        permissions: user.permissions,
        schoolId: user.schoolId || null,
        impersonatedSchoolId: existing?.impersonatedSchoolId || null,
      });
    } else {
      sessions.delete(event.sender.id);
    }
    return user;
  });

  handle('auth:createUser', async (event, data: unknown) => {
    const session = requireAuth(event, 'settings', 'create');
    const effectiveSchoolId = getEffectiveSchoolId(event);
    const schoolId = session.role === 'CREATOR' ? ((data as any)?.schoolId || effectiveSchoolId) : effectiveSchoolId;
    const payload = { ...(data as object), schoolId, actorRole: session.role };
    return createUser(payload as Parameters<typeof createUser>[0]);
  });

  // Creator
  handle('creator:enterSchool', async (event, schoolId: unknown) => {
    const session = requireCreator(event);
    const targetId = (schoolId as string) || 'default';
    const result = await creatorService.enterSchool(session.userId, targetId);
    session.impersonatedSchoolId = result.schoolId;
    return result;
  });

  handle('creator:exitSchool', async (event) => {
    const session = requireCreator(event);
    const result = await creatorService.exitSchool(session.userId, session.impersonatedSchoolId);
    session.impersonatedSchoolId = null;
    return result;
  });

  handle('creator:getSessionState', async (event) => {
    const session = getSession(event);
    if (!session) return { role: null, impersonatedSchoolId: null };
    return {
      role: session.role,
      impersonatedSchoolId: session.impersonatedSchoolId || null,
    };
  });

  handle('creator:stats', async (event) => {
    requireCreator(event);
    return creatorService.getCreatorDashboardStats();
  });

  handle('creator:schools:list', async (event, filters?: unknown) => {
    requireCreator(event);
    return creatorService.getSchools(filters as Parameters<typeof creatorService.getSchools>[0]);
  });

  handle('creator:schools:get', async (event, id: unknown) => {
    requireCreator(event);
    return creatorService.getSchoolById(id as string);
  });

  handle('creator:schools:create', async (event, data: unknown) => {
    const session = requireCreator(event);
    return creatorService.createSchool(data as Record<string, any>, session.userId);
  });

  handle('creator:schools:update', async (event, id: unknown, data: unknown) => {
    const session = requireCreator(event);
    return creatorService.updateSchool(id as string, data as Record<string, any>, session.userId);
  });

  handle('creator:schools:suspend', async (event, id: unknown, reason?: unknown) => {
    const session = requireCreator(event);
    return creatorService.suspendSchool(id as string, reason as string | undefined, session.userId);
  });

  handle('creator:schools:reactivate', async (event, id: unknown) => {
    const session = requireCreator(event);
    return creatorService.reactivateSchool(id as string, session.userId);
  });

  handle('creator:schools:archive', async (event, id: unknown, password: unknown) => {
    const session = requireCreator(event);
    return creatorService.archiveSchool(id as string, password as string, session.userId);
  });

  handle('creator:schools:uploadAsset', async (event, schoolId: unknown, assetType: unknown, fileBase64: unknown, filename: unknown) => {
    const session = requireCreator(event);
    return creatorService.uploadSchoolAsset(
      schoolId as string,
      assetType as 'logo' | 'favicon' | 'signature' | 'stamp',
      fileBase64 as string,
      filename as string,
      session.userId
    );
  });

  // Super Admins Management
  handle('creator:superAdmins:list', async (event, filters?: unknown) => {
    requireCreator(event);
    return creatorService.getSuperAdmins(filters as Parameters<typeof creatorService.getSuperAdmins>[0]);
  });

  handle('creator:superAdmins:create', async (event, data: unknown) => {
    const session = requireCreator(event);
    return creatorService.createSuperAdmin(data as Parameters<typeof creatorService.createSuperAdmin>[0], session.userId);
  });

  handle('creator:superAdmins:resetPassword', async (event, userId: unknown, newPassword: unknown, forceChange: unknown) => {
    const session = requireCreator(event);
    return creatorService.resetSuperAdminPassword(userId as string, newPassword as string, Boolean(forceChange), session.userId);
  });

  handle('creator:superAdmins:toggleLock', async (event, userId: unknown, lock: unknown, reason?: unknown) => {
    const session = requireCreator(event);
    return creatorService.toggleLockSuperAdmin(userId as string, Boolean(lock), reason as string | undefined, session.userId);
  });

  handle('creator:superAdmins:forceLogout', async (event, userId: unknown) => {
    const session = requireCreator(event);
    return creatorService.forceLogoutSuperAdmin(userId as string, session.userId);
  });

  handle('creator:superAdmins:reassignSchool', async (event, userId: unknown, newSchoolId: unknown) => {
    const session = requireCreator(event);
    return creatorService.reassignSuperAdminSchool(userId as string, newSchoolId as string, session.userId);
  });

  handle('creator:superAdmins:activity', async (event, userId: unknown, limit?: unknown) => {
    requireCreator(event);
    return creatorService.getSuperAdminActivity(userId as string, limit as number | undefined);
  });

  // Feature Toggles & Plans Management
  handle('creator:features:get', async (event, schoolId: unknown) => {
    requireCreator(event);
    return featureService.getEffectiveSchoolFeatures(schoolId as string);
  });

  handle('creator:features:toggle', async (event, schoolId: unknown, featureId: unknown, isEnabled: unknown) => {
    const session = requireCreator(event);
    return featureService.updateSchoolFeature(
      schoolId as string,
      featureId as string,
      Boolean(isEnabled),
      session.userId
    );
  });

  handle('creator:features:applyPlan', async (event, schoolId: unknown, planId: unknown, updateLimits: unknown) => {
    const session = requireCreator(event);
    return featureService.applyPlanPreset(
      schoolId as string,
      planId as any,
      Boolean(updateLimits),
      session.userId
    );
  });

  handle('creator:features:updateLimits', async (event, schoolId: unknown, limits: unknown) => {
    const session = requireCreator(event);
    return featureService.updateSchoolLimits(schoolId as string, limits as any, session.userId);
  });

  handle('creator:features:registry', async (event) => {
    requireCreator(event);
    return featureService.getFeatureRegistry();
  });

  handle('creator:features:presets', async (event) => {
    requireCreator(event);
    return featureService.getPlanPresets();
  });

  // Creator Academic Sessions Management
  handle('creator:sessions:list', async (event, schoolId: unknown) => {
    requireCreator(event);
    return sessionService.getSessionsWithStats(schoolId as string);
  });

  handle('creator:sessions:create', async (event, schoolId: unknown, data: unknown) => {
    const session = requireCreator(event);
    return sessionService.createAcademicSession(
      { ...(data as any), schoolId: schoolId as string },
      session.userId,
      schoolId as string
    );
  });

  handle('creator:sessions:setActive', async (event, id: unknown, schoolId: unknown) => {
    const session = requireCreator(event);
    return sessionService.setActiveAcademicSession(id as string, session.userId, schoolId as string);
  });

  handle('creator:sessions:rollover:preview', async (event, sourceId: unknown, targetId: unknown, schoolId: unknown) => {
    requireCreator(event);
    return sessionService.previewSessionRollover(sourceId as string, targetId as string, schoolId as string);
  });

  handle('creator:sessions:rollover:execute', async (event, options: unknown, schoolId: unknown) => {
    const session = requireCreator(event);
    return sessionService.executeSessionRollover(options as any, session.userId, schoolId as string);
  });

  // System Control Centre: Settings & Maintenance
  handle('creator:system:settings:get', async (event) => {
    requireCreator(event);
    return systemService.getSystemSettings();
  });

  handle('creator:system:settings:update', async (event, data: unknown) => {
    const session = requireCreator(event);
    return systemService.updateSystemSettings(data as Partial<systemService.SystemSettings>, session.userId);
  });

  // System Control Centre: Live Active Users
  handle('creator:activeUsers:list', async (event, filters?: unknown) => {
    requireCreator(event);
    return systemService.getActiveSessions(filters as { schoolId?: string; search?: string });
  });

  handle('creator:activeUsers:forceLogoutSession', async (event, sessionId: unknown) => {
    const session = requireCreator(event);
    return systemService.forceLogoutSession(sessionId as string, session.userId);
  });

  handle('creator:activeUsers:forceLogoutUser', async (event, userId: unknown) => {
    const session = requireCreator(event);
    return systemService.forceLogoutUser(userId as string, session.userId);
  });

  handle('creator:activeUsers:forceLogoutSchool', async (event, schoolId: unknown) => {
    const session = requireCreator(event);
    return systemService.forceLogoutSchool(schoolId as string, session.userId);
  });

  // System Control Centre: Global Audit Logs
  handle('creator:audit:list', async (event, filters?: unknown) => {
    requireCreator(event);
    return systemService.getGlobalAuditLogs(filters as systemService.GlobalAuditFilters);
  });

  // System Control Centre: Database Backup & Restore
  handle('creator:backup:list', async (event) => {
    requireCreator(event);
    return systemService.listBackups();
  });

  handle('creator:backup:create', async (event, label?: unknown) => {
    const session = requireCreator(event);
    return systemService.createCreatorBackup((label as string) || 'manual', session.userId);
  });

  handle('creator:backup:restore', async (event, backupPath: unknown, creatorPassword: unknown) => {
    const session = requireCreator(event);
    return systemService.restoreCreatorBackup(backupPath as string, creatorPassword as string, session.userId);
  });

  // Enhanced Creator Dashboard Stats
  handle('creator:stats:enhanced', async (event) => {
    requireCreator(event);
    return systemService.getEnhancedCreatorStats();
  });

  // Dashboard
  handle('dashboard:stats', async (event, academicYearId?: unknown) => {
    return getDashboardStats(academicYearId as string | undefined, getEffectiveSchoolId(event));
  }, 'dashboard', 'read');

  // Students
  handle('students:list', async (event, filters?: unknown) =>
    studentService.getStudents(filters as Parameters<typeof studentService.getStudents>[0], getEffectiveSchoolId(event)), 'students', 'read');
  handle('students:get', async (event, id: unknown) =>
    studentService.getStudentById(id as string, getEffectiveSchoolId(event)), 'students', 'read');
  handle('students:create', async (event, data: unknown) => {
    const session = requireAuth(event, 'students', 'create');
    return studentService.createStudent(data as Parameters<typeof studentService.createStudent>[0], session.userId, getEffectiveSchoolId(event));
  });
  handle('students:update', async (event, id: unknown, data: unknown) => {
    const session = requireAuth(event, 'students', 'update');
    return studentService.updateStudent(id as string, data as Parameters<typeof studentService.updateStudent>[1], session.userId, getEffectiveSchoolId(event));
  });
  handle('students:archive', async (event, id: unknown) => {
    const session = requireAuth(event, 'students', 'delete');
    return studentService.archiveStudent(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('students:listDeleted', async (event, filters?: unknown) => {
    return studentService.getDeletedStudents(filters as Parameters<typeof studentService.getDeletedStudents>[0], getEffectiveSchoolId(event));
  }, 'students', 'read');
  handle('students:restore', async (event, id: unknown) => {
    const session = requireAuth(event, 'students', 'update');
    return studentService.restoreStudent(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('students:permanentDelete', async (event, id: unknown) => {
    const session = requireAuth(event, 'students', 'delete');
    return studentService.permanentDeleteStudent(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('students:emptyRecycleBin', async (event) => {
    const session = requireAuth(event, 'students', 'delete');
    return studentService.emptyRecycleBin(session.userId, getEffectiveSchoolId(event));
  });
  handle('students:attendance', async (event, id: unknown, yearId?: unknown) =>
    studentService.getStudentAttendanceSummary(id as string, yearId as string | undefined, getEffectiveSchoolId(event)), 'students', 'read');

  // Classes & Academic
  handle('classes:list', async (event) => academicService.getClasses(getEffectiveSchoolId(event)), 'classes', 'read');
  handle('classes:create', async (event, name: unknown, order: unknown) => {
    const session = requireAuth(event, 'classes', 'create');
    return academicService.createClass(name as string, order as number, session.userId, getEffectiveSchoolId(event));
  });
  handle('classes:update', async (event, id: unknown, data: unknown) => {
    const session = requireAuth(event, 'classes', 'update');
    return academicService.updateClass(id as string, data as Parameters<typeof academicService.updateClass>[1], session.userId, getEffectiveSchoolId(event));
  });
  handle('classes:delete', async (event, id: unknown) => {
    const session = requireAuth(event, 'classes', 'delete');
    return academicService.deleteClass(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('sections:create', async (event, classId: unknown, name: unknown, teacherId?: unknown) => {
    const session = requireAuth(event, 'classes', 'create');
    return academicService.createSection(classId as string, name as string, teacherId as string | undefined, session.userId, getEffectiveSchoolId(event));
  });
  handle('sections:update', async (event, id: unknown, data: unknown) => {
    const session = requireAuth(event, 'classes', 'update');
    return academicService.updateSection(id as string, data as Parameters<typeof academicService.updateSection>[1], session.userId, getEffectiveSchoolId(event));
  });
  handle('sections:delete', async (event, id: unknown) => {
    const session = requireAuth(event, 'classes', 'delete');
    return academicService.deleteSection(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('academicYears:list', async (event) => academicService.getAcademicYears(getEffectiveSchoolId(event)));
  handle('academicYears:listWithStats', async (event) => sessionService.getSessionsWithStats(getEffectiveSchoolId(event)));
  handle('academicYears:current', async (event) => academicService.getCurrentAcademicYear(getEffectiveSchoolId(event)));
  handle('academicYears:setCurrent', async (event, id: unknown) => {
    const session = requireAuth(event, 'settings', 'update');
    return sessionService.setActiveAcademicSession(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('academicYears:create', async (event, data: unknown) => {
    const session = requireAuth(event, 'settings', 'create');
    return sessionService.createAcademicSession(data as any, session.userId, getEffectiveSchoolId(event));
  });
  handle('academicYears:rollover:preview', async (event, sourceId: unknown, targetId: unknown) => {
    requireAuth(event, 'settings', 'read');
    return sessionService.previewSessionRollover(sourceId as string, targetId as string, getEffectiveSchoolId(event));
  });
  handle('academicYears:rollover:execute', async (event, options: unknown) => {
    const session = requireAuth(event, 'settings', 'update');
    return sessionService.executeSessionRollover(options as any, session.userId, getEffectiveSchoolId(event));
  });

  // Teachers
  handle('teachers:list', async (event, filters?: unknown) =>
    academicService.getTeachers(filters as Parameters<typeof academicService.getTeachers>[0], getEffectiveSchoolId(event)), 'teachers', 'read');
  handle('teachers:listDeleted', async (event, filters?: unknown) =>
    academicService.getDeletedTeachers(filters as Parameters<typeof academicService.getDeletedTeachers>[0], getEffectiveSchoolId(event)), 'teachers', 'read');
  handle('teachers:get', async (event, id: unknown) =>
    academicService.getTeacherById(id as string, getEffectiveSchoolId(event)), 'teachers', 'read');
  handle('teachers:create', async (event, data: unknown) => {
    const session = requireAuth(event, 'teachers', 'create');
    return academicService.createTeacher(data as Record<string, unknown>, session.userId, getEffectiveSchoolId(event));
  });
  handle('teachers:update', async (event, id: unknown, data: unknown) => {
    const session = requireAuth(event, 'teachers', 'update');
    return academicService.updateTeacher(id as string, data as Record<string, unknown>, session.userId, getEffectiveSchoolId(event));
  });
  handle('teachers:delete', async (event, id: unknown) => {
    const session = requireAuth(event, 'teachers', 'delete');
    return academicService.archiveTeacher(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('teachers:archive', async (event, id: unknown) => {
    const session = requireAuth(event, 'teachers', 'delete');
    return academicService.archiveTeacher(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('teachers:restore', async (event, id: unknown) => {
    const session = requireAuth(event, 'teachers', 'update');
    return academicService.restoreTeacher(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('teachers:permanentDelete', async (event, id: unknown) => {
    const session = requireAuth(event, 'teachers', 'delete');
    return academicService.permanentDeleteTeacher(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('teachers:emptyRecycleBin', async (event) => {
    const session = requireAuth(event, 'teachers', 'delete');
    return academicService.emptyTeacherRecycleBin(session.userId, getEffectiveSchoolId(event));
  });

  // Subjects
  handle('subjects:list', async (event, classId?: unknown) =>
    academicService.getSubjects(classId as string | undefined, getEffectiveSchoolId(event)), 'subjects', 'read');
  handle('subjects:create', async (event, data: unknown) => {
    const session = requireAuth(event, 'subjects', 'create');
    return academicService.createSubject(data as Record<string, unknown>, session.userId, getEffectiveSchoolId(event));
  });
  handle('subjects:update', async (event, id: unknown, data: unknown) => {
    const session = requireAuth(event, 'subjects', 'update');
    return academicService.updateSubject(id as string, data as Record<string, unknown>, session.userId, getEffectiveSchoolId(event));
  });
  handle('subjects:delete', async (event, id: unknown) => {
    const session = requireAuth(event, 'subjects', 'delete');
    return academicService.deleteSubject(id as string, session.userId, getEffectiveSchoolId(event));
  });

  // Exams & Results
  handle('exams:list', async (event, yearId?: unknown, classId?: unknown) =>
    academicService.getExams(yearId as string | undefined, classId as string | undefined, getEffectiveSchoolId(event)), 'exams', 'read');
  handle('exams:create', async (event, data: unknown) => {
    const session = requireAuth(event, 'exams', 'create');
    return academicService.createExam(data as Record<string, unknown>, session.userId, getEffectiveSchoolId(event));
  });
  handle('exams:update', async (event, id: unknown, data: unknown) => {
    const session = requireAuth(event, 'exams', 'update');
    return academicService.updateExam(id as string, data as Parameters<typeof academicService.updateExam>[1], session.userId, getEffectiveSchoolId(event));
  });
  handle('exams:delete', async (event, id: unknown) => {
    const session = requireAuth(event, 'exams', 'delete');
    return academicService.deleteExam(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('results:entry', async (event, examId: unknown, subjectId: unknown, sectionId?: unknown) =>
    academicService.getResultsForEntry(examId as string, subjectId as string, sectionId as string | undefined, getEffectiveSchoolId(event)), 'results', 'read');
  handle('results:save', async (event, data: unknown) => {
    const session = requireAuth(event, 'results', 'write');
    return academicService.saveResults(data as Parameters<typeof academicService.saveResults>[0], session.userId, getEffectiveSchoolId(event));
  });
  handle('results:student', async (event, studentId: unknown, examId?: unknown) =>
    academicService.getStudentResults(studentId as string, examId as string | undefined, getEffectiveSchoolId(event)), 'results', 'read');
  handle('results:rankings', async (event, examId: unknown, sectionId?: unknown) =>
    academicService.getClassRankings(examId as string, sectionId as string | undefined, getEffectiveSchoolId(event)), 'results', 'read');
  handle('results:sheet', async (event, examId: unknown, sectionId?: unknown) =>
    academicService.getExamResultSheet(examId as string, sectionId as string | undefined, getEffectiveSchoolId(event)), 'results', 'read');
  handle('grading:list', async (event) => academicService.getGradingRules(getEffectiveSchoolId(event)));
  handle('grading:update', async (event, rules: unknown) => {
    const session = requireAuth(event, 'exams', 'update');
    return academicService.updateGradingRules(rules as Parameters<typeof academicService.updateGradingRules>[0], session.userId, getEffectiveSchoolId(event));
  });

  // Fees
  handle('fees:categories', async (event) => feeService.getFeeCategories(getEffectiveSchoolId(event)));
  handle('fees:categories:create', async (event, data: unknown) => {
    const session = requireAuth(event, 'fees', 'create');
    return feeService.createFeeCategory(data as Parameters<typeof feeService.createFeeCategory>[0], session.userId, getEffectiveSchoolId(event));
  });
  handle('fees:structures', async (event, yearId?: unknown) =>
    feeService.getFeeStructures(yearId as string | undefined, getEffectiveSchoolId(event)), 'fees', 'read');
  handle('fees:structures:create', async (event, data: unknown) => {
    const session = requireAuth(event, 'fees', 'create');
    return feeService.createFeeStructure(data as Parameters<typeof feeService.createFeeStructure>[0], session.userId, getEffectiveSchoolId(event));
  });
  handle('fees:structures:update', async (event, id: unknown, data: unknown) => {
    const session = requireAuth(event, 'fees', 'update');
    return feeService.updateFeeStructure(id as string, data as Parameters<typeof feeService.updateFeeStructure>[1], session.userId, getEffectiveSchoolId(event));
  });
  handle('fees:structures:delete', async (event, id: unknown) => {
    const session = requireAuth(event, 'fees', 'delete');
    return feeService.deleteFeeStructure(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('fees:student', async (event, studentId: unknown, yearId?: unknown) =>
    feeService.getStudentFees(studentId as string, yearId as string | undefined, getEffectiveSchoolId(event)), 'fees', 'read');
  handle('fees:student:update', async (event, studentId: unknown, yearId: unknown, data: unknown) => {
    const session = requireAuth(event, 'fees', 'update');
    return feeService.updateStudentFee(studentId as string, yearId as string, data as Parameters<typeof feeService.updateStudentFee>[2], session.userId, getEffectiveSchoolId(event));
  });
  handle('fees:payment', async (event, data: unknown) => {
    const session = requireAuth(event, 'payments', 'create');
    return feeService.recordPayment({ ...(data as object), collectedById: session.userId } as Parameters<typeof feeService.recordPayment>[0], getEffectiveSchoolId(event));
  });
  handle('fees:payments', async (event, filters?: unknown) =>
    feeService.getPayments(filters as Parameters<typeof feeService.getPayments>[0], getEffectiveSchoolId(event)), 'payments', 'read');
  handle('fees:payment:get', async (event, id: unknown) =>
    feeService.getPaymentById(id as string, getEffectiveSchoolId(event)), 'payments', 'read');
  handle('fees:payment:cancel', async (event, id: unknown) => {
    const session = requireAuth(event, 'payments', 'delete');
    return feeService.cancelPayment(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('fees:reports', async (event, type: unknown, yearId?: unknown) =>
    feeService.getFeeReports(type as string, yearId as string | undefined, getEffectiveSchoolId(event)), 'reports', 'read');

  // Attendance
  handle('attendance:get', async (event, sectionId: unknown, date: unknown, yearId: unknown) =>
    attendanceService.getAttendanceForClass(sectionId as string, new Date(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date + 'T00:00:00' : date as string), yearId as string, getEffectiveSchoolId(event)), 'attendance', 'read');
  handle('attendance:save', async (event, data: unknown) => {
    const session = requireAuth(event, 'attendance', 'write');
    return attendanceService.saveAttendance(data as Parameters<typeof attendanceService.saveAttendance>[0], session.userId, getEffectiveSchoolId(event));
  });
  handle('attendance:report', async (event, type: unknown, filters?: unknown) =>
    attendanceService.getAttendanceReport(type as string, filters as Parameters<typeof attendanceService.getAttendanceReport>[1], getEffectiveSchoolId(event)), 'attendance', 'read');
  handle('attendance:daily', async (event, date: unknown, yearId?: unknown) =>
    attendanceService.getDailyAttendance(new Date(date as string), yearId as string | undefined, getEffectiveSchoolId(event)), 'attendance', 'read');

  // Admissions
  handle('admissions:list', async (event, filters?: unknown) =>
    settingsService.getAdmissions(filters as Parameters<typeof settingsService.getAdmissions>[0], getEffectiveSchoolId(event)), 'admissions', 'read');
  handle('admissions:create', async (event, data: unknown) => {
    const session = requireAuth(event, 'admissions', 'create');
    return settingsService.createAdmission(data as Record<string, unknown>, session.userId, getEffectiveSchoolId(event));
  });
  handle('admissions:wizard', async (event, data: unknown) => {
    const session = requireAuth(event, 'admissions', 'create');
    return settingsService.createAdmissionWizard(data as Record<string, unknown>, session.userId, getEffectiveSchoolId(event));
  });
  handle('admissions:draft', async (event, data: unknown) => {
    const session = requireAuth(event, 'admissions', 'create');
    return settingsService.saveAdmissionDraft(data as Record<string, unknown>, session.userId, getEffectiveSchoolId(event));
  });
  handle('admissions:approve', async (event, id: unknown) => {
    const session = requireAuth(event, 'admissions', 'update');
    return settingsService.approveAdmission(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('admissions:delete', async (event, id: unknown) => {
    const session = requireAuth(event, 'admissions', 'delete');
    return settingsService.deleteAdmission(id as string, session.userId, getEffectiveSchoolId(event));
  });

  // Settings
  handle('settings:school', async (event) => settingsService.getSchoolSettings(getEffectiveSchoolId(event)));
  handle('settings:school:update', async (event, data: unknown) => {
    const session = requireAuth(event, 'settings', 'update');
    return settingsService.updateSchoolSettings(data as Record<string, unknown>, session.userId, getEffectiveSchoolId(event));
  });
  handle('settings:users', async (event) => {
    requireAuth(event, 'settings', 'read');
    return settingsService.getUsers(getEffectiveSchoolId(event));
  });
  handle('settings:users:update', async (event, id: unknown, data: unknown) => {
    const session = requireAuth(event, 'settings', 'update');
    const updated = await settingsService.updateUser(
      id as string,
      data as Record<string, unknown>,
      session.userId,
      getEffectiveSchoolId(event),
      session.role
    );
    // Sync active IPC session cache immediately if this user is logged in
    for (const [wcId, s] of sessions.entries()) {
      if (s.userId === updated.id) {
        if (!updated.isActive) {
          sessions.delete(wcId);
        } else {
          s.role = updated.role;
          s.permissions = updated.permissions;
        }
      }
    }
    return updated;
  });
  handle('settings:users:delete', async (event, id: unknown) => {
    const session = requireAuth(event, 'settings', 'delete');
    const res = await settingsService.deleteUser(
      id as string,
      session.userId,
      getEffectiveSchoolId(event),
      session.role
    );
    for (const [wcId, s] of sessions.entries()) {
      if (s.userId === (id as string)) {
        sessions.delete(wcId);
      }
    }
    return res;
  });
  handle('audit:list', async (event, filters?: unknown) => {
    requireAuth(event, 'settings', 'read');
    return settingsService.getAuditLogs(filters as Parameters<typeof settingsService.getAuditLogs>[0], getEffectiveSchoolId(event));
  });

  // Notifications
  handle('notifications:list', async (event) => {
    const session = requireAuth(event);
    return settingsService.getNotifications(session.userId, getEffectiveSchoolId(event));
  });
  handle('notifications:read', async (event, id: unknown) => {
    const session = requireAuth(event, 'notifications', 'update');
    return settingsService.markNotificationRead(id as string, session.userId, getEffectiveSchoolId(event));
  });

  // Backup & Files
  handle('backup:create', async (event, customPath?: unknown) => {
    requireAuth(event, 'backup', 'create');
    return fileService.createBackup(customPath as string | undefined, undefined, getEffectiveSchoolId(event));
  });
  handle('backup:createJson', async (event, customPath?: unknown) => {
    requireAuth(event, 'backup', 'create');
    return fileService.createJsonBackup(customPath as string | undefined, undefined, getEffectiveSchoolId(event));
  });
  handle('backup:restore', async (event, path: unknown) => {
    requireAuth(event, 'backup', 'update');
    await fileService.restoreBackup(path as string, getEffectiveSchoolId(event));
    return true;
  });
  handle('backup:select', async (event) => {
    requireAuth(event, 'backup', 'read');
    return fileService.selectBackupFile(getEffectiveSchoolId(event));
  });
  handle('backup:selectLocation', async (event) => {
    requireAuth(event, 'backup', 'update');
    return fileService.selectBackupLocation();
  });
  handle('backup:selectLocalDataLocation', async (event) => {
    requireAuth(event, 'backup', 'update');
    return fileService.selectLocalDataLocation();
  });
  handle('backup:setLocalDataLocation', async (event, folderPath: unknown) => {
    const session = requireAuth(event, 'backup', 'update');
    return fileService.setCustomLocalDataPath((folderPath as string | null) ?? null, session.userId);
  });
  handle('backup:storageInfo', async (event) => {
    requireAuth(event);
    return fileService.getStorageInfo(getEffectiveSchoolId(event));
  });
  handle('backup:syncLocalData', async (event) => {
    requireAuth(event, 'backup', 'create');
    return localDataSyncService.syncLocalDataFoldersNow();
  });
  handle('backup:openFolder', async (event, folderPath: unknown) => {
    requireAuth(event, 'backup', 'read');
    return fileService.openFolder(folderPath as string, getEffectiveSchoolId(event));
  });
  handle('files:save', async (event, buffer: unknown, filename: unknown, subfolder: unknown) => {
    requireAuth(event);
    return fileService.saveFile(Buffer.from(buffer as ArrayBuffer), filename as string, subfolder as string);
  });
  handle('files:select', async (event, filters?: unknown) => {
    requireAuth(event);
    return fileService.selectFile(filters as Parameters<typeof fileService.selectFile>[0]);
  });
  handle('files:copyToUploads', async (event, srcPath: unknown, subfolder: unknown) => {
    requireAuth(event);
    return fileService.copyFileToUploads(srcPath as string, (subfolder as string) || 'documents');
  });
  handle('files:getUploadsPath', async (event) => {
    requireAuth(event);
    return fileService.getUploadsPath();
  });
  handle('files:open', async (event, filePath: unknown) => {
    requireAuth(event);
    return fileService.openFile(filePath as string);
  });
  handle('files:readDataUrl', async (event, filePath: unknown) => {
    requireAuth(event);
    return fileService.readFileAsDataUrl(filePath as string);
  });

  // Exam Schedules & Admit Cards
  handle('exams:schedule:save', async (event, examId: unknown, schedule: unknown) => {
    const session = requireAuth(event, 'exams', 'update');
    return operationsService.saveExamSchedule(
      examId as string,
      schedule as operationsService.ExamScheduleEntry[],
      session.userId,
      getEffectiveSchoolId(event)
    );
  });
  handle('exams:admitCards', async (event, examId: unknown, sectionId?: unknown) => {
    requireAuth(event);
    return operationsService.getExamAdmitCardsData(
      examId as string,
      sectionId as string | undefined,
      getEffectiveSchoolId(event)
    );
  }, 'exams', 'read');

  // Class Timetable & Teacher Routine
  handle('timetable:list', async (event, filters?: unknown) => {
    requireAuth(event);
    return operationsService.getTimetable(
      (filters as { classId?: string; sectionId?: string; teacherId?: string }) || {},
      getEffectiveSchoolId(event)
    );
  }, 'classes', 'read');
  handle('timetable:save', async (event, data: unknown) => {
    const session = requireAuth(event, 'classes', 'write');
    return operationsService.saveTimetableSlot(
      data as Parameters<typeof operationsService.saveTimetableSlot>[0],
      session.userId,
      getEffectiveSchoolId(event)
    );
  });
  handle('timetable:delete', async (event, id: unknown) => {
    const session = requireAuth(event, 'classes', 'delete');
    return operationsService.deleteTimetableSlot(id as string, session.userId, getEffectiveSchoolId(event));
  });

  // Staff Payroll & School Expenses
  handle('payroll:summary', async (event, month: unknown, year: unknown) => {
    requireAuth(event);
    return operationsService.getPayrollSummary(Number(month), Number(year), getEffectiveSchoolId(event));
  }, 'fees', 'read');
  handle('payroll:pay', async (event, data: unknown) => {
    const session = requireAuth(event, 'fees', 'create');
    return operationsService.payTeacherSalary(
      data as Parameters<typeof operationsService.payTeacherSalary>[0],
      session.userId,
      getEffectiveSchoolId(event)
    );
  });
  handle('payroll:cancel', async (event, id: unknown) => {
    const session = requireAuth(event, 'fees', 'delete');
    return operationsService.cancelSalaryPayment(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('expenses:list', async (event, filters?: unknown) => {
    requireAuth(event);
    return operationsService.getExpenses(
      (filters as { category?: string; startDate?: string; endDate?: string; search?: string }) || {},
      getEffectiveSchoolId(event)
    );
  }, 'fees', 'read');
  handle('expenses:create', async (event, data: unknown) => {
    const session = requireAuth(event, 'fees', 'create');
    return operationsService.createExpense(
      data as Parameters<typeof operationsService.createExpense>[0],
      session.userId,
      getEffectiveSchoolId(event)
    );
  });
  handle('expenses:delete', async (event, id: unknown) => {
    const session = requireAuth(event, 'fees', 'delete');
    return operationsService.deleteExpense(id as string, session.userId, getEffectiveSchoolId(event));
  });

  // Student Promotions & Bulk Class Rollover
  handle('promotions:preview', async (event, sourceYearId: unknown, sourceClassId: unknown, sectionId?: unknown) => {
    requireAuth(event);
    return operationsService.getPromotionPreview(
      sourceYearId as string,
      sourceClassId as string,
      sectionId as string | undefined,
      getEffectiveSchoolId(event)
    );
  }, 'students', 'read');
  handle('promotions:execute', async (event, data: unknown) => {
    const session = requireAuth(event, 'students', 'write');
    return operationsService.executeBulkPromotion(
      data as Parameters<typeof operationsService.executeBulkPromotion>[0],
      session.userId,
      getEffectiveSchoolId(event)
    );
  });

  // School Forms & Documents Center
  handle('documents:categories:list', async (event) => {
    requireAuth(event, 'documents', 'read');
    return documentService.getCategories(getEffectiveSchoolId(event));
  });
  handle('documents:categories:create', async (event, data: unknown) => {
    const session = requireAuth(event, 'documents', 'create');
    return documentService.createCategory(
      data as { label: string; description?: string; tone?: DocumentCategoryTone },
      session.userId,
      getEffectiveSchoolId(event)
    );
  });
  handle('documents:categories:update', async (event, categoryId: unknown, data: unknown) => {
    const session = requireAuth(event, 'documents', 'update');
    return documentService.updateCategory(
      categoryId as string,
      data as { label?: string; description?: string; tone?: DocumentCategoryTone },
      session.userId,
      getEffectiveSchoolId(event)
    );
  });
  handle('documents:categories:delete', async (event, categoryId: unknown, moveToCategoryId?: unknown) => {
    const session = requireAuth(event, 'documents', 'delete');
    return documentService.deleteCategory(
      categoryId as string,
      session.userId,
      getEffectiveSchoolId(event),
      moveToCategoryId as string | undefined
    );
  });
  handle('documents:list', async (event, filters?: unknown) => {
    requireAuth(event, 'documents', 'read');
    return documentService.listDocuments(
      filters as { categoryId?: string; search?: string } | undefined,
      getEffectiveSchoolId(event)
    );
  });
  handle('documents:upload', async (event, data: unknown) => {
    const session = requireAuth(event, 'documents', 'create');
    const payload = data as {
      buffer: ArrayBuffer | Uint8Array;
      filename: string;
      categoryId: string;
      title: string;
      description?: string;
      documentCode?: string;
      academicYearName?: string;
      version?: string;
      isApproved?: boolean;
    };
    const rawBuf = payload.buffer instanceof Uint8Array
      ? Buffer.from(payload.buffer)
      : Buffer.from(payload.buffer);
    return documentService.uploadDocument(
      {
        buffer: rawBuf,
        filename: payload.filename,
        categoryId: payload.categoryId,
        title: payload.title,
        description: payload.description,
        documentCode: payload.documentCode,
        academicYearName: payload.academicYearName,
        version: payload.version,
        isApproved: payload.isApproved,
      },
      session.userId,
      getEffectiveSchoolId(event)
    );
  });
  handle('documents:update', async (event, id: unknown, data: unknown) => {
    const session = requireAuth(event, 'documents', 'update');
    const payload = data as {
      categoryId?: string;
      title?: string;
      description?: string;
      documentCode?: string;
      academicYearName?: string;
      version?: string;
      isApproved?: boolean;
      replacementFile?: { buffer: ArrayBuffer | Uint8Array; filename: string };
    };
    return documentService.updateDocument(
      id as string,
      {
        ...payload,
        replacementFile: payload.replacementFile
          ? {
              filename: payload.replacementFile.filename,
              buffer: payload.replacementFile.buffer instanceof Uint8Array
                ? Buffer.from(payload.replacementFile.buffer)
                : Buffer.from(payload.replacementFile.buffer),
            }
          : undefined,
      },
      session.userId,
      getEffectiveSchoolId(event)
    );
  });
  handle('documents:delete', async (event, id: unknown) => {
    const session = requireAuth(event, 'documents', 'delete');
    return documentService.deleteDocument(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('documents:readDataUrl', async (event, id: unknown) => {
    requireAuth(event, 'documents', 'read');
    return documentService.readDocumentDataUrl(id as string, getEffectiveSchoolId(event));
  });
  handle('documents:open', async (event, id: unknown) => {
    requireAuth(event, 'documents', 'read');
    return documentService.openDocumentExternal(id as string, getEffectiveSchoolId(event));
  });
  handle('documents:download', async (event, id: unknown) => {
    const session = requireAuth(event, 'documents', 'read');
    return documentService.downloadDocument(id as string, session.userId, getEffectiveSchoolId(event));
  });
  handle('documents:exportPdf', async (event, html: unknown, suggestedFilename: unknown) => {
    const session = requireAuth(event, 'documents', 'read');
    return documentService.exportHtmlToPdf(
      html as string,
      suggestedFilename as string,
      session.userId,
      getEffectiveSchoolId(event)
    );
  });
  handle('documents:systemRefs', async (event, academicYearId?: unknown) => {
    requireAuth(event, 'documents', 'read');
    return documentService.getSystemReferenceItems(
      academicYearId as string | undefined,
      getEffectiveSchoolId(event)
    );
  });

  // Phase 2 — Offline Security (Screen Lock, Encrypted Backups, Pendrive, DB Vault, Recovery Codes)
  handle('security:status', async (event) => {
    const session = getSession(event);
    const schoolId = session && session.role !== 'CREATOR' ? session.schoolId || null : null;
    const lockSettings = await securityService.getScreenLockSettings(schoolId);
    return { locked: Boolean(session?.locked), lockSettings };
  });
  handle('security:lock', async (event) => {
    const session = getSession(event);
    if (!session) throw new Error('Not authenticated.');
    session.locked = true;
    return { locked: true };
  });
  handle('security:unlock', async (event, password: unknown) => {
    const session = getSession(event);
    if (!session) throw new Error('Not authenticated. Please login.');
    const rateKey = `unlock:${session.userId}`;
    assertNotRateLimited(rateKey);
    const db = getPrismaClient();
    const record =
      session.role === 'CREATOR'
        ? await db.creatorAccount.findUnique({ where: { id: session.userId } })
        : await db.user.findUnique({ where: { id: session.userId } });
    if (!record || !record.isActive || record.deletedAt) {
      sessions.delete(event.sender.id);
      throw new Error('Account is no longer active. Please login again.');
    }
    if (!(await verifyPassword(String(password || ''), record.passwordHash))) {
      recordFailedAuthAttempt(rateKey);
      throw new Error('Incorrect password.');
    }
    clearFailedAuthAttempts(rateKey);
    session.locked = false;
    return { locked: false };
  });
  handle('security:getLockSettings', async (event) => {
    const session = requireAuth(event);
    const schoolId = session.role === 'CREATOR' ? null : session.schoolId || null;
    return securityService.getScreenLockSettings(schoolId);
  });
  handle('security:updateLockSettings', async (event, data: unknown) => {
    const session = requireAuth(event);
    if (session.role !== 'CREATOR' && !hasPermission(session.role, 'backup', 'update', session.permissions) && !hasPermission(session.role, 'settings', 'update', session.permissions)) {
      throw new Error('You do not have permission to change screen lock policy.');
    }
    const schoolId = session.role === 'CREATOR' ? null : session.schoolId || null;
    return securityService.updateScreenLockSettings(
      data as { enabled?: boolean; timeoutMinutes?: number },
      schoolId,
      session.userId
    );
  });
  handle('security:createEncryptedBackup', async (event, password: unknown, customDir?: unknown) => {
    const session = requireAuth(event);
    const isCreator = session.role === 'CREATOR' && !session.impersonatedSchoolId;
    if (!isCreator) requireAuth(event, 'backup', 'create');
    return securityService.createEncryptedBackup(password as string, {
      customDir: customDir ? String(customDir) : undefined,
      schoolId: isCreator ? undefined : getEffectiveSchoolId(event),
      userId: session.userId,
    });
  });
  handle('security:selectEncryptedBackup', async (event) => {
    const session = requireAuth(event);
    const isCreator = session.role === 'CREATOR' && !session.impersonatedSchoolId;
    if (!isCreator) requireAuth(event, 'backup', 'read');
    return securityService.selectEncryptedBackupFile();
  });
  handle('security:inspectEncryptedBackup', async (event, filePath: unknown) => {
    const session = requireAuth(event);
    const isCreator = session.role === 'CREATOR' && !session.impersonatedSchoolId;
    if (!isCreator) requireAuth(event, 'backup', 'read');
    return securityService.inspectEncryptedBackupHeader(String(filePath || ''));
  });
  handle('security:restoreEncryptedBackup', async (event, filePath: unknown, password: unknown, creatorPassword?: unknown) => {
    const session = requireAuth(event);
    const isCreator = session.role === 'CREATOR' && !session.impersonatedSchoolId;
    if (!isCreator) requireAuth(event, 'backup', 'update');
    return securityService.restoreEncryptedBackup(String(filePath || ''), String(password || ''), {
      schoolId: isCreator ? undefined : getEffectiveSchoolId(event),
      userId: session.userId,
      creatorPassword: isCreator ? String(creatorPassword || '') : undefined,
    });
  });
  handle('security:listDrives', async (event) => {
    const session = requireAuth(event);
    const isCreator = session.role === 'CREATOR' && !session.impersonatedSchoolId;
    if (!isCreator) requireAuth(event, 'backup', 'read');
    return securityService.detectRemovableDrives();
  });
  handle('security:selectPendriveFolder', async (event) => {
    const session = requireAuth(event);
    const isCreator = session.role === 'CREATOR' && !session.impersonatedSchoolId;
    if (!isCreator) requireAuth(event, 'backup', 'create');
    return securityService.selectPendriveFolder();
  });
  handle('security:backupToPendrive', async (event, params: unknown) => {
    const session = requireAuth(event);
    const isCreator = session.role === 'CREATOR' && !session.impersonatedSchoolId;
    if (!isCreator) requireAuth(event, 'backup', 'create');
    const p = (params || {}) as { targetRoot: string; encrypted: boolean; password?: string };
    return securityService.backupToPendrive({
      targetRoot: p.targetRoot,
      encrypted: Boolean(p.encrypted),
      password: p.password,
      schoolId: isCreator ? undefined : getEffectiveSchoolId(event),
      userId: session.userId,
    });
  });
  handle('security:getDbEncryptionStatus', async (event) => {
    requireAuth(event);
    return securityService.getDbEncryptionStatus();
  });
  handle('security:enableDbEncryption', async (event) => {
    const session = requireAuth(event);
    const isCreator = session.role === 'CREATOR';
    if (!isCreator && !hasPermission(session.role, 'backup', 'update', session.permissions)) {
      throw new Error('Only Creator or Backup Admin can enable database encryption.');
    }
    return securityService.enableDbEncryption({
      userId: session.userId,
      isCreator,
      schoolId: isCreator ? undefined : session.schoolId || undefined,
    });
  });
  handle('security:disableDbEncryption', async (event, passwordOrKey: unknown, isRecoveryKey?: unknown) => {
    const session = requireAuth(event);
    const isCreator = session.role === 'CREATOR';
    if (!isCreator && !hasPermission(session.role, 'backup', 'update', session.permissions)) {
      throw new Error('Only Creator or Backup Admin can disable database encryption.');
    }
    return securityService.disableDbEncryption({
      userId: session.userId,
      isCreator,
      schoolId: isCreator ? undefined : session.schoolId || undefined,
      password: isRecoveryKey ? undefined : String(passwordOrKey || ''),
      recoveryKey: isRecoveryKey ? String(passwordOrKey || '') : undefined,
    });
  });
  handle('security:sealDatabaseNow', async (event) => {
    const session = requireAuth(event);
    if (session.role !== 'CREATOR' && !hasPermission(session.role, 'backup', 'update', session.permissions)) {
      throw new Error('You do not have permission to seal the database vault.');
    }
    const ok = await securityService.sealDatabaseAtRest({ removePlaintext: false });
    return { sealed: ok, status: securityService.getDbEncryptionStatus() };
  });
  handle('security:getRecoveryCodesStatus', async (event) => {
    const session = requireAuth(event);
    const kind = session.role === 'CREATOR' ? 'creator' : 'user';
    return securityService.getRecoveryCodesStatus(kind, session.userId);
  });
  handle('security:generateRecoveryCodes', async (event, password: unknown) => {
    const session = requireAuth(event);
    const kind = session.role === 'CREATOR' ? 'creator' : 'user';
    return securityService.generateRecoveryCodes({
      kind,
      accountId: session.userId,
      password: String(password || ''),
      schoolId: kind === 'user' ? session.schoolId || undefined : undefined,
    });
  });
  handle('security:resetWithRecoveryCode', async (_event, params: unknown) => {
    const p = (params || {}) as {
      isCreator: boolean;
      username: string;
      schoolCode?: string;
      recoveryCode: string;
      newPassword: string;
    };
    return securityService.resetPasswordWithRecoveryCode(p);
  });

  // Phase 3 — Commercial Features (Lifetime License, Transfer, Offline LAN, Excel Bulk Import)
  handle('license:status', async (event) => {
    requireAuth(event);
    return licenseService.getLicenseStatus();
  });
  handle('license:setPublicKey', async (event, publicKeyPem: unknown) => {
    const session = requireCreator(event);
    await licenseService.setTrustedPublicKey(String(publicKeyPem || ''), session.userId);
    return licenseService.getLicenseStatus();
  });
  handle('license:generateKeyPair', async (event) => {
    requireCreator(event);
    return licenseService.generateVendorKeyPair();
  });
  handle('license:issueKey', async (event, privateKeyPem: unknown, params: unknown) => {
    requireCreator(event);
    return licenseService.issueLifetimeLicenseKey(
      String(privateKeyPem || ''),
      params as Parameters<typeof licenseService.issueLifetimeLicenseKey>[1]
    );
  });
  handle('license:reissueFromReceipt', async (event, privateKeyPem: unknown, receipt: unknown, newMachineId: unknown) => {
    requireCreator(event);
    return licenseService.reissueLicenseForNewMachine(
      String(privateKeyPem || ''),
      String(receipt || ''),
      String(newMachineId || '')
    );
  });
  handle('license:activate', async (event, licenseKey: unknown) => {
    const session = requireAuth(event);
    const isCreator = session.role === 'CREATOR';
    if (!isCreator && !hasPermission(session.role, 'settings', 'update', session.permissions)) {
      throw new Error('Only Creator or Super Admin can activate a license.');
    }
    return licenseService.activateLicense(String(licenseKey || ''), {
      userId: session.userId,
      isCreator,
      schoolId: isCreator ? undefined : session.schoolId || undefined,
    });
  });
  handle('license:deactivateForTransfer', async (event) => {
    const session = requireAuth(event);
    const isCreator = session.role === 'CREATOR';
    if (!isCreator && !hasPermission(session.role, 'settings', 'update', session.permissions)) {
      throw new Error('Only Creator or Super Admin can transfer a license.');
    }
    return licenseService.deactivateForTransfer({
      userId: session.userId,
      isCreator,
      schoolId: isCreator ? undefined : session.schoolId || undefined,
    });
  });

  handle('lan:status', async (event) => {
    requireAuth(event);
    return lanService.getLanServerStatus();
  });
  handle('lan:start', async (event, port?: unknown) => {
    const session = requireAuth(event);
    const isCreator = session.role === 'CREATOR';
    if (!isCreator && !hasPermission(session.role, 'settings', 'update', session.permissions)) {
      throw new Error('Only Creator or Super Admin can start the LAN server.');
    }
    return lanService.startLanServer(Number(port) || 4747, {
      userId: session.userId,
      isCreator,
      schoolId: isCreator ? undefined : session.schoolId || undefined,
    });
  });
  handle('lan:stop', async (event) => {
    const session = requireAuth(event);
    const isCreator = session.role === 'CREATOR';
    if (!isCreator && !hasPermission(session.role, 'settings', 'update', session.permissions)) {
      throw new Error('Only Creator or Super Admin can stop the LAN server.');
    }
    return lanService.stopLanServer({
      userId: session.userId,
      isCreator,
      schoolId: isCreator ? undefined : session.schoolId || undefined,
    });
  });

  handle('imports:saveTemplate', async (event, kind: unknown) => {
    const targetKind = kind === 'teachers' ? 'teachers' : 'students';
    requireAuth(event, targetKind, 'create');
    return importService.saveImportTemplateWithDialog(targetKind);
  });
  handle('imports:preview', async (event, kind: unknown, buffer: unknown) => {
    const targetKind = kind === 'teachers' ? 'teachers' : 'students';
    requireAuth(event, targetKind, 'create');
    const raw = buffer instanceof Uint8Array ? Buffer.from(buffer) : Buffer.from(buffer as ArrayBuffer);
    return importService.previewExcelImport(targetKind, raw, getEffectiveSchoolId(event));
  });
  handle('imports:commit', async (event, kind: unknown, buffer: unknown, options?: unknown) => {
    const targetKind = kind === 'teachers' ? 'teachers' : 'students';
    const session = requireAuth(event, targetKind, 'create');
    const raw = buffer instanceof Uint8Array ? Buffer.from(buffer) : Buffer.from(buffer as ArrayBuffer);
    const opts = (options || {}) as { academicYearId?: string; createMissingClasses?: boolean };
    return importService.commitExcelImport(targetKind, raw, {
      userId: session.userId,
      schoolId: getEffectiveSchoolId(event),
      academicYearId: opts.academicYearId,
      createMissingClasses: opts.createMissingClasses,
    });
  });
}

export async function stopLanServerOnQuit(): Promise<void> {
  await lanService.stopLanServer().catch(() => {});
}

export async function sealDatabaseOnQuitIfEnabled(): Promise<void> {
  try {
    await securityService.sealDatabaseAtRest({ removePlaintext: true });
  } catch (err) {
    console.error('Failed to seal database vault on exit:', err);
  }
}

export function cleanupSession(webContentsId: number): void {
  sessions.delete(webContentsId);
}
