# CK CAREER ACADEMY

Production-oriented **offline-first** school management desktop app for Windows, built with **Electron**, **React**, **TypeScript**, **SQLite**, and **Prisma**.

## Features

- Secure login with role-based access (Super Admin, Principal, Accountant, Teacher, Receptionist)
- Dashboard with statistics and charts (Recharts)
- Student management, profiles, search, and admissions
- Classes, sections, teachers, subjects
- Fee structures, payments, receipts (PDF), payment history
- Attendance marking and reports
- Examinations, results entry, grading
- Reports with CSV export and print
- Notifications, audit log, backup & restore
- Configurable school settings (name, logo path, footers, etc.)

## Prerequisites

- Node.js 20.1+ and npm
- Windows (for `.exe` packaging)

## Setup

```bash
cd CKCA
npm install
```

The desktop build creates an empty database template from the Prisma schema. Use `db:setup` only on disposable demo installations. It runs the development seed.

## Development

Compile the Electron main/preload process, then start Vite and Electron:

```bash
npm run electron:dev
```

Use the **Electron window** (not the browser alone) so `window.api` IPC works.

### First run and account changes

On a fresh installation, the owner chooses distinct passwords for `admin` (school code `CKCA01`) and `creator` (Creator Portal). Save both securely. On an existing installation, sign in with the current password. The app asks for a replacement when the account uses a retired demo password or a reset is pending.

### Backups

- The school Backup & Restore page exports that school only. Use JSON for a single portable file. For SQLite, keep the accompanying `.assets` folder alongside the database.
- Restore into the matching school. The current license, feature controls, Creator account and other schools remain in place. A safety snapshot is taken first. Sign in again after restore.
- The Creator console manages full-system SQLite backups. Scheduled backups run while CKCA is open, once per local day at or after the configured time. A missed time can be caught on opening later that day. A separate exit backup runs when enabled.
- Store backups and local JSON folders in a protected location. They contain private records and are unencrypted. Keep a separate offline copy and test restoring it.

### Test with temporary data

Run `npm run test:phase1` for isolated integration checks. For desktop coverage build the app first, then set `CKCA_TEST_DESKTOP=1` for the test process.

## Build Windows installer

```bash
npm run electron:build
```

Output is under `release/`. The packaging check rejects working databases and local data folders and verifies the generated database template and Prisma runtime.

## Project structure

- `src/` — React UI (pages, components, contexts)
- `electron/` — Main process and preload (secure IPC)
- `server/` — Business logic and database access
- `prisma/` — Schema and seed

## Security

- `contextIsolation: true`, `nodeIntegration: false`
- Passwords hashed with bcrypt
- Financial records use integer paise for amounts

## Database

Development database: `prisma/dev.db`  
Production (packaged app): `%APPDATA%/School Management System/database/school.db`

## License

MIT
