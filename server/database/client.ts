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

  // Backfill legacy unassigned non-Creator users to the default school so login works cleanly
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

  // Ensure default Creator account exists
  const creatorExists = await db.user.findFirst({
    where: {
      OR: [
        { role: "CREATOR" },
        { username: "creator" },
        { email: "creator@ckcareeracademy.com" },
      ],
      deletedAt: null,
    },
  });
  if (!creatorExists) {
    const creatorPasswordHash = await bcrypt.hash("Creator@2026!", 12);
    await db.user.create({
      data: {
        username: "creator",
        email: "creator@ckcareeracademy.com",
        passwordHash: creatorPasswordHash,
        fullName: "System Creator & Owner",
        role: "CREATOR",
        isActive: true,
      },
    });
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
}
