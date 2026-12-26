import { Prisma, PrismaClient } from "@prisma/client";
import path from "path";
import { app } from "electron";
import fs from "fs";

let prisma: PrismaClient | null = null;

export function isDevelopment(): boolean {
  if (process.env.NODE_ENV === "development") return true;
  if (!app || typeof app.isPackaged === "undefined") return true;
  return !app.isPackaged;
}

export function getTemplatePath() {
  const compiled = path.join(__dirname, 'template.db');
  return fs.existsSync(compiled) ? compiled : path.resolve(__dirname, '../../dist-electron/server/database/template.db');
}

export function getDatabasePath(): string {
  const testDbOverride = process.env.CKCA_TEST_DB_PATH?.trim();
  if (testDbOverride) {
    const resolved = path.resolve(testDbOverride);
    const parent = path.dirname(resolved);
    if (!fs.existsSync(parent)) {
      fs.mkdirSync(parent, { recursive: true });
    }
    return resolved;
  }

  if (isDevelopment()) {
    const ckcaPrisma = path.join(process.cwd(), "CKCA", "prisma", "dev.db");
    if (fs.existsSync(ckcaPrisma)) return ckcaPrisma;

    const rootPrisma = path.join(process.cwd(), "prisma", "dev.db");
    if (fs.existsSync(rootPrisma)) return rootPrisma;

    const dirPrisma = path.resolve(__dirname, "..", "..", "..", "prisma", "dev.db");
    if (fs.existsSync(dirPrisma)) return dirPrisma;

    const fresh = fs.existsSync(path.dirname(rootPrisma)) ? rootPrisma : ckcaPrisma;
    const templatePath = getTemplatePath();
    if (!fs.existsSync(templatePath)) {
      throw new Error("Database template missing. Run npm run compile:electron or npm run build first.");
    }
    fs.mkdirSync(path.dirname(fresh), { recursive: true });
    fs.copyFileSync(templatePath, fresh, fs.constants.COPYFILE_EXCL);
    return fresh;
  }

  // Use userData (%APPDATA%/School Management System/database) so standard Windows users always have write access
  const baseDir = app
    ? path.join(app.getPath("userData"), "database")
    : path.join(process.cwd(), "database");

  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, { recursive: true });
  }
  const prodDb = path.join(baseDir, "school.db");
  if (!fs.existsSync(prodDb)) {
    const legacyProgramDataDb =
      process.platform === "win32" && process.env.ProgramData
        ? path.join(process.env.ProgramData, "SchoolManagement", "school.db")
        : "";
    // Never bundle or copy the development DB into a new installation.
    // Only migrate a legacy ProgramData DB when it is a non-empty valid SQLite file
    // that contains the expected schema (guards against 0-byte or partial leftover files).
    let useLegacy = false;
    if (legacyProgramDataDb && fs.existsSync(legacyProgramDataDb)) {
      try {
        validateSqliteBackupFile(legacyProgramDataDb);
        useLegacy = fs.statSync(legacyProgramDataDb).size >= 4096;
      } catch {
        useLegacy = false;
      }
    }
    const source = useLegacy ? legacyProgramDataDb : getTemplatePath();
    if (!fs.existsSync(source)) {
      throw new Error("Database template missing. Rebuild the application before launching.");
    }
    fs.copyFileSync(source, prodDb, fs.constants.COPYFILE_EXCL);
  }
  return prodDb;
}

export function getPrismaClient(): PrismaClient {
  if (!prisma) {
    const dbPath = getDatabasePath();
    const normalizedPath = dbPath.replace(/\\/g, '/');
    const dbUrl = `file:${normalizedPath}`;
    prisma = new PrismaClient({
      datasources: { db: { url: dbUrl } },
    });
  }
  return prisma;
}

export async function disconnectDatabase(): Promise<void> {
  if (prisma) {
    await prisma.$disconnect();
    prisma = null;
  }
}

