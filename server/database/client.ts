import { PrismaClient } from "@prisma/client";
import path from "path";
import { app } from "electron";
import fs from "fs";
import bcrypt from "bcryptjs";

let prisma: PrismaClient | null = null;

export function isDevelopment(): boolean {
  if (process.env.NODE_ENV === "development") return true;
  if (!app || typeof app.isPackaged === "undefined") return true;
  return !app.isPackaged;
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

    const dirPrisma = path.resolve(__dirname, "..", "..", "prisma", "dev.db");
    if (fs.existsSync(dirPrisma)) return dirPrisma;

    return ckcaPrisma;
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
    const candidates = [
      legacyProgramDataDb,
      process.resourcesPath ? path.join(process.resourcesPath, "prisma", "dev.db") : "",
      path.resolve(__dirname, "..", "..", "prisma", "dev.db"),
      path.resolve(__dirname, "..", "..", "..", "prisma", "dev.db"),
    ].filter(Boolean);

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        try {
          fs.copyFileSync(candidate, prodDb);
          break;
        } catch {}
      }
    }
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

  // Ensure default Admin account exists on fresh DB
  const adminExists = await db.user.findFirst({
    where: {
      OR: [
        { schoolId: defaultSchool.id },
        { username: "admin" },
        { email: "admin@school.edu" },
      ],
      deletedAt: null,
    },
  });
  if (!adminExists) {
    const adminPasswordHash = await bcrypt.hash("admin123", 12);
    await db.user.create({
      data: {
        schoolId: defaultSchool.id,
        username: "admin",
        email: "admin@school.edu",
        passwordHash: adminPasswordHash,
        fullName: "Super Admin",
        role: "SUPER_ADMIN",
        isActive: true,
      },
    });
  }

  // Ensure default Creator account exists in the dedicated CreatorAccount table (never in User)
  const creatorExists = await db.creatorAccount.findFirst({
    where: {
      OR: [
        { username: "creator" },
        { email: "creator@ckcareeracademy.com" },
      ],
      deletedAt: null,
    },
  });
  if (!creatorExists) {
    const creatorPasswordHash = await bcrypt.hash("Creator@2026!", 12);
    await db.creatorAccount.create({
      data: {
        username: "creator",
        email: "creator@ckcareeracademy.com",
        passwordHash: creatorPasswordHash,
        fullName: "System Creator & Owner",
        isActive: true,
      },
    });
  }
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
export async function ensureCreatorSeparationTables(): Promise<void> {
  const db = getPrismaClient();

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
export async function migrateLegacyCreatorData(): Promise<void> {
  const db = getPrismaClient();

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

/**
 * Flushes SQLite WAL changes into the main database file so file-copy backups are complete.
 */
export async function checkpointDatabaseWal(): Promise<void> {
  try {
    const db = getPrismaClient();
    await db.$executeRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE);");
  } catch {
    // Non-fatal if DB is not in WAL mode or not yet connected
  }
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

/**
 * Safely replaces the active SQLite database file from a backup:
 * disconnects Prisma, clears stale WAL/SHM/journal sidecars, copies the backup, and reconnects.
 */
export async function replaceDatabaseFromBackup(backupPath: string): Promise<void> {
  validateSqliteBackupFile(backupPath);

  const dbPath = getDatabasePath();
  if (path.resolve(backupPath) === path.resolve(dbPath)) {
    throw new Error("Cannot restore directly from the active live database file.");
  }

  await disconnectDatabase();

  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const sidecar = `${dbPath}${suffix}`;
    if (fs.existsSync(sidecar)) {
      try {
        fs.unlinkSync(sidecar);
      } catch {
        // Ignore if already removed
      }
    }
  }

  const dbDir = path.dirname(dbPath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }

  fs.copyFileSync(backupPath, dbPath);
  await getPrismaClient().$connect();
  await ensureCreatorSeparationTables();
  await migrateLegacyCreatorData();
}
