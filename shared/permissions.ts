export type CrudAction = 'read' | 'create' | 'update' | 'delete';

export interface ModulePermissions {
  read: boolean;
  create: boolean;
  update: boolean;
  delete: boolean;
}

export type UserPermissionsMap = Record<string, ModulePermissions>;

export interface PermissionModuleDefinition {
  id: string;
  label: string;
  description: string;
  actions: CrudAction[];
}

export const PERMISSION_MODULES: PermissionModuleDefinition[] = [
  { id: 'dashboard', label: 'Dashboard', description: 'View analytics & overview cards', actions: ['read'] },
  { id: 'students', label: 'Students & Promotions', description: 'Student profiles, recycle bin & promotions', actions: ['read', 'create', 'update', 'delete'] },
  { id: 'admissions', label: 'Admissions', description: 'New admission forms, drafts & approvals', actions: ['read', 'create', 'update', 'delete'] },
  { id: 'classes', label: 'Classes, Sections & Timetable', description: 'Classes, sections & class timetable', actions: ['read', 'create', 'update', 'delete'] },
  { id: 'teachers', label: 'Teachers & Staff', description: 'Teacher directory, documents & recycle bin', actions: ['read', 'create', 'update', 'delete'] },
  { id: 'subjects', label: 'Subjects', description: 'Class subjects & faculty mapping', actions: ['read', 'create', 'update', 'delete'] },
  { id: 'fees', label: 'Fees, Payroll & Expenses', description: 'Fee structures, dues, payroll & expenses', actions: ['read', 'create', 'update', 'delete'] },
  { id: 'payments', label: 'Payments & Receipts', description: 'Fee collection & payment cancellation', actions: ['read', 'create', 'delete'] },
  { id: 'attendance', label: 'Attendance', description: 'Daily attendance marking & reports', actions: ['read', 'create', 'update'] },
  { id: 'exams', label: 'Examinations & Grading', description: 'Exam schedules, admit cards & grading rules', actions: ['read', 'create', 'update', 'delete'] },
  { id: 'results', label: 'Results & Marksheets', description: 'Marks entry, rankings & report cards', actions: ['read', 'create', 'update'] },
  { id: 'reports', label: 'Reports & Analytics', description: 'Financial & attendance reports', actions: ['read'] },
  { id: 'notifications', label: 'Notifications', description: 'View & mark alerts as read', actions: ['read', 'update'] },
  { id: 'documents', label: 'Forms & Documents', description: 'School admission forms, exam timetables, notices & downloadable documents', actions: ['read', 'create', 'update', 'delete'] },
  { id: 'backup', label: 'Backup & Local Storage', description: 'Database backups, restore & folder sync', actions: ['read', 'create', 'update'] },
  { id: 'settings', label: 'Settings & Users', description: 'School settings, users & audit logs', actions: ['read', 'create', 'update', 'delete'] },
];

export const ALL_CRUD_ACTIONS: CrudAction[] = ['read', 'create', 'update', 'delete'];

const EMPTY_MODULE_PERMS: ModulePermissions = {
  read: false,
  create: false,
  update: false,
  delete: false,
};

function makeModulePerms(allowed: CrudAction[], enabled: CrudAction[]): ModulePermissions {
  return {
    read: allowed.includes('read') && enabled.includes('read'),
    create: allowed.includes('create') && enabled.includes('create'),
    update: allowed.includes('update') && enabled.includes('update'),
    delete: allowed.includes('delete') && enabled.includes('delete'),
  };
}

export function createEmptyPermissionsMap(): UserPermissionsMap {
  const map: UserPermissionsMap = {};
  for (const mod of PERMISSION_MODULES) {
    map[mod.id] = { ...EMPTY_MODULE_PERMS };
  }
  return map;
}

export function createFullPermissionsMap(): UserPermissionsMap {
  const map: UserPermissionsMap = {};
  for (const mod of PERMISSION_MODULES) {
    map[mod.id] = makeModulePerms(mod.actions, mod.actions);
  }
  return map;
}

export function createReadOnlyPermissionsMap(): UserPermissionsMap {
  const map: UserPermissionsMap = {};
  for (const mod of PERMISSION_MODULES) {
    map[mod.id] = makeModulePerms(mod.actions, ['read']);
  }
  return map;
}

