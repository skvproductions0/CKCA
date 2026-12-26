import fs from 'fs';
import bcrypt from 'bcryptjs';

export const TEST_ADMIN = 'Test-admin-041!';
export const TEST_CREATOR = 'Test-creator-045!';
import path from 'path';
import { _electron as electron, ElectronApplication, Page, expect } from '@playwright/test';
import { PrismaClient } from '@prisma/client';

export interface SandboxContext {
  sandboxDir: string;
  dbPath: string;
  dataDir: string;
  fixturesDir: string;
  samplePhotoPath: string;
  samplePdfPath: string;
}

const CKCA_ROOT = path.resolve(__dirname, '../..');

export function prepareSandbox(name: string): SandboxContext {
  const sandboxDir = path.join(CKCA_ROOT, '.test-sandbox', name);
  fs.rmSync(sandboxDir, { recursive: true, force: true });

  const dbDir = path.join(sandboxDir, 'prisma');
  const dataDir = path.join(sandboxDir, 'data');
  const fixturesDir = path.join(sandboxDir, 'fixtures');

  fs.mkdirSync(dbDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'local-data'), { recursive: true });
  fs.mkdirSync(fixturesDir, { recursive: true });

  const sourceDb = path.join(CKCA_ROOT, 'prisma', 'dev.db');
  const dbPath = path.join(dbDir, 'dev.db');
  fs.copyFileSync(sourceDb, dbPath);

  // Copy existing uploads so existing records render cleanly if present
  const sourceUploads = path.join(CKCA_ROOT, 'uploads');
  if (fs.existsSync(sourceUploads)) {
    fs.cpSync(sourceUploads, path.join(dataDir, 'uploads'), { recursive: true });
  }

  // Valid 1x1 PNG & valid minimal PDF fixtures
  const samplePhotoPath = path.join(fixturesDir, 'student-photo.png');
  fs.writeFileSync(
    samplePhotoPath,
    Buffer.from(
      '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
      'hex'
    )
  );

  const samplePdfPath = path.join(fixturesDir, 'student-doc.pdf');
  fs.writeFileSync(
    samplePdfPath,
    Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8')
  );

  return { sandboxDir, dbPath, dataDir, fixturesDir, samplePhotoPath, samplePdfPath };
}

export function openSandboxPrisma(dbPath: string): PrismaClient {
  const normalized = dbPath.replace(/\\/g, '/');
  return new PrismaClient({
    datasources: { db: { url: `file:${normalized}` } },
  });
}

export async function sanitizeSandboxDb(dbPath: string, dataDir?: string) {
  const prisma = openSandboxPrisma(dbPath);
  try {
    await prisma.systemConfig.deleteMany({ where: { key: 'local_data_path' } });
    await prisma.systemConfig.upsert({ where: { key: 'daily_backup_enabled' }, update: { value: 'false' }, create: { key: 'daily_backup_enabled', value: 'false' } });
    await prisma.user.updateMany({ where: { username: 'admin' }, data: { passwordHash: await bcrypt.hash(TEST_ADMIN, 4), forcePasswordChange: false } });
    await prisma.creatorAccount.updateMany({ where: { username: 'creator' }, data: { passwordHash: await bcrypt.hash(TEST_CREATOR, 4) } });
    await prisma.schoolSetting.updateMany({ data: { backupLocation: null, autoBackupEnabled: false } });

    // Rebase copied upload paths into this isolated sandbox's uploads folder
    // so strict backup path isolation verifies sandbox files instead of the repo uploads dir.
    if (dataDir) {
      const srcUploads = path.join(CKCA_ROOT, 'uploads');
      const dstUploads = path.join(dataDir, 'uploads');
      const rebase = (p: string | null) => {
        if (!p || p.startsWith('data:') || /^https?:/i.test(p)) return undefined;
        const normP = path.resolve(p);
        if (normP.toLowerCase().startsWith(srcUploads.toLowerCase() + path.sep)) {
          const target = path.join(dstUploads, normP.slice(srcUploads.length + 1));
          return fs.existsSync(target) ? target : null;
        }
        return fs.existsSync(normP) ? undefined : null;
      };

      for (const s of await prisma.student.findMany({ select: { id: true, photoPath: true } })) {
        const next = rebase(s.photoPath);
        if (next !== undefined) await prisma.student.update({ where: { id: s.id }, data: { photoPath: next } });
      }
      for (const t of await prisma.teacher.findMany({ select: { id: true, photoPath: true } })) {
        const next = rebase(t.photoPath);
        if (next !== undefined) await prisma.teacher.update({ where: { id: t.id }, data: { photoPath: next } });
      }
      for (const a of await prisma.admission.findMany({ select: { id: true, photoPath: true } })) {
        const next = rebase(a.photoPath);
        if (next !== undefined) await prisma.admission.update({ where: { id: a.id }, data: { photoPath: next } });
      }
      for (const d of await prisma.document.findMany({ select: { id: true, filePath: true } })) {
        const next = rebase(d.filePath);
        if (next === null) await prisma.document.delete({ where: { id: d.id } });
        else if (next !== undefined) await prisma.document.update({ where: { id: d.id }, data: { filePath: next } });
      }
      for (const sc of await prisma.school.findMany({ select: { id: true, logoPath: true, faviconPath: true, signaturePath: true, stampPath: true } })) {
        const data: Record<string, string | null> = {};
        const l = rebase(sc.logoPath); if (l !== undefined) data.logoPath = l;
        const f = rebase(sc.faviconPath); if (f !== undefined) data.faviconPath = f;
        const sg = rebase(sc.signaturePath); if (sg !== undefined) data.signaturePath = sg;
        const st = rebase(sc.stampPath); if (st !== undefined) data.stampPath = st;
        if (Object.keys(data).length > 0) await prisma.school.update({ where: { id: sc.id }, data });
      }
      for (const ss of await prisma.schoolSetting.findMany({ select: { id: true, logoPath: true } })) {
        const next = rebase(ss.logoPath);
        if (next !== undefined) await prisma.schoolSetting.update({ where: { id: ss.id }, data: { logoPath: next } });
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

export async function launchTestElectron(ctx: SandboxContext): Promise<{
  app: ElectronApplication;
  page: Page;
  pageErrors: string[];
}> {
  await sanitizeSandboxDb(ctx.dbPath, ctx.dataDir);

  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') {
      env[k] = v;
    }
  }
  env.NODE_ENV = 'production';
  env.CKCA_TEST_DB_PATH = ctx.dbPath;
  env.CKCA_TEST_DATA_DIR = ctx.dataDir;

  const electronApp = await electron.launch({
    args: ['--user-data-dir=' + path.join(ctx.sandboxDir, 'profile'), CKCA_ROOT],
    cwd: CKCA_ROOT,
    env,
  });

  const page = await electronApp.firstWindow();
  await page.waitForLoadState('domcontentloaded');

  const pageErrors: string[] = [];
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  return { app: electronApp, page, pageErrors };
}

export async function loginAsAdmin(page: Page) {
  await expect(page.getByPlaceholder('Enter username')).toBeVisible();
  await page.getByPlaceholder('e.g. CKCA01').fill('CKCA01');
  await page.getByPlaceholder('Enter username').fill('admin');
  await page.getByPlaceholder('Enter password').fill(TEST_ADMIN);
  await page.getByRole('button', { name: 'Sign In to School' }).click();
  await expect(page.getByRole('heading', { name: 'Admin Dashboard' })).toBeVisible();
}