export async function initializeDatabase(): Promise<void> {
  const db = getPrismaClient();
  await db.$connect();

  // Ensure Creator separation tables exist (for packaged production DBs and restored backups)
  await ensureCreatorSeparationTables();
  await migrateLegacyCreatorData();

  let defaultSchool = await db.school.findFirst({ where: { deletedAt: null } });
  if (!defaultSchool) {
    defaultSchool = await db.school.create({
      data: {
        id: "school_ckca_default",
        name: "CK CAREER ACADEMY",
        shortCode: "CKCA",
        code: "CKCA01",
        status: "ACTIVE",
        principalName: "Dr. Rajesh Sharma",
        phone: "+91 98765 43210",
        email: "info@ckcareeracademy.edu",
        address: "123 Education Lane, Knowledge City, State - 110001",
      },
    });
  }

  const settingsCount = await db.schoolSetting.count();
  if (settingsCount === 0) {
    await db.schoolSetting.create({
      data: {
        schoolId: defaultSchool.id,
        schoolName: defaultSchool.name,
        address: "123 Education Lane, Knowledge City, State - 110001",
        phone: "+91 98765 43210",
        email: "info@abcschool.edu",
        website: "www.abcschool.edu",
        principalName: "Dr. Rajesh Sharma",
        registrationNumber: "REG-2020-001",
        receiptFooter: "This is a computer generated receipt.",
        reportCardFooter:
          "Promotion is subject to satisfactory performance and attendance.",
      },
    });
  }

  const yearCount = await db.academicYear.count({ where: { schoolId: defaultSchool.id } });
  if (yearCount === 0) {
    const currentYear = new Date().getFullYear();
    await db.academicYear.create({
      data: {
        schoolId: defaultSchool.id,
        name: `${currentYear}-${String(currentYear + 1).slice(-2)}`,
        startDate: new Date(`${currentYear}-04-01`),
        endDate: new Date(`${currentYear + 1}-03-31`),
        isCurrent: true,
      },
    });
  }

  const gradingCount = await db.gradingRule.count();
  if (gradingCount === 0) {
    await db.gradingRule.createMany({
      data: [
        { schoolId: defaultSchool.id, grade: "A+", minPercent: 90, maxPercent: 100, sortOrder: 1 },
        { schoolId: defaultSchool.id, grade: "A", minPercent: 80, maxPercent: 89.99, sortOrder: 2 },
        { schoolId: defaultSchool.id, grade: "B+", minPercent: 70, maxPercent: 79.99, sortOrder: 3 },
        { schoolId: defaultSchool.id, grade: "B", minPercent: 60, maxPercent: 69.99, sortOrder: 4 },
        { schoolId: defaultSchool.id, grade: "C", minPercent: 50, maxPercent: 59.99, sortOrder: 5 },
        { schoolId: defaultSchool.id, grade: "D", minPercent: 40, maxPercent: 49.99, sortOrder: 6 },
        { schoolId: defaultSchool.id, grade: "F", minPercent: 0, maxPercent: 39.99, sortOrder: 7 },
      ],
    });
  }

  const feeCategoryCount = await db.feeCategory.count();
  if (feeCategoryCount === 0) {
    await db.feeCategory.createMany({
      data: [
        { schoolId: defaultSchool.id, name: "Admission Fee", sortOrder: 1 },
        { schoolId: defaultSchool.id, name: "Tuition Fee", sortOrder: 2 },
        { schoolId: defaultSchool.id, name: "Annual Fee", sortOrder: 3 },
        { schoolId: defaultSchool.id, name: "Examination Fee", sortOrder: 4 },
        { schoolId: defaultSchool.id, name: "Transport Fee", sortOrder: 5 },
        { schoolId: defaultSchool.id, name: "Computer Fee", sortOrder: 6 },
        { schoolId: defaultSchool.id, name: "Library Fee", sortOrder: 7 },
        { schoolId: defaultSchool.id, name: "Sports Fee", sortOrder: 8 },
        { schoolId: defaultSchool.id, name: "Other Fee", sortOrder: 9 },
      ],
    });
  }

  // Backfill legacy unassigned school users to the default school so login works cleanly
  await db.user.updateMany({
    where: { schoolId: null, role: { not: "CREATOR" }, deletedAt: null },
    data: { schoolId: defaultSchool.id },
  });

}

