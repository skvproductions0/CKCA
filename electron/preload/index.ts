import { contextBridge, ipcRenderer } from 'electron';

const api = {
  invoke: (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args),

  auth: {
    needsSetup: () => ipcRenderer.invoke('auth:needsSetup'),
    hasSchools: () => ipcRenderer.invoke('auth:hasSchools'),
    setup: (admin: string, creator: string) => ipcRenderer.invoke('auth:setup', admin, creator),
    login: (username: string, password: string, schoolCode?: string, replacement?: string) =>
      ipcRenderer.invoke('auth:login', username, password, schoolCode, replacement),
    logout: () => ipcRenderer.invoke('auth:logout'),
    validate: (token: string) => ipcRenderer.invoke('auth:validate', token),
    createUser: (data: unknown) => ipcRenderer.invoke('auth:createUser', data),
  },

  creator: {
    enterSchool: (schoolId: string) => ipcRenderer.invoke('creator:enterSchool', schoolId),
    exitSchool: () => ipcRenderer.invoke('creator:exitSchool'),
    getSessionState: () => ipcRenderer.invoke('creator:getSessionState'),
    stats: () => ipcRenderer.invoke('creator:stats'),
    schools: {
      list: (filters?: unknown) => ipcRenderer.invoke('creator:schools:list', filters),
      get: (id: string) => ipcRenderer.invoke('creator:schools:get', id),
      create: (data: unknown) => ipcRenderer.invoke('creator:schools:create', data),
      update: (id: string, data: unknown) => ipcRenderer.invoke('creator:schools:update', id, data),
      suspend: (id: string, reason?: string) => ipcRenderer.invoke('creator:schools:suspend', id, reason),
      reactivate: (id: string) => ipcRenderer.invoke('creator:schools:reactivate', id),
      archive: (id: string, password: string) => ipcRenderer.invoke('creator:schools:archive', id, password),
      uploadAsset: (schoolId: string, assetType: string, fileBase64: string, filename: string) =>
        ipcRenderer.invoke('creator:schools:uploadAsset', schoolId, assetType, fileBase64, filename),
    },
    superAdmins: {
      list: (filters?: unknown) => ipcRenderer.invoke('creator:superAdmins:list', filters),
      create: (data: unknown) => ipcRenderer.invoke('creator:superAdmins:create', data),
      resetPassword: (userId: string, newPassword: string, forceChange: boolean) =>
        ipcRenderer.invoke('creator:superAdmins:resetPassword', userId, newPassword, forceChange),
      toggleLock: (userId: string, lock: boolean, reason?: string) =>
        ipcRenderer.invoke('creator:superAdmins:toggleLock', userId, lock, reason),
      forceLogout: (userId: string) => ipcRenderer.invoke('creator:superAdmins:forceLogout', userId),
      reassignSchool: (userId: string, newSchoolId: string) =>
        ipcRenderer.invoke('creator:superAdmins:reassignSchool', userId, newSchoolId),
      activity: (userId: string, limit?: number) =>
        ipcRenderer.invoke('creator:superAdmins:activity', userId, limit),
    },
    features: {
      get: (schoolId: string) => ipcRenderer.invoke('creator:features:get', schoolId),
      toggle: (schoolId: string, featureId: string, isEnabled: boolean) =>
        ipcRenderer.invoke('creator:features:toggle', schoolId, featureId, isEnabled),
      applyPlan: (schoolId: string, planId: string, updateLimits: boolean) =>
        ipcRenderer.invoke('creator:features:applyPlan', schoolId, planId, updateLimits),
      updateLimits: (
        schoolId: string,
        limits: { maxStudents?: number; maxStaff?: number; licenseExpiresAt?: string | null }
      ) => ipcRenderer.invoke('creator:features:updateLimits', schoolId, limits),
      registry: () => ipcRenderer.invoke('creator:features:registry'),
      presets: () => ipcRenderer.invoke('creator:features:presets'),
    },
    sessions: {
      list: (schoolId: string) => ipcRenderer.invoke('creator:sessions:list', schoolId),
      create: (schoolId: string, data: unknown) => ipcRenderer.invoke('creator:sessions:create', schoolId, data),
      setActive: (id: string, schoolId: string) => ipcRenderer.invoke('creator:sessions:setActive', id, schoolId),
      previewRollover: (sourceId: string, targetId: string, schoolId: string) =>
        ipcRenderer.invoke('creator:sessions:rollover:preview', sourceId, targetId, schoolId),
      executeRollover: (options: unknown, schoolId: string) =>
        ipcRenderer.invoke('creator:sessions:rollover:execute', options, schoolId),
    },
    system: {
      getSettings: () => ipcRenderer.invoke('creator:system:settings:get'),
      updateSettings: (data: unknown) => ipcRenderer.invoke('creator:system:settings:update', data),
    },
    activeUsers: {
      list: (filters?: unknown) => ipcRenderer.invoke('creator:activeUsers:list', filters),
      forceLogoutSession: (sessionId: string) => ipcRenderer.invoke('creator:activeUsers:forceLogoutSession', sessionId),
      forceLogoutUser: (userId: string) => ipcRenderer.invoke('creator:activeUsers:forceLogoutUser', userId),
      forceLogoutSchool: (schoolId: string) => ipcRenderer.invoke('creator:activeUsers:forceLogoutSchool', schoolId),
    },
    audit: {
      list: (filters?: unknown) => ipcRenderer.invoke('creator:audit:list', filters),
    },
    backup: {
      list: () => ipcRenderer.invoke('creator:backup:list'),
      create: (label?: string) => ipcRenderer.invoke('creator:backup:create', label),
      restore: (filePath: string, password: string) => ipcRenderer.invoke('creator:backup:restore', filePath, password),
    },
    enhancedStats: () => ipcRenderer.invoke('creator:stats:enhanced'),
  },

  dashboard: {
    getStats: (academicYearId?: string) => ipcRenderer.invoke('dashboard:stats', academicYearId),
  },

  students: {
    list: (filters?: unknown) => ipcRenderer.invoke('students:list', filters),
    listDeleted: (filters?: unknown) => ipcRenderer.invoke('students:listDeleted', filters),
    get: (id: string) => ipcRenderer.invoke('students:get', id),
    create: (data: unknown) => ipcRenderer.invoke('students:create', data),
    update: (id: string, data: unknown) => ipcRenderer.invoke('students:update', id, data),
    archive: (id: string) => ipcRenderer.invoke('students:archive', id),
    restore: (id: string) => ipcRenderer.invoke('students:restore', id),
    permanentDelete: (id: string) => ipcRenderer.invoke('students:permanentDelete', id),
    emptyRecycleBin: () => ipcRenderer.invoke('students:emptyRecycleBin'),
    getAttendance: (id: string, yearId?: string) => ipcRenderer.invoke('students:attendance', id, yearId),
  },

  classes: {
    list: () => ipcRenderer.invoke('classes:list'),
    create: (name: string, order: number) => ipcRenderer.invoke('classes:create', name, order),
    update: (id: string, data: unknown) => ipcRenderer.invoke('classes:update', id, data),
    delete: (id: string) => ipcRenderer.invoke('classes:delete', id),
  },

  sections: {
    create: (classId: string, name: string, teacherId?: string) =>
      ipcRenderer.invoke('sections:create', classId, name, teacherId),
    update: (id: string, data: unknown) => ipcRenderer.invoke('sections:update', id, data),
    delete: (id: string) => ipcRenderer.invoke('sections:delete', id),
  },

  academicYears: {
    list: () => ipcRenderer.invoke('academicYears:list'),
    listWithStats: () => ipcRenderer.invoke('academicYears:listWithStats'),
    current: () => ipcRenderer.invoke('academicYears:current'),
    setCurrent: (id: string) => ipcRenderer.invoke('academicYears:setCurrent', id),
    create: (data: unknown) => ipcRenderer.invoke('academicYears:create', data),
    previewRollover: (sourceId: string, targetId: string) =>
      ipcRenderer.invoke('academicYears:rollover:preview', sourceId, targetId),
    executeRollover: (options: unknown) =>
      ipcRenderer.invoke('academicYears:rollover:execute', options),
  },

  teachers: {
    list: (filters?: unknown) => ipcRenderer.invoke('teachers:list', filters),
    listDeleted: (filters?: unknown) => ipcRenderer.invoke('teachers:listDeleted', filters),
    get: (id: string) => ipcRenderer.invoke('teachers:get', id),
    create: (data: unknown) => ipcRenderer.invoke('teachers:create', data),
    update: (id: string, data: unknown) => ipcRenderer.invoke('teachers:update', id, data),
    delete: (id: string) => ipcRenderer.invoke('teachers:delete', id),
    archive: (id: string) => ipcRenderer.invoke('teachers:archive', id),
    restore: (id: string) => ipcRenderer.invoke('teachers:restore', id),
    permanentDelete: (id: string) => ipcRenderer.invoke('teachers:permanentDelete', id),
    emptyRecycleBin: () => ipcRenderer.invoke('teachers:emptyRecycleBin'),
  },

  subjects: {
    list: (classId?: string) => ipcRenderer.invoke('subjects:list', classId),
    create: (data: unknown) => ipcRenderer.invoke('subjects:create', data),
    update: (id: string, data: unknown) => ipcRenderer.invoke('subjects:update', id, data),
    delete: (id: string) => ipcRenderer.invoke('subjects:delete', id),
  },

  exams: {
    list: (yearId?: string, classId?: string) => ipcRenderer.invoke('exams:list', yearId, classId),
    create: (data: unknown) => ipcRenderer.invoke('exams:create', data),
    update: (id: string, data: unknown) => ipcRenderer.invoke('exams:update', id, data),
    delete: (id: string) => ipcRenderer.invoke('exams:delete', id),
    saveSchedule: (examId: string, schedule: unknown) => ipcRenderer.invoke('exams:schedule:save', examId, schedule),
    getAdmitCards: (examId: string, sectionId?: string) => ipcRenderer.invoke('exams:admitCards', examId, sectionId),
  },

  results: {
    getEntry: (examId: string, subjectId: string, sectionId?: string) =>
      ipcRenderer.invoke('results:entry', examId, subjectId, sectionId),
    save: (data: unknown) => ipcRenderer.invoke('results:save', data),
    getStudent: (studentId: string, examId?: string) =>
      ipcRenderer.invoke('results:student', studentId, examId),
    getRankings: (examId: string, sectionId?: string) =>
      ipcRenderer.invoke('results:rankings', examId, sectionId),
    getSheet: (examId: string, sectionId?: string) =>
      ipcRenderer.invoke('results:sheet', examId, sectionId),
  },

  grading: {
    list: () => ipcRenderer.invoke('grading:list'),
    update: (rules: unknown) => ipcRenderer.invoke('grading:update', rules),
  },

  fees: {
    getCategories: () => ipcRenderer.invoke('fees:categories'),
    createCategory: (data: unknown) => ipcRenderer.invoke('fees:categories:create', data),
    getStructures: (yearId?: string) => ipcRenderer.invoke('fees:structures', yearId),
    createStructure: (data: unknown) => ipcRenderer.invoke('fees:structures:create', data),
    updateStructure: (id: string, data: unknown) => ipcRenderer.invoke('fees:structures:update', id, data),
    deleteStructure: (id: string) => ipcRenderer.invoke('fees:structures:delete', id),
    getStudentFees: (studentId: string, yearId?: string) =>
      ipcRenderer.invoke('fees:student', studentId, yearId),
    updateStudentFee: (studentId: string, yearId: string, data: unknown) =>
      ipcRenderer.invoke('fees:student:update', studentId, yearId, data),
    recordPayment: (data: unknown) => ipcRenderer.invoke('fees:payment', data),
    getPayments: (filters?: unknown) => ipcRenderer.invoke('fees:payments', filters),
    getPayment: (id: string) => ipcRenderer.invoke('fees:payment:get', id),
    cancelPayment: (id: string) => ipcRenderer.invoke('fees:payment:cancel', id),
    getReports: (type: string, yearId?: string) => ipcRenderer.invoke('fees:reports', type, yearId),
  },

  attendance: {
    get: (sectionId: string, date: string, yearId: string) =>
      ipcRenderer.invoke('attendance:get', sectionId, date, yearId),
    save: (data: unknown) => ipcRenderer.invoke('attendance:save', data),
    getReport: (type: string, filters?: unknown) => ipcRenderer.invoke('attendance:report', type, filters),
    getDaily: (date: string, yearId?: string) => ipcRenderer.invoke('attendance:daily', date, yearId),
  },

  admissions: {
    list: (filters?: unknown) => ipcRenderer.invoke('admissions:list', filters),
    create: (data: unknown) => ipcRenderer.invoke('admissions:create', data),
    wizard: (data: unknown) => ipcRenderer.invoke('admissions:wizard', data),
    draft: (data: unknown) => ipcRenderer.invoke('admissions:draft', data),
    approve: (id: string) => ipcRenderer.invoke('admissions:approve', id),
    delete: (id: string) => ipcRenderer.invoke('admissions:delete', id),
  },

  settings: {
    getSchool: () => ipcRenderer.invoke('settings:school'),
    updateSchool: (data: unknown) => ipcRenderer.invoke('settings:school:update', data),
    getUsers: () => ipcRenderer.invoke('settings:users'),
    updateUser: (id: string, data: unknown) => ipcRenderer.invoke('settings:users:update', id, data),
    deleteUser: (id: string) => ipcRenderer.invoke('settings:users:delete', id),
  },

  audit: {
    list: (filters?: unknown) => ipcRenderer.invoke('audit:list', filters),
  },

  notifications: {
    list: () => ipcRenderer.invoke('notifications:list'),
    markRead: (id: string) => ipcRenderer.invoke('notifications:read', id),
  },

  backup: {
    create: (customPath?: string) => ipcRenderer.invoke('backup:create', customPath),
    createJson: (customPath?: string) => ipcRenderer.invoke('backup:createJson', customPath),
    restore: (path: string) => ipcRenderer.invoke('backup:restore', path),
    selectFile: () => ipcRenderer.invoke('backup:select'),
    selectLocation: () => ipcRenderer.invoke('backup:selectLocation'),
    selectLocalDataLocation: () => ipcRenderer.invoke('backup:selectLocalDataLocation'),
    setLocalDataLocation: (folderPath: string | null) =>
      ipcRenderer.invoke('backup:setLocalDataLocation', folderPath),
    getStorageInfo: () => ipcRenderer.invoke('backup:storageInfo'),
    syncLocalData: () => ipcRenderer.invoke('backup:syncLocalData'),
    openFolder: (folderPath: string) => ipcRenderer.invoke('backup:openFolder', folderPath),
  },

  files: {
    save: (buffer: ArrayBuffer, filename: string, subfolder: string) =>
      ipcRenderer.invoke('files:save', buffer, filename, subfolder),
    select: (filters?: unknown) => ipcRenderer.invoke('files:select', filters),
    copyToUploads: (srcPath: string, subfolder: string) =>
      ipcRenderer.invoke('files:copyToUploads', srcPath, subfolder),
    getUploadsPath: () => ipcRenderer.invoke('files:getUploadsPath'),
    open: (filePath: string) => ipcRenderer.invoke('files:open', filePath),
    readDataUrl: (filePath: string) => ipcRenderer.invoke('files:readDataUrl', filePath),
  },

  timetable: {
    list: (filters?: { classId?: string; sectionId?: string; teacherId?: string }) =>
      ipcRenderer.invoke('timetable:list', filters),
    save: (data: unknown) => ipcRenderer.invoke('timetable:save', data),
    delete: (id: string) => ipcRenderer.invoke('timetable:delete', id),
  },

  payroll: {
    summary: (month: number, year: number) => ipcRenderer.invoke('payroll:summary', month, year),
    pay: (data: unknown) => ipcRenderer.invoke('payroll:pay', data),
    cancel: (id: string) => ipcRenderer.invoke('payroll:cancel', id),
  },

  expenses: {
    list: (filters?: { category?: string; startDate?: string; endDate?: string; search?: string }) =>
      ipcRenderer.invoke('expenses:list', filters),
    create: (data: unknown) => ipcRenderer.invoke('expenses:create', data),
    delete: (id: string) => ipcRenderer.invoke('expenses:delete', id),
  },

  promotions: {
    preview: (sourceYearId: string, sourceClassId: string, sectionId?: string) =>
      ipcRenderer.invoke('promotions:preview', sourceYearId, sourceClassId, sectionId),
    execute: (data: unknown) => ipcRenderer.invoke('promotions:execute', data),
  },

  documents: {
    listCategories: () => ipcRenderer.invoke('documents:categories:list'),
    createCategory: (data: unknown) => ipcRenderer.invoke('documents:categories:create', data),
    updateCategory: (categoryId: string, data: unknown) =>
      ipcRenderer.invoke('documents:categories:update', categoryId, data),
    deleteCategory: (categoryId: string, moveToCategoryId?: string) =>
      ipcRenderer.invoke('documents:categories:delete', categoryId, moveToCategoryId),
    list: (filters?: { categoryId?: string; search?: string }) =>
      ipcRenderer.invoke('documents:list', filters),
    upload: (data: unknown) => ipcRenderer.invoke('documents:upload', data),
    update: (id: string, data: unknown) => ipcRenderer.invoke('documents:update', id, data),
    delete: (id: string) => ipcRenderer.invoke('documents:delete', id),
    readDataUrl: (id: string) => ipcRenderer.invoke('documents:readDataUrl', id),
    open: (id: string) => ipcRenderer.invoke('documents:open', id),
    download: (id: string) => ipcRenderer.invoke('documents:download', id),
    exportPdf: (html: string, suggestedFilename: string) =>
      ipcRenderer.invoke('documents:exportPdf', html, suggestedFilename),
    getSystemRefs: (academicYearId?: string) =>
      ipcRenderer.invoke('documents:systemRefs', academicYearId),
  },

  security: {
    status: () => ipcRenderer.invoke('security:status'),
    lock: () => ipcRenderer.invoke('security:lock'),
    unlock: (password: string) => ipcRenderer.invoke('security:unlock', password),
    getLockSettings: () => ipcRenderer.invoke('security:getLockSettings'),
    updateLockSettings: (data: { enabled?: boolean; timeoutMinutes?: number }) =>
      ipcRenderer.invoke('security:updateLockSettings', data),
    createEncryptedBackup: (password: string, customDir?: string) =>
      ipcRenderer.invoke('security:createEncryptedBackup', password, customDir),
    selectEncryptedBackup: () => ipcRenderer.invoke('security:selectEncryptedBackup'),
    inspectEncryptedBackup: (filePath: string) =>
      ipcRenderer.invoke('security:inspectEncryptedBackup', filePath),
    restoreEncryptedBackup: (filePath: string, password: string, creatorPassword?: string) =>
      ipcRenderer.invoke('security:restoreEncryptedBackup', filePath, password, creatorPassword),
    listDrives: () => ipcRenderer.invoke('security:listDrives'),
    selectPendriveFolder: () => ipcRenderer.invoke('security:selectPendriveFolder'),
    backupToPendrive: (params: { targetRoot: string; encrypted: boolean; password?: string }) =>
      ipcRenderer.invoke('security:backupToPendrive', params),
    getDbEncryptionStatus: () => ipcRenderer.invoke('security:getDbEncryptionStatus'),
    enableDbEncryption: () => ipcRenderer.invoke('security:enableDbEncryption'),
    disableDbEncryption: (passwordOrKey: string, isRecoveryKey?: boolean) =>
      ipcRenderer.invoke('security:disableDbEncryption', passwordOrKey, isRecoveryKey),
    sealDatabaseNow: () => ipcRenderer.invoke('security:sealDatabaseNow'),
    getRecoveryCodesStatus: () => ipcRenderer.invoke('security:getRecoveryCodesStatus'),
    generateRecoveryCodes: (password: string) =>
      ipcRenderer.invoke('security:generateRecoveryCodes', password),
    resetWithRecoveryCode: (params: {
      isCreator: boolean;
      username: string;
      schoolCode?: string;
      recoveryCode: string;
      newPassword: string;
    }) => ipcRenderer.invoke('security:resetWithRecoveryCode', params),
  },

  license: {
    status: () => ipcRenderer.invoke('license:status'),
    setPublicKey: (publicKeyPem: string) => ipcRenderer.invoke('license:setPublicKey', publicKeyPem),
    generateKeyPair: () => ipcRenderer.invoke('license:generateKeyPair'),
    issueKey: (privateKeyPem: string, params: unknown) =>
      ipcRenderer.invoke('license:issueKey', privateKeyPem, params),
    reissueFromReceipt: (privateKeyPem: string, receipt: string, newMachineId: string) =>
      ipcRenderer.invoke('license:reissueFromReceipt', privateKeyPem, receipt, newMachineId),
    activate: (licenseKey: string) => ipcRenderer.invoke('license:activate', licenseKey),
    deactivateForTransfer: () => ipcRenderer.invoke('license:deactivateForTransfer'),
  },

  lan: {
    status: () => ipcRenderer.invoke('lan:status'),
    start: (port?: number) => ipcRenderer.invoke('lan:start', port),
    stop: () => ipcRenderer.invoke('lan:stop'),
  },

  imports: {
    saveTemplate: (kind: 'students' | 'teachers') => ipcRenderer.invoke('imports:saveTemplate', kind),
    preview: (kind: 'students' | 'teachers', buffer: ArrayBuffer | Uint8Array) =>
      ipcRenderer.invoke('imports:preview', kind, buffer),
    commit: (
      kind: 'students' | 'teachers',
      buffer: ArrayBuffer | Uint8Array,
      options?: { academicYearId?: string; createMissingClasses?: boolean }
    ) => ipcRenderer.invoke('imports:commit', kind, buffer, options),
  },
};

contextBridge.exposeInMainWorld('api', api);

export type ApiType = typeof api;
