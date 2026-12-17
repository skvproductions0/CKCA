import fs from 'fs';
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

export async function sanitizeSandboxDb(dbPath: string) {
  const prisma = openSandboxPrisma(dbPath);
  try {
    await prisma.systemConfig.deleteMany({ where: { key: 'local_data_path' } });
    await prisma.schoolSetting.updateMany({ data: { backupLocation: null, autoBackupEnabled: false } });
  } finally {
    await prisma.$disconnect();
  }
}

export async function launchTestElectron(ctx: SandboxContext): Promise<{
  app: ElectronApplication;
  page: Page;
  pageErrors: string[];
}> {
  await sanitizeSandboxDb(ctx.dbPath);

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
    args: [CKCA_ROOT],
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
  await page.getByPlaceholder('Enter password').fill('admin123');
  await page.getByRole('button', { name: 'Sign In to School' }).click();
  await expect(page.getByRole('heading', { name: 'Admin Dashboard' })).toBeVisible();
}