const CREATOR_AUDIT_ACTIONS = [
  "CREATOR_ENTER_SCHOOL",
  "CREATOR_EXIT_SCHOOL",
  "SYSTEM_SETTINGS_UPDATED",
  "SCHOOL_CREATED",
  "SCHOOL_UPDATED",
  "SCHOOL_SUSPENDED",
  "SCHOOL_REACTIVATED",
  "SCHOOL_ARCHIVED",
  "SCHOOL_ASSET_UPLOADED",
  "SUPER_ADMIN_CREATED",
  "SUPER_ADMIN_PASSWORD_RESET",
  "SUPER_ADMIN_LOCKED",
  "SUPER_ADMIN_UNLOCKED",
  "SUPER_ADMIN_FORCE_LOGOUT",
  "SUPER_ADMIN_SCHOOL_REASSIGNED",
  "FEATURE_TOGGLED",
  "PLAN_APPLIED",
  "LIMITS_UPDATED",
  "SCHOOL_LIMITS_UPDATED",
  "BACKUP_CREATED",
  "DATABASE_RESTORED",
  "USER_FORCE_LOGOUT",
  "SCHOOL_FORCE_LOGOUT",
];

/**
 * Ensures CreatorAccount, CreatorSession, and CreatorAuditLog tables exist in SQLite
 * even when opening an older packaged production DB or restored .db backup.
 */
export async function ensureCreatorSeparationTables(db = getPrismaClient()): Promise<void> {

  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CreatorAccount" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "username" TEXT NOT NULL,
      "email" TEXT NOT NULL,
      "passwordHash" TEXT NOT NULL,
      "fullName" TEXT NOT NULL,
      "isActive" BOOLEAN NOT NULL DEFAULT true,
      "lastLoginAt" DATETIME,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "deletedAt" DATETIME
    );
  `);
  await db.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "CreatorAccount_username_key" ON "CreatorAccount"("username");`);
  await db.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "CreatorAccount_email_key" ON "CreatorAccount"("email");`);

  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CreatorSession" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "creatorId" TEXT NOT NULL,
      "token" TEXT NOT NULL,
      "device" TEXT,
      "ipAddress" TEXT,
      "lastActiveAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "expiresAt" DATETIME NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "CreatorSession_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "CreatorAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await db.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "CreatorSession_token_key" ON "CreatorSession"("token");`);
  await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "CreatorSession_token_idx" ON "CreatorSession"("token");`);
  await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "CreatorSession_creatorId_idx" ON "CreatorSession"("creatorId");`);

  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CreatorAuditLog" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "creatorId" TEXT,
      "schoolId" TEXT,
      "action" TEXT NOT NULL,
      "entity" TEXT,
      "entityId" TEXT,
      "details" TEXT,
      "ipAddress" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "CreatorAuditLog_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "CreatorAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "CreatorAuditLog_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School" ("id") ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);
  await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "CreatorAuditLog_creatorId_idx" ON "CreatorAuditLog"("creatorId");`);
  await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "CreatorAuditLog_schoolId_idx" ON "CreatorAuditLog"("schoolId");`);
  await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "CreatorAuditLog_action_idx" ON "CreatorAuditLog"("action");`);
  await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "CreatorAuditLog_createdAt_idx" ON "CreatorAuditLog"("createdAt");`);
}

/**
 * Idempotently moves any legacy Creator accounts, sessions, and Creator audit logs
 * out of the school User/Session/AuditLog tables into CreatorAccount/CreatorSession/CreatorAuditLog.
 */
