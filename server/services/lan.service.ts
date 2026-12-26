import http from 'http';
import os from 'os';
import crypto from 'crypto';
import express, { Request, Response, NextFunction } from 'express';
import { getPrismaClient } from '../database/client';
import {
  login,
  logout,
  verifyActiveSessionToken,
  hasPermission,
  createAuditLog,
  createCreatorAuditLog,
} from './auth.service';
import type { UserPermissionsMap } from '../../shared/permissions';

interface LanSession {
  token: string;
  userId: string;
  username: string;
  fullName: string;
  role: string;
  schoolId: string;
  permissions: UserPermissionsMap;
  createdAt: number;
}

export interface LanServerStatus {
  running: boolean;
  port: number | null;
  urls: string[];
  activeClients: number;
  startedAt: string | null;
  firewallNote: string;
}

let server: http.Server | null = null;
let currentPort: number | null = null;
let startedAt: string | null = null;
const lanSessions = new Map<string, LanSession>();

function getLocalIpv4Urls(port: number): string[] {
  const urls: string[] = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const iface of list || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        urls.push(`http://${iface.address}:${port}`);
      }
    }
  }
  if (urls.length === 0) {
    urls.push(`http://127.0.0.1:${port}`);
  }
  return urls;
}

export function getLanServerStatus(): LanServerStatus {
  return {
    running: Boolean(server && server.listening),
    port: currentPort,
    urls: server && server.listening && currentPort ? getLocalIpv4Urls(currentPort) : [],
    activeClients: lanSessions.size,
    startedAt,
    firewallNote:
      'Allow TCP port on Windows Firewall (Private Network only) if other computers/phones on school Wi-Fi cannot connect.',
  };
}

function extractToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice('Bearer '.length).trim() || null;
  }
  return null;
}

function buildLanPortalHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>CKCA Offline LAN Companion</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Arial, sans-serif; background: #0f172a; color: #e2e8f0; }
    .wrap { max-width: 960px; margin: 0 auto; padding: 20px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 20px; margin-bottom: 16px; }
    h1 { margin: 0 0 6px; font-size: 20px; }
    h2 { margin: 0 0 10px; font-size: 16px; }
    p { margin: 4px 0; color: #94a3b8; font-size: 13px; }
    input, button { padding: 10px 12px; border-radius: 9px; border: 1px solid #475569; font-size: 14px; }
    input { background: #0f172a; color: #f8fafc; width: 100%; margin-bottom: 10px; }
    button { background: #6366f1; color: #fff; border: none; font-weight: 600; cursor: pointer; }
    button.sec { background: #334155; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
    .kpi { background: #0f172a; border: 1px solid #334155; border-radius: 10px; padding: 12px; }
    .kpi .v { font-size: 22px; font-weight: 700; color: #fff; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border-bottom: 1px solid #334155; padding: 8px; text-align: left; }
    th { color: #94a3b8; font-weight: 600; }
    .row { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    .err { color: #fb7185; font-size: 13px; margin-top: 6px; }
    .hide { display: none; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card row">
      <div>
        <h1>CKCA Offline LAN Portal</h1>
        <p>Read-only local network access — no internet required</p>
      </div>
      <button id="logoutBtn" class="sec hide">Sign Out</button>
    </div>

    <div id="loginBox" class="card" style="max-width:420px;margin:30px auto;">
      <h2>Staff Sign In</h2>
      <p style="margin-bottom:12px;">Use your school code and staff account.</p>
      <form id="loginForm">
        <input id="schoolCode" placeholder="School Code (e.g. CKCA01)" value="CKCA01" required />
        <input id="username" placeholder="Username" required />
        <input id="password" type="password" placeholder="Password" required />
        <button type="submit" style="width:100%;">Sign In</button>
        <div id="loginErr" class="err"></div>
      </form>
    </div>

    <div id="appBox" class="hide">
      <div class="card">
        <div class="row" style="margin-bottom:10px;">
          <h2 id="welcomeText">School Summary</h2>
          <button class="sec" onclick="loadData()">Refresh</button>
        </div>
        <div class="grid" id="kpis"></div>
      </div>

      <div class="card">
        <div class="row" style="margin-bottom:10px;">
          <h2>Students Directory</h2>
          <input id="searchBox" placeholder="Search name or admission no..." style="max-width:260px;margin:0;" oninput="loadStudents()" />
        </div>
        <div style="overflow-x:auto;">
          <table>
            <thead><tr><th>Adm No</th><th>Name</th><th>Class</th><th>Status</th></tr></thead>
            <tbody id="studentsBody"></tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
  <script>
    let token = sessionStorage.getItem('ckca_lan_token') || '';
    function esc(s) {
      return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }
    async function api(url, opts = {}) {
      const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
      if (token) headers.Authorization = 'Bearer ' + token;
      const res = await fetch(url, { ...opts, headers });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Request failed');
      return data;
    }
    function setAuth(on) {
      document.getElementById('loginBox').classList.toggle('hide', on);
      document.getElementById('appBox').classList.toggle('hide', !on);
      document.getElementById('logoutBtn').classList.toggle('hide', !on);
    }
    document.getElementById('loginForm').onsubmit = async (e) => {
      e.preventDefault();
      document.getElementById('loginErr').textContent = '';
      try {
        const res = await api('/api/login', {
          method: 'POST',
          body: JSON.stringify({
            schoolCode: document.getElementById('schoolCode').value,
            username: document.getElementById('username').value,
            password: document.getElementById('password').value,
          }),
        });
        token = res.token;
        sessionStorage.setItem('ckca_lan_token', token);
        document.getElementById('welcomeText').textContent = res.user.fullName + ' (' + res.user.role + ')';
        setAuth(true);
        await loadData();
      } catch (err) {
        document.getElementById('loginErr').textContent = err.message;
      }
    };
    document.getElementById('logoutBtn').onclick = async () => {
      try { await api('/api/logout', { method: 'POST' }); } catch {}
      token = '';
      sessionStorage.removeItem('ckca_lan_token');
      setAuth(false);
    };
    async function loadData() {
      try {
        const sum = await api('/api/summary');
        document.getElementById('kpis').innerHTML =
          '<div class="kpi"><p>Students</p><div class="v">' + esc(sum.students) + '</div></div>' +
          '<div class="kpi"><p>Teachers</p><div class="v">' + esc(sum.teachers) + '</div></div>' +
          '<div class="kpi"><p>Classes</p><div class="v">' + esc(sum.classes) + '</div></div>' +
          '<div class="kpi"><p>Documents</p><div class="v">' + esc(sum.documents) + '</div></div>';
        await loadStudents();
      } catch {
        setAuth(false);
      }
    }
    async function loadStudents() {
      const q = encodeURIComponent(document.getElementById('searchBox').value || '');
      try {
        const res = await api('/api/students?search=' + q + '&limit=50');
        document.getElementById('studentsBody').innerHTML = res.students.map(s =>
          '<tr><td>' + esc(s.admissionNumber) + '</td><td>' + esc(s.name) + '</td><td>' + esc(s.className || '-') + '</td><td>' + esc(s.status) + '</td></tr>'
        ).join('') || '<tr><td colspan="4" style="color:#94a3b8">No students found</td></tr>';
      } catch (err) {
        document.getElementById('studentsBody').innerHTML = '<tr><td colspan="4" class="err">' + esc(err.message) + '</td></tr>';
      }
    }
    if (token) { setAuth(true); loadData(); }
  </script>
</body>
</html>`;
}

export async function startLanServer(
  port = 4747,
  options: { userId?: string | null; isCreator?: boolean; schoolId?: string } = {}
): Promise<LanServerStatus> {
  if (server && server.listening) {
    return getLanServerStatus();
  }
  const numericPort = Number(port);
  if (!Number.isInteger(numericPort) || (numericPort !== 0 && (numericPort < 1024 || numericPort > 65535))) {
    throw new Error('LAN port must be between 1024 and 65535.');
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Security headers for offline LAN portal
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  const requireLanAuth = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token = extractToken(req);
      if (!token) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const session = lanSessions.get(token);
      if (!session) {
        res.status(401).json({ error: 'Invalid or expired LAN session.' });
        return;
      }
      const live = await verifyActiveSessionToken(session.token);
      if (!live) {
        lanSessions.delete(token);
        res.status(401).json({ error: 'Session expired.' });
        return;
      }
      (req as Request & { lanSession: LanSession }).lanSession = session;
      next();
    } catch {
      res.status(401).json({ error: 'Authentication failed.' });
    }
  };

  app.get('/', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(buildLanPortalHtml());
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, mode: 'offline-lan' });
  });

  app.post('/api/login', async (req: Request, res: Response) => {
    try {
      const { username, password, schoolCode } = req.body || {};
      if (!schoolCode) {
        res.status(400).json({ error: 'School code is required for LAN access.' });
        return;
      }
      const result = await login(String(username || ''), String(password || ''), String(schoolCode || ''), {
        device: 'LAN Browser',
        ipAddress: req.ip || req.socket.remoteAddress || 'lan',
      });
      if (result.user.role === 'CREATOR' || !result.user.schoolId) {
        await logout(result.token);
        res.status(403).json({ error: 'Creator accounts cannot sign in over LAN.' });
        return;
      }
      const lanToken = crypto.randomBytes(24).toString('hex');
      lanSessions.set(lanToken, {
        token: result.token,
        userId: result.user.id,
        username: result.user.username,
        fullName: result.user.fullName,
        role: result.user.role,
        schoolId: result.user.schoolId,
        permissions: result.user.permissions,
        createdAt: Date.now(),
      });
      res.json({
        token: lanToken,
        user: {
          fullName: result.user.fullName,
          username: result.user.username,
          role: result.user.role,
        },
      });
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Login failed.' });
    }
  });

  app.post('/api/logout', async (req: Request, res: Response) => {
    const token = extractToken(req);
    if (token) {
      const s = lanSessions.get(token);
      if (s) {
        lanSessions.delete(token);
        await logout(s.token).catch(() => {});
      }
    }
    res.json({ ok: true });
  });

  app.get('/api/summary', requireLanAuth, async (req: Request, res: Response) => {
    const s = (req as Request & { lanSession: LanSession }).lanSession;
    const db = getPrismaClient();
    const [students, teachers, classes, documents] = await Promise.all([
      db.student.count({ where: { schoolId: s.schoolId, deletedAt: null } }),
      db.teacher.count({ where: { schoolId: s.schoolId, deletedAt: null } }),
      db.class.count({ where: { schoolId: s.schoolId, deletedAt: null } }),
      db.document.count({ where: { schoolId: s.schoolId, studentId: null, teacherId: null, type: { startsWith: 'SCHOOL_DOC:' } } }),
    ]);
    res.json({ students, teachers, classes, documents });
  });

  app.get('/api/students', requireLanAuth, async (req: Request, res: Response) => {
    const s = (req as Request & { lanSession: LanSession }).lanSession;
    if (!hasPermission(s.role, 'students', 'read', s.permissions)) {
      res.status(403).json({ error: 'You do not have permission to view students.' });
      return;
    }
    const q = String(req.query.search || '').trim();
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const db = getPrismaClient();
    const rows = await db.student.findMany({
      where: {
        schoolId: s.schoolId,
        deletedAt: null,
        ...(q
          ? {
              OR: [
                { name: { contains: q } },
                { admissionNumber: { contains: q } },
                { studentId: { contains: q } },
              ],
            }
          : {}),
      },
      include: { class: { select: { name: true } }, section: { select: { name: true } } },
      orderBy: { name: 'asc' },
      take: limit,
    });
    res.json({
      students: rows.map((r) => ({
        id: r.id,
        admissionNumber: r.admissionNumber,
        name: r.name,
        status: r.status,
        className: r.class ? `${r.class.name}${r.section ? ` - ${r.section.name}` : ''}` : null,
      })),
    });
  });

  app.get('/api/classes', requireLanAuth, async (req: Request, res: Response) => {
    const s = (req as Request & { lanSession: LanSession }).lanSession;
    if (!hasPermission(s.role, 'classes', 'read', s.permissions)) {
      res.status(403).json({ error: 'You do not have permission to view classes.' });
      return;
    }
    const db = getPrismaClient();
    const classes = await db.class.findMany({
      where: { schoolId: s.schoolId, deletedAt: null },
      include: { sections: { where: { deletedAt: null }, select: { id: true, name: true } } },
      orderBy: { numericOrder: 'asc' },
    });
    res.json({ classes });
  });

  app.get('/api/documents', requireLanAuth, async (req: Request, res: Response) => {
    const s = (req as Request & { lanSession: LanSession }).lanSession;
    if (!hasPermission(s.role, 'documents', 'read', s.permissions)) {
      res.status(403).json({ error: 'You do not have permission to view documents.' });
      return;
    }
    const db = getPrismaClient();
    const docs = await db.document.findMany({
      where: { schoolId: s.schoolId, studentId: null, teacherId: null, type: { startsWith: 'SCHOOL_DOC:' } },
      select: { id: true, name: true, type: true, fileSize: true, uploadedAt: true },
      orderBy: { uploadedAt: 'desc' },
    });
    res.json({ documents: docs });
  });

  await new Promise<void>((resolve, reject) => {
    const instance = http.createServer(app);
    instance.once('error', reject);
    instance.listen(numericPort, '0.0.0.0', () => {
      server = instance;
      const addr = instance.address();
      currentPort = typeof addr === 'object' && addr ? addr.port : numericPort;
      startedAt = new Date().toISOString();
      resolve();
    });
  });

  const msg = `Started Offline LAN Server on port ${currentPort}`;
  if (options.isCreator && options.userId) {
    await createCreatorAuditLog(options.userId, 'LAN_SERVER_STARTED', 'System', undefined, msg);
  } else {
    await createAuditLog(options.userId || null, 'LAN_SERVER_STARTED', 'System', undefined, msg, options.schoolId);
  }

  return getLanServerStatus();
}

export async function stopLanServer(
  options: { userId?: string | null; isCreator?: boolean; schoolId?: string } = {}
): Promise<LanServerStatus> {
  // Revoke all active LAN sessions cleanly
  for (const s of lanSessions.values()) {
    await logout(s.token).catch(() => {});
  }
  lanSessions.clear();

  if (server) {
    const toClose = server;
    server = null;
    await new Promise<void>((resolve) => toClose.close(() => resolve()));
    const msg = `Stopped Offline LAN Server (port ${currentPort})`;
    currentPort = null;
    startedAt = null;
    if (options.isCreator && options.userId) {
      await createCreatorAuditLog(options.userId, 'LAN_SERVER_STOPPED', 'System', undefined, msg).catch(() => {});
    } else if (options.userId) {
      await createAuditLog(options.userId, 'LAN_SERVER_STOPPED', 'System', undefined, msg, options.schoolId).catch(() => {});
    }
  }
  return getLanServerStatus();
}