export function buildDefaultPermissionsForRole(role: string): UserPermissionsMap {
  if (role === 'CREATOR' || role === 'SUPER_ADMIN') {
    return createFullPermissionsMap();
  }

  const map = createEmptyPermissionsMap();
  const grant = (moduleId: string, actions: CrudAction[]) => {
    const def = PERMISSION_MODULES.find((m) => m.id === moduleId);
    if (def) {
      map[moduleId] = makeModulePerms(def.actions, actions);
    }
  };

  if (role === 'PRINCIPAL') {
    grant('dashboard', ['read']);
    grant('students', ['read', 'create', 'update', 'delete']);
    grant('admissions', ['read', 'create', 'update', 'delete']);
    grant('classes', ['read', 'create', 'update', 'delete']);
    grant('teachers', ['read', 'create', 'update', 'delete']);
    grant('subjects', ['read', 'create', 'update', 'delete']);
    grant('attendance', ['read', 'create', 'update']);
    grant('exams', ['read', 'create', 'update', 'delete']);
    grant('results', ['read', 'create', 'update']);
    grant('reports', ['read']);
    grant('notifications', ['read', 'update']);
    grant('settings', ['read']);
    return map;
  }

  if (role === 'ACCOUNTANT') {
    grant('dashboard', ['read']);
    grant('students', ['read']);
    grant('fees', ['read', 'create', 'update', 'delete']);
    grant('payments', ['read', 'create', 'delete']);
    grant('reports', ['read']);
    grant('notifications', ['read', 'update']);
    return map;
  }

  if (role === 'TEACHER') {
    grant('dashboard', ['read']);
    grant('students', ['read']);
    grant('classes', ['read']);
    grant('subjects', ['read']);
    grant('attendance', ['read', 'create', 'update']);
    grant('results', ['read', 'create', 'update']);
    grant('notifications', ['read', 'update']);
    return map;
  }

  if (role === 'RECEPTIONIST') {
    grant('dashboard', ['read']);
    grant('students', ['read', 'create', 'update']);
    grant('admissions', ['read', 'create', 'update']);
    grant('classes', ['read']);
    grant('fees', ['read']);
    grant('notifications', ['read', 'update']);
    return map;
  }

  return map;
}

export function normalizePermissionsMap(
  raw: unknown,
  fallbackRole: string
): UserPermissionsMap {
  const base = createEmptyPermissionsMap();
  if (!raw || typeof raw !== 'object') {
    return buildDefaultPermissionsForRole(fallbackRole);
  }
  const source = raw as Record<string, unknown>;
  for (const mod of PERMISSION_MODULES) {
    // Preserve access for existing SUPER_ADMIN accounts whose saved JSON predates the documents module
    if (!(mod.id in source) && mod.id === 'documents' && fallbackRole === 'SUPER_ADMIN') {
      base[mod.id] = makeModulePerms(mod.actions, mod.actions);
      continue;
    }
    const entry = source[mod.id] as Partial<ModulePermissions> | undefined;
    base[mod.id] = {
      read: mod.actions.includes('read') ? Boolean(entry?.read) : false,
      create: mod.actions.includes('create') ? Boolean(entry?.create) : false,
      update: mod.actions.includes('update') ? Boolean(entry?.update) : false,
      delete: mod.actions.includes('delete') ? Boolean(entry?.delete) : false,
    };
  }
  return base;
}

export function parseUserPermissions(
  role: string,
  permissionsJson?: string | null
): UserPermissionsMap {
  if (role === 'CREATOR') {
    return createFullPermissionsMap();
  }
  if (!permissionsJson) {
    return buildDefaultPermissionsForRole(role);
  }
  try {
    const parsed = JSON.parse(permissionsJson);
    return normalizePermissionsMap(parsed, role);
  } catch {
    return buildDefaultPermissionsForRole(role);
  }
}

function resolveLegacyPermission(permission: string): {
  moduleId: string;
  action: CrudAction;
} {
  if (permission.endsWith('.view') || permission.endsWith('.search') || permission.endsWith('.limited')) {
    return { moduleId: permission.split('.')[0], action: 'read' };
  }
  if (permission === 'reports.fees') {
    return { moduleId: 'reports', action: 'read' };
  }
  if (permission === 'receipts') {
    return { moduleId: 'payments', action: 'read' };
  }
  return { moduleId: permission.split('.')[0], action: 'read' };
}

export function checkModuleCrudPermission(
  role: string,
  permissions: UserPermissionsMap | null | undefined,
  permission: string,
  action?: CrudAction | 'write'
): boolean {
  if (role === 'CREATOR') return true;

  const resolvedMap = permissions || buildDefaultPermissionsForRole(role);

  if (permission === '*') {
    if (!permissions) return role === 'SUPER_ADMIN';
    // When custom permissions are assigned, check specific settings action or full admin rights
    if (action) {
      if (action === 'write') {
        return Boolean(resolvedMap.settings?.create || resolvedMap.settings?.update);
      }
      return Boolean(resolvedMap.settings?.[action]);
    }
    return Boolean(resolvedMap.settings?.read || resolvedMap.settings?.update || resolvedMap.settings?.create);
  }

  const legacy = resolveLegacyPermission(permission);
  const mod = resolvedMap[legacy.moduleId];
  if (!mod) return false;

  const effectiveAction = action || legacy.action;
  if (effectiveAction === 'write') {
    return Boolean(mod.create || mod.update);
  }
  return Boolean(mod[effectiveAction]);
}