export async function migrateLegacyCreatorData(db = getPrismaClient()): Promise<void> {

  const legacyCreators = await db.user.findMany({
    where: { role: "CREATOR" },
  });

  if (legacyCreators.length > 0) {
    const legacyCreatorIds = legacyCreators.map((c) => c.id);

    await db.$transaction(async (tx) => {
      for (const lc of legacyCreators) {
        await tx.creatorAccount.upsert({
          where: { id: lc.id },
          update: {
            username: lc.username,
            email: lc.email,
            passwordHash: lc.passwordHash,
            fullName: lc.fullName,
            isActive: lc.isActive,
            lastLoginAt: lc.lastLoginAt,
            deletedAt: lc.deletedAt,
          },
          create: {
            id: lc.id,
            username: lc.username,
            email: lc.email,
            passwordHash: lc.passwordHash,
            fullName: lc.fullName,
            isActive: lc.isActive,
            lastLoginAt: lc.lastLoginAt,
            createdAt: lc.createdAt,
            updatedAt: lc.updatedAt,
            deletedAt: lc.deletedAt,
          },
        });
      }

      const legacySessions = await tx.session.findMany({
        where: { userId: { in: legacyCreatorIds } },
      });
      if (legacySessions.length > 0) {
        for (const s of legacySessions) {
          await tx.creatorSession.upsert({
            where: { token: s.token },
            update: {
              creatorId: s.userId,
              device: s.device,
              ipAddress: s.ipAddress,
              lastActiveAt: s.lastActiveAt,
              expiresAt: s.expiresAt,
            },
            create: {
              id: s.id,
              creatorId: s.userId,
              token: s.token,
              device: s.device,
              ipAddress: s.ipAddress,
              lastActiveAt: s.lastActiveAt,
              expiresAt: s.expiresAt,
              createdAt: s.createdAt,
            },
          });
        }
        await tx.session.deleteMany({
          where: { userId: { in: legacyCreatorIds } },
        });
      }

      const legacyAudits = await tx.auditLog.findMany({
        where: {
          OR: [
            { userId: { in: legacyCreatorIds } },
            { userId: null, action: { in: CREATOR_AUDIT_ACTIONS } },
          ],
        },
      });
      if (legacyAudits.length > 0) {
        for (const a of legacyAudits) {
          const validCreatorId = a.userId && legacyCreatorIds.includes(a.userId) ? a.userId : null;
          await tx.creatorAuditLog.upsert({
            where: { id: a.id },
            update: {},
            create: {
              id: a.id,
              creatorId: validCreatorId,
              schoolId: a.schoolId,
              action: a.action,
              entity: a.entity,
              entityId: a.entityId,
              details: a.details,
              ipAddress: a.ipAddress,
              createdAt: a.createdAt,
            },
          });
        }
        await tx.auditLog.deleteMany({
          where: { id: { in: legacyAudits.map((a) => a.id) } },
        });
      }

      // Clear any stray FK references before deleting legacy CREATOR user rows
      await tx.feePayment.updateMany({
        where: { collectedById: { in: legacyCreatorIds } },
        data: { collectedById: null },
      });
      await tx.salaryPayment.updateMany({
        where: { paidById: { in: legacyCreatorIds } },
        data: { paidById: null },
      });
      await tx.expense.updateMany({
        where: { recordedById: { in: legacyCreatorIds } },
        data: { recordedById: null },
      });
      await tx.notification.deleteMany({
        where: { userId: { in: legacyCreatorIds } },
      });

      await tx.user.deleteMany({
        where: { id: { in: legacyCreatorIds } },
      });
    });
  } else {
    // Also clean up any orphaned creator-only audit logs with userId=null still sitting in AuditLog
    const orphanCreatorAudits = await db.auditLog.findMany({
      where: { userId: null, action: { in: CREATOR_AUDIT_ACTIONS } },
    });
    if (orphanCreatorAudits.length > 0) {
      await db.$transaction(async (tx) => {
        for (const a of orphanCreatorAudits) {
          await tx.creatorAuditLog.upsert({
            where: { id: a.id },
            update: {},
            create: {
              id: a.id,
              creatorId: null,
              schoolId: a.schoolId,
              action: a.action,
              entity: a.entity,
              entityId: a.entityId,
              details: a.details,
              ipAddress: a.ipAddress,
              createdAt: a.createdAt,
            },
          });
        }
        await tx.auditLog.deleteMany({
          where: { id: { in: orphanCreatorAudits.map((a) => a.id) } },
        });
      });
    }
  }
}

// VACUUM INTO takes a consistent snapshot, including committed WAL pages.
export async function snapshotDatabase(destination: string): Promise<void> {
  await getPrismaClient().$executeRaw`VACUUM INTO ${path.resolve(destination).replace(/\\/g, '/')}`;
}


/**
 * Validates a SQLite backup file header without touching the live database.
 */
export function validateSqliteBackupFile(backupPath: string): void {
  if (!backupPath || !fs.existsSync(backupPath)) {
    throw new Error("Selected backup file does not exist on disk.");
  }
  const stat = fs.statSync(backupPath);
  if (!stat.isFile() || stat.size < 16) {
    throw new Error("Selected file is not a valid SQLite database backup.");
  }
  const fd = fs.openSync(backupPath, "r");
  try {
    const header = Buffer.alloc(16);
    fs.readSync(fd, header, 0, 16, 0);
    if (header.toString("utf8") !== "SQLite format 3\0") {
      throw new Error("Selected file is not a valid SQLite database backup.");
    }
  } finally {
    fs.closeSync(fd);
  }
}

// Use a dedicated connection so ATTACH lasts only for this restore. Import
// through SQLite's journal rather than renaming a file open in Electron.
type Scope = { schoolId: string; exporting: boolean };

// Only identifiers from Prisma metadata enter SQL. Bind school IDs as values.
function schoolFilter(model: typeof Prisma.dmmf.datamodel.models[number], source: 'main' | 'snapshot', exporting: boolean) {
  switch (model.name) {
    case 'School': return exporting ? 'id = ?' : null;
    case 'SchoolFeature': return exporting ? 'schoolId = ?' : null;
    case 'CreatorAuditLog':
    case 'CreatorAccount':
    case 'CreatorSession':
    case 'Session': return null;
    case 'SystemConfig': return "key IN ('school_doc_categories:' || ?1, 'school_doc_meta:' || ?1)";
    case 'FeeStructureItem': return 'feeStructureId IN (SELECT id FROM ' + source + '.FeeStructure WHERE schoolId = ?)';
    case 'FeeCategory': return exporting ? '(schoolId = ? OR schoolId IS NULL)' : 'schoolId = ?';
    default:
      if (!model.fields.some(f => f.name === 'schoolId')) throw new Error('Unknown school scope for ' + model.name);
      return 'schoolId = ?';
  }
}

export async function createSchoolSnapshot(destination: string, schoolId: string) {
  fs.copyFileSync(getTemplatePath(), destination, fs.constants.COPYFILE_EXCL);
  await installSnapshot(destination, getDatabasePath(), { schoolId, exporting: true });
}

async function installSnapshot(live: string, staged: string, scope?: Scope) {
  const target = new PrismaClient({ datasources: { db: { url: 'file:' + live.replace(/\\/g, '/') } } });
  try {
    await target.$transaction(async tx => {
      await tx.$executeRaw`ATTACH DATABASE ${staged.replace(/\\/g, '/')} AS snapshot`;
      await tx.$executeRawUnsafe('PRAGMA defer_foreign_keys = ON');
      // All identifiers come from the installed Prisma schema.
      const models = Prisma.dmmf.datamodel.models;
      const params = scope ? [scope.schoolId] : [];
      if (scope && !scope.exporting) {
        // The school row also holds licensing and feature controls. Keep the
        // current installation's controls and restore only school-owned fields.
        const fields = ['name', 'shortCode', 'address', 'city', 'state', 'pincode', 'phone',
          'email', 'website', 'board', 'affiliationNumber', 'principalName', 'logoPath',
          'faviconPath', 'signaturePath', 'stampPath', 'primaryColor', 'secondaryColor',
          'reportHeader', 'reportFooter', 'updatedAt'].join(', ');
        const count = await tx.$executeRawUnsafe(
          'UPDATE main.School SET (' + fields + ') = (SELECT ' + fields +
          ' FROM snapshot.School WHERE id = ?) WHERE id = ?', scope.schoolId, scope.schoolId
        );
        if (count !== 1) throw new Error('School not found.');
        await tx.session.deleteMany({ where: { user: { schoolId: scope.schoolId } } });
      }
      if (!scope?.exporting) {
        for (const model of [...models].reverse()) {
          const filter = scope ? schoolFilter(model, 'main', false) : '';
          if (filter === null) continue;
          await tx.$executeRawUnsafe('DELETE FROM main."' + model.name + '"' + (filter ? ' WHERE ' + filter : ''), ...params);
        }
      }
      for (const model of models) {
        const filter = scope ? schoolFilter(model, 'snapshot', scope.exporting) : '';
        if (filter === null) continue;
        const columns = model.fields.filter(f => f.kind !== 'object').map(f => '"' + f.name + '"').join(', ');
        await tx.$executeRawUnsafe(
          `INSERT INTO main."${model.name}" (${columns}) SELECT ${columns} FROM snapshot."${model.name}"` +
            (filter ? ' WHERE ' + filter : ''), ...params
        );
      }
      if (scope?.exporting) {
        if (!await tx.school.count()) throw new Error('School not found.');
        await tx.systemConfig.create({ data: { key: 'backup_school_id', value: scope.schoolId } });
      }
      const broken = await tx.$queryRawUnsafe<unknown[]>('PRAGMA main.foreign_key_check');
      if (broken.length) throw new Error('Backup contains broken record references.');
    }, { maxWait: 10000, timeout: 120000 });
  } finally {
    await target.$disconnect();
  }
}

// Validate and migrate a private copy before changing any current records.
export async function replaceDatabaseFromBackup(
  backupPath: string,
  prepare?: (db: PrismaClient, createdFiles: string[]) => Promise<void>,
  schoolId?: string
): Promise<void> {
  validateSqliteBackupFile(backupPath);
  const live = getDatabasePath();
  if (path.relative(fs.realpathSync(live), fs.realpathSync(backupPath)) === '') {
    throw new Error('Cannot restore directly from the active live database file.');
  }
  if (['-wal', '-journal'].some(suffix => fs.existsSync(backupPath + suffix) && fs.statSync(backupPath + suffix).size)) {
    throw new Error('Select a standalone backup created by CKCA, not an open database.');
  }

  const dir = fs.mkdtempSync(path.join(path.dirname(live), 'ckca-restore-'));
  const staged = path.join(dir, 'candidate.db');
  const createdFiles: string[] = [];
  let installed = false;
  try {
    fs.copyFileSync(backupPath, staged);
    const db = new PrismaClient({ datasources: { db: { url: 'file:' + staged.replace(/\\/g, '/') } } });
    try {
      const check = await db.$queryRawUnsafe<Array<{ integrity_check: string }>>('PRAGMA integrity_check');
      if (check.length !== 1 || check[0].integrity_check !== 'ok') throw new Error('Damaged SQLite backup.');
      await ensureCreatorSeparationTables(db);
      const columns = await db.$queryRawUnsafe<Array<{ tbl: string; col: string }>>(
        "SELECT m.name AS tbl, p.name AS col FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table'"
      );
      const available = new Set(columns.map(c => c.tbl + '.' + c.col));
      for (const model of Prisma.dmmf.datamodel.models) {
        for (const field of model.fields) {
          if (field.kind === 'object') continue;
          const key = model.name + '.' + field.name;
          if (!available.has(key)) throw new Error('Incompatible CKCA backup. Missing ' + key);
        }
      }
      if (prepare) await prepare(db, createdFiles);
      const scope = await db.systemConfig.findUnique({ where: { key: 'backup_school_id' } });
      if (!schoolId && scope) throw new Error('Use the matching school’s Backup & Restore page for a school backup.');
      if (schoolId) {
        const current = await getPrismaClient().school.findUniqueOrThrow({ where: { id: schoolId } });
        const source = await db.school.findUnique({ where: { id: schoolId } });
        if (!source || source.code !== current.code || await db.school.count() !== 1 || (scope && scope.value !== schoolId)) {
          throw new Error('Select a single-school backup matching this school. Full system backups require the Creator console.');
        }
        if (await db.user.count({ where: { role: 'CREATOR' } })) throw new Error('Legacy Creator accounts require a Creator restore.');
        const settings = await getPrismaClient().schoolSetting.findFirst({ where: { schoolId } });
        await db.schoolSetting.updateMany({ where: { schoolId }, data: { backupLocation: settings?.backupLocation ?? null } });
      } else {
        await migrateLegacyCreatorData(db);
      }

      // A restore must not revive login tokens or redirect folder sync to a
      // different machine's directory, where the sync would clear files.
      await db.session.deleteMany();
      await db.creatorSession.deleteMany();
      const where = { key: 'local_data_path' };
      const local = await getPrismaClient().systemConfig.findUnique({ where });
      if (local) await db.systemConfig.upsert({ where, create: local, update: { value: local.value } });
      else await db.systemConfig.deleteMany({ where });
      if (!await db.school.count()) throw new Error('The backup contains no schools.');
      const broken = await db.$queryRawUnsafe<unknown[]>('PRAGMA foreign_key_check');
      if (broken.length) throw new Error('Backup contains broken record references.');
    } finally {
      await db.$disconnect();
    }

    await installSnapshot(live, staged, schoolId ? { schoolId, exporting: false } : undefined);
    installed = true;
  } finally {
    if (!installed) {
      for (const file of createdFiles) {
        try { fs.unlinkSync(file); } catch (err) { console.warn('Restore cleanup failed', err); }
      }
    }
    try { fs.rmSync(dir, { recursive: true, force: true }); }
    catch (err) { console.warn('Temporary restore folder cleanup failed', err); }
  }
}
