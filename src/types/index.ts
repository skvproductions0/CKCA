import type { UserPermissionsMap } from '../../shared/permissions';
import type {
  DocumentCategoryTone,
  SchoolDocumentCategory,
  SchoolDocumentRecord,
} from '../../shared/documents';

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface User {
  id: string;
  username: string;
  email: string;
  fullName: string;
  role: 'CREATOR' | 'SUPER_ADMIN' | 'PRINCIPAL' | 'ACCOUNTANT' | 'TEACHER' | 'RECEPTIONIST';
  permissions?: UserPermissionsMap;
  hasCustomPermissions?: boolean;
  isActive: boolean;
  lastLoginAt?: string;
  createdAt: string;
  schoolId?: string | null;
  school?: {
    id: string;
    name: string;
    code: string;
    status: string;
    primaryColor?: string;
    secondaryColor?: string;
    logoPath?: string;
  } | null;
}

export interface FeatureDefinition {
  id: string;
  name: string;
  category: 'Core Academic' | 'Administration' | 'Finance' | 'Examinations & Grading' | 'System';
  description: string;
  defaultEnabled: boolean;
  navPath: string;
  permission: string;
  ipcPrefixes: string[];
}

export interface PlanPreset {
  id: 'BASIC' | 'STANDARD' | 'PREMIUM';
  name: string;
  badge: string;
  description: string;
  maxStudents: number;
  maxStaff: number;
  features: string[];
}

export interface AcademicSessionRecord {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
  isActive: boolean;
  isClosed: boolean;
  isReadOnly: boolean;
  studentCount: number;
  examCount: number;
  paymentCount: number;
  schoolId?: string | null;
}

export interface RolloverStudentPreview {
  studentId: string;
  name: string;
  admissionNumber: string;
  currentClassId: string | null;
  currentClassName: string;
  nextClassId: string | null;
  nextClassName: string;
  action: 'PROMOTE' | 'RETAIN' | 'GRADUATE';
  pendingDuePaise: number;
}

export interface RolloverPreviewResult {
  sourceSession: { id: string; name: string };
  targetSession: { id: string; name: string };
  totalStudents: number;
  toPromoteCount: number;
  toGraduateCount: number;
  totalPendingDuesPaise: number;
  classSummaries: { fromClass: string; toClass: string; count: number }[];
  students: RolloverStudentPreview[];
}

export interface SuperAdminRecord {
  id: string;
  username: string;
  email: string;
  fullName: string;
  role: string;
  isActive: boolean;
  isLocked: boolean;
  lockReason?: string | null;
  forcePasswordChange: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
  updatedAt: string;
  schoolId?: string | null;
  school?: {
    id: string;
    name: string;
    code: string;
    status: string;
  } | null;
  activeSessionsCount?: number;
  recentActivity?: Array<{
    id: string;
    action: string;
    details?: string | null;
    createdAt: string;
  }>;
}

export interface SchoolRecord {
  id: string;
  name: string;
  shortCode: string;
  code: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  board?: string | null;
  affiliationNumber?: string | null;
  principalName?: string | null;
  logoPath?: string | null;
  faviconPath?: string | null;
  signaturePath?: string | null;
  stampPath?: string | null;
  primaryColor?: string;
  secondaryColor?: string;
  reportHeader?: string | null;
  reportFooter?: string | null;
  maxStudents?: number;
  maxStaff?: number;
  licenseExpiresAt?: string | null;
  maintenanceMode?: boolean;
  maintenanceMessage?: string | null;
  createdAt: string;
  updatedAt: string;
  studentCount?: number;
  teacherCount?: number;
  staffCount?: number;
  superAdminCount?: number;
  classCount?: number;
}

export interface Student {
  id: string;
  studentId: string;
  admissionNumber: string;
  name: string;
  fatherName?: string;
  motherName?: string;
  dateOfBirth?: string;
  gender?: 'MALE' | 'FEMALE' | 'OTHER';
  bloodGroup?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  classId?: string;
  sectionId?: string;
  rollNumber?: string;
  admissionDate?: string;
  academicYearId?: string;
  photoPath?: string;
  emergencyContact?: string;
  previousSchool?: string;
  remarks?: string;
  fatherMobile?: string;
  motherMobile?: string;
  aadhaarNumber?: string;
  status: string;
  isDemo?: boolean;
  deletedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  class?: { id: string; name: string; numericOrder?: number };
  section?: { id: string; name: string };
  academicYear?: { id: string; name: string };
  pendingFeePaise?: number;
  totalFeePaise?: number;
  paidFeePaise?: number;
  hasFeeRecord?: boolean;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  totalPages: number;
}

export interface ActiveSessionRecord {
  id: string;
  userId: string;
  username: string;
  fullName: string;
  role: string;
  schoolId: string | null;
  schoolName: string;
  schoolCode: string;
  device: string;
  ipAddress: string;
  loginTime: string;
  lastActiveAt: string;
  expiresAt: string;
  isIdle: boolean;
}

export interface SystemSettingsData {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  dailyBackupEnabled: boolean;
  dailyBackupTime: string;
  backupRetentionDays: number;
  lastDailyBackupAt: string | null;
  dailyBackupError?: string | null;
}

export interface GlobalAuditRecord {
  id: string;
  action: string;
  entity?: string | null;
  entityId?: string | null;
  details?: string | null;
  createdAt: string;
  schoolName: string;
  schoolCode: string;
  username: string;
  fullName: string;
  role: string;
}

export interface BackupFileInfo {
  filename: string;
  filePath: string;
  sizeBytes: number;
  sizeFormatted: string;
  createdAt: string;
  isAutomatic: boolean;
}

declare global {
  interface Window {
    api: {
      invoke: (channel: string, ...args: unknown[]) => Promise<ApiResponse>;
      auth: {
        needsSetup: () => Promise<ApiResponse<boolean>>;
        hasSchools: () => Promise<ApiResponse<boolean>>;
        setup: (admin: string, creator: string) => Promise<ApiResponse<boolean>>;
        login: (username: string, password: string, schoolCode?: string, replacement?: string) => Promise<ApiResponse<{ user: User; token: string; expiresAt: string; school?: any }>>;
        logout: () => Promise<ApiResponse>;
        validate: (token: string) => Promise<ApiResponse<User>>;
        createUser: (data: unknown) => Promise<ApiResponse>;
      };
      creator: {
        enterSchool: (schoolId: string) => Promise<ApiResponse<{ schoolId: string; schoolName: string; enteredAt: string }>>;
        exitSchool: () => Promise<ApiResponse<{ success: boolean }>>;
        getSessionState: () => Promise<ApiResponse<{ role: string | null; impersonatedSchoolId: string | null }>>;
        stats: () => Promise<ApiResponse<any>>;
        schools: {
          list: (filters?: unknown) => Promise<ApiResponse<{ schools: SchoolRecord[]; total: number; page: number; totalPages: number }>>;
          get: (id: string) => Promise<ApiResponse<SchoolRecord>>;
          create: (data: unknown) => Promise<ApiResponse<SchoolRecord>>;
          update: (id: string, data: unknown) => Promise<ApiResponse<SchoolRecord>>;
          suspend: (id: string, reason?: string) => Promise<ApiResponse<SchoolRecord>>;
          reactivate: (id: string) => Promise<ApiResponse<SchoolRecord>>;
          archive: (id: string, password: string) => Promise<ApiResponse<SchoolRecord>>;
          uploadAsset: (schoolId: string, assetType: string, fileBase64: string, filename: string) => Promise<ApiResponse<{ success: boolean; assetType: string; path: string }>>;
        };
        superAdmins: {
          list: (filters?: unknown) => Promise<ApiResponse<{ superAdmins: SuperAdminRecord[]; total: number; page: number; totalPages: number }>>;
          create: (data: unknown) => Promise<ApiResponse<SuperAdminRecord>>;
          resetPassword: (userId: string, newPassword: string, forceChange: boolean) => Promise<ApiResponse<{ success: boolean }>>;
          toggleLock: (userId: string, lock: boolean, reason?: string) => Promise<ApiResponse<SuperAdminRecord>>;
          forceLogout: (userId: string) => Promise<ApiResponse<{ success: boolean; terminatedSessions: number }>>;
          reassignSchool: (userId: string, newSchoolId: string) => Promise<ApiResponse<SuperAdminRecord>>;
          activity: (userId: string, limit?: number) => Promise<ApiResponse<any[]>>;
        };
        features: {
          get: (schoolId: string) => Promise<ApiResponse<{
            schoolId: string;
            schoolName: string;
            schoolCode: string;
            plan: string;
            maxStudents: number;
            maxStaff: number;
            licenseExpiresAt: string | null;
            licenseWarning: string | null;
            studentCount: number;
            staffCount: number;
            features: Record<string, boolean>;
            registry: FeatureDefinition[];
            presets: PlanPreset[];
          }>>;
          toggle: (schoolId: string, featureId: string, isEnabled: boolean) => Promise<ApiResponse<{ success: boolean; featureId: string; isEnabled: boolean; plan: string }>>;
          applyPlan: (schoolId: string, planId: string, updateLimits: boolean) => Promise<ApiResponse<any>>;
          updateLimits: (schoolId: string, limits: { maxStudents?: number; maxStaff?: number; licenseExpiresAt?: string | null }) => Promise<ApiResponse<any>>;
          registry: () => Promise<ApiResponse<FeatureDefinition[]>>;
          presets: () => Promise<ApiResponse<PlanPreset[]>>;
        };
        sessions: {
          list: (schoolId: string) => Promise<ApiResponse<AcademicSessionRecord[]>>;
          create: (schoolId: string, data: unknown) => Promise<ApiResponse<any>>;
          setActive: (id: string, schoolId: string) => Promise<ApiResponse<any>>;
          previewRollover: (sourceId: string, targetId: string, schoolId: string) => Promise<ApiResponse<RolloverPreviewResult>>;
          executeRollover: (options: unknown, schoolId: string) => Promise<ApiResponse<any>>;
        };
        system: {
          getSettings: () => Promise<ApiResponse<SystemSettingsData>>;
          updateSettings: (data: unknown) => Promise<ApiResponse<SystemSettingsData>>;
        };
        activeUsers: {
          list: (filters?: unknown) => Promise<ApiResponse<ActiveSessionRecord[]>>;
          forceLogoutSession: (sessionId: string) => Promise<ApiResponse<{ success: boolean }>>;
          forceLogoutUser: (userId: string) => Promise<ApiResponse<{ success: boolean; count: number }>>;
          forceLogoutSchool: (schoolId: string) => Promise<ApiResponse<{ success: boolean; count: number }>>;
        };
        audit: {
          list: (filters?: unknown) => Promise<ApiResponse<{ logs: GlobalAuditRecord[]; total: number; page: number; totalPages: number }>>;
        };
        backup: {
          list: () => Promise<ApiResponse<BackupFileInfo[]>>;
          create: (label?: string) => Promise<ApiResponse<{ backupPath: string; filename: string; sizeBytes: number; sizeFormatted: string }>>;
          restore: (filePath: string, password: string) => Promise<ApiResponse<{ success: boolean; message: string; safetyBackupPath: string }>>;
        };
        enhancedStats: () => Promise<ApiResponse<any>>;
      };
      dashboard: { getStats: (academicYearId?: string) => Promise<ApiResponse> };
      students: {
        list: (filters?: unknown) => Promise<ApiResponse>;
        listDeleted: (filters?: unknown) => Promise<ApiResponse>;
        get: (id: string) => Promise<ApiResponse>;
        create: (data: unknown) => Promise<ApiResponse>;
        update: (id: string, data: unknown) => Promise<ApiResponse>;
        archive: (id: string) => Promise<ApiResponse>;
        restore: (id: string) => Promise<ApiResponse>;
        permanentDelete: (id: string) => Promise<ApiResponse>;
        emptyRecycleBin: () => Promise<ApiResponse<{ count: number }>>;
        getAttendance: (id: string, yearId?: string) => Promise<ApiResponse>;
      };
      classes: {
        list: () => Promise<ApiResponse>;
        create: (name: string, order: number) => Promise<ApiResponse>;
        update: (id: string, data: unknown) => Promise<ApiResponse>;
        delete: (id: string) => Promise<ApiResponse>;
      };
      sections: {
        create: (classId: string, name: string, teacherId?: string) => Promise<ApiResponse>;
        update: (id: string, data: unknown) => Promise<ApiResponse>;
        delete: (id: string) => Promise<ApiResponse>;
      };
      academicYears: {
        list: () => Promise<ApiResponse>;
        listWithStats: () => Promise<ApiResponse<AcademicSessionRecord[]>>;
        current: () => Promise<ApiResponse>;
        setCurrent: (id: string) => Promise<ApiResponse>;
        create: (data: unknown) => Promise<ApiResponse>;
        previewRollover: (sourceId: string, targetId: string) => Promise<ApiResponse<RolloverPreviewResult>>;
        executeRollover: (options: unknown) => Promise<ApiResponse<any>>;
      };
      teachers: {
        list: (filters?: unknown) => Promise<ApiResponse>;
        listDeleted: (filters?: unknown) => Promise<ApiResponse>;
        get: (id: string) => Promise<ApiResponse>;
        create: (data: unknown) => Promise<ApiResponse>;
        update: (id: string, data: unknown) => Promise<ApiResponse>;
        delete: (id: string) => Promise<ApiResponse>;
        archive: (id: string) => Promise<ApiResponse>;
        restore: (id: string) => Promise<ApiResponse>;
        permanentDelete: (id: string) => Promise<ApiResponse>;
        emptyRecycleBin: () => Promise<ApiResponse>;
      };
      subjects: {
        list: (classId?: string) => Promise<ApiResponse>;
        create: (data: unknown) => Promise<ApiResponse>;
        update: (id: string, data: unknown) => Promise<ApiResponse>;
        delete: (id: string) => Promise<ApiResponse>;
      };
      exams: {
        list: (yearId?: string, classId?: string) => Promise<ApiResponse>;
        create: (data: unknown) => Promise<ApiResponse>;
        update: (id: string, data: unknown) => Promise<ApiResponse>;
        delete: (id: string) => Promise<ApiResponse>;
        saveSchedule: (examId: string, schedule: unknown) => Promise<ApiResponse>;
        getAdmitCards: (examId: string, sectionId?: string) => Promise<ApiResponse>;
      };
      results: {
        getEntry: (examId: string, subjectId: string, sectionId?: string) => Promise<ApiResponse>;
        save: (data: unknown) => Promise<ApiResponse>;
        getStudent: (studentId: string, examId?: string) => Promise<ApiResponse>;
        getRankings: (examId: string, sectionId?: string) => Promise<ApiResponse>;
        getSheet: (examId: string, sectionId?: string) => Promise<ApiResponse>;
      };
      grading: {
        list: () => Promise<ApiResponse>;
        update: (rules: unknown) => Promise<ApiResponse>;
      };
      fees: {
        getCategories: () => Promise<ApiResponse>;
        createCategory: (data: unknown) => Promise<ApiResponse>;
        getStructures: (yearId?: string) => Promise<ApiResponse>;
        createStructure: (data: unknown) => Promise<ApiResponse>;
        updateStructure: (id: string, data: unknown) => Promise<ApiResponse>;
        deleteStructure: (id: string) => Promise<ApiResponse>;
        getStudentFees: (studentId: string, yearId?: string) => Promise<ApiResponse>;
        updateStudentFee: (studentId: string, yearId: string, data: unknown) => Promise<ApiResponse>;
        recordPayment: (data: unknown) => Promise<ApiResponse>;
        getPayments: (filters?: unknown) => Promise<ApiResponse>;
        getPayment: (id: string) => Promise<ApiResponse>;
        cancelPayment: (id: string) => Promise<ApiResponse>;
        getReports: (type: string, yearId?: string) => Promise<ApiResponse>;
      };
      attendance: {
        get: (sectionId: string, date: string, yearId: string) => Promise<ApiResponse>;
        save: (data: unknown) => Promise<ApiResponse>;
        getReport: (type: string, filters?: unknown) => Promise<ApiResponse>;
        getDaily: (date: string, yearId?: string) => Promise<ApiResponse>;
      };
      admissions: {
        list: (filters?: unknown) => Promise<ApiResponse>;
        create: (data: unknown) => Promise<ApiResponse>;
        wizard: (data: unknown) => Promise<ApiResponse>;
        draft: (data: unknown) => Promise<ApiResponse>;
        approve: (id: string) => Promise<ApiResponse>;
        delete: (id: string) => Promise<ApiResponse>;
      };
      settings: {
        getSchool: () => Promise<ApiResponse>;
        updateSchool: (data: unknown) => Promise<ApiResponse>;
        getUsers: () => Promise<ApiResponse>;
        updateUser: (id: string, data: unknown) => Promise<ApiResponse>;
        deleteUser: (id: string) => Promise<ApiResponse>;
      };
      audit: { list: (filters?: unknown) => Promise<ApiResponse> };
      notifications: {
        list: () => Promise<ApiResponse>;
        markRead: (id: string) => Promise<ApiResponse>;
      };
      backup: {
        create: (customPath?: string) => Promise<ApiResponse<string>>;
        createJson: (customPath?: string) => Promise<ApiResponse<string>>;
        restore: (path: string) => Promise<ApiResponse>;
        selectFile: () => Promise<ApiResponse<string | null>>;
        selectLocation: () => Promise<ApiResponse<string | null>>;
        selectLocalDataLocation: () => Promise<ApiResponse<string | null>>;
        setLocalDataLocation: (folderPath: string | null) => Promise<ApiResponse<{
          localDataPath: string;
          defaultLocalDataPath: string;
          isCustom: boolean;
        }>>;
        getStorageInfo: () => Promise<ApiResponse<{
          schoolOnly: boolean;
          databasePath: string;
          uploadsPath: string;
          backupsPath: string;
          localDataPath: string;
          defaultLocalDataPath: string;
          isCustomLocalDataPath: boolean;
        }>>;
        syncLocalData: () => Promise<ApiResponse<{
          localDataPath: string;
          isCustomPath: boolean;
          schoolsSynced: number;
          studentsCount: number;
          teachersCount: number;
          classesCount: number;
          admissionsCount: number;
          paymentsCount: number;
          attendanceCount: number;
          examsCount: number;
          resultsCount: number;
          migratedUploadFiles: number;
          syncedAt: string;
        }>>;
        openFolder: (folderPath: string) => Promise<ApiResponse<string>>;
      };
      files: {
        save: (buffer: ArrayBuffer, filename: string, subfolder: string) => Promise<ApiResponse<string>>;
        select: (filters?: unknown) => Promise<ApiResponse<string | null>>;
        copyToUploads: (srcPath: string, subfolder: string) => Promise<ApiResponse<string>>;
        getUploadsPath: () => Promise<ApiResponse<string>>;
        open: (filePath: string) => Promise<ApiResponse<string>>;
        readDataUrl: (filePath: string) => Promise<ApiResponse<string>>;
      };
      timetable: {
        list: (filters?: { classId?: string; sectionId?: string; teacherId?: string }) => Promise<ApiResponse>;
        save: (data: unknown) => Promise<ApiResponse>;
        delete: (id: string) => Promise<ApiResponse>;
      };
      payroll: {
        summary: (month: number, year: number) => Promise<ApiResponse>;
        pay: (data: unknown) => Promise<ApiResponse>;
        cancel: (id: string) => Promise<ApiResponse>;
      };
      expenses: {
        list: (filters?: { category?: string; startDate?: string; endDate?: string; search?: string }) => Promise<ApiResponse>;
        create: (data: unknown) => Promise<ApiResponse>;
        delete: (id: string) => Promise<ApiResponse>;
      };
      promotions: {
        preview: (sourceYearId: string, sourceClassId: string, sectionId?: string) => Promise<ApiResponse>;
        execute: (data: unknown) => Promise<ApiResponse>;
      };
      documents: {
        listCategories: () => Promise<ApiResponse<SchoolDocumentCategory[]>>;
        createCategory: (data: { label: string; description?: string; tone?: DocumentCategoryTone }) => Promise<ApiResponse<SchoolDocumentCategory>>;
        updateCategory: (categoryId: string, data: { label?: string; description?: string; tone?: DocumentCategoryTone }) => Promise<ApiResponse<SchoolDocumentCategory>>;
        deleteCategory: (categoryId: string, moveToCategoryId?: string) => Promise<ApiResponse<{ deletedId: string; movedCount: number }>>;
        list: (filters?: { categoryId?: string; search?: string }) => Promise<ApiResponse<SchoolDocumentRecord[]>>;
        upload: (data: {
          buffer: ArrayBuffer | Uint8Array;
          filename: string;
          categoryId: string;
          title: string;
          description?: string;
          documentCode?: string;
          academicYearName?: string;
          version?: string;
          isApproved?: boolean;
        }) => Promise<ApiResponse<SchoolDocumentRecord>>;
        update: (id: string, data: {
          categoryId?: string;
          title?: string;
          description?: string;
          documentCode?: string;
          academicYearName?: string;
          version?: string;
          isApproved?: boolean;
          replacementFile?: { buffer: ArrayBuffer | Uint8Array; filename: string };
        }) => Promise<ApiResponse<SchoolDocumentRecord>>;
        delete: (id: string) => Promise<ApiResponse<boolean>>;
        readDataUrl: (id: string) => Promise<ApiResponse<string>>;
        open: (id: string) => Promise<ApiResponse<string>>;
        download: (id: string) => Promise<ApiResponse<{ savedPath: string | null; fileName: string; sizeBytes: number; canceled?: boolean }>>;
        exportPdf: (html: string, suggestedFilename: string) => Promise<ApiResponse<{ savedPath: string | null; fileName: string; sizeBytes: number; canceled?: boolean }>>;
        getSystemRefs: (academicYearId?: string) => Promise<ApiResponse<{
          examTimetables: Array<{
            id: string;
            name: string;
            className: string;
            academicYearName: string;
            startDate: string;
            endDate: string;
            hasSchedule: boolean;
            schedule: Array<{
              subjectName: string;
              examDate: string;
              startTime: string;
              endTime: string;
              roomNo?: string;
            }>;
          }>;
          notices: Array<{
            id: string;
            title: string;
            message: string;
            type: string;
            createdAt: string;
          }>;
        }>>;
      };
      security: {
        status: () => Promise<ApiResponse<{ locked: boolean; lockSettings: { enabled: boolean; timeoutMinutes: number } }>>;
        lock: () => Promise<ApiResponse<{ locked: boolean }>>;
        unlock: (password: string) => Promise<ApiResponse<{ locked: boolean }>>;
        getLockSettings: () => Promise<ApiResponse<{ enabled: boolean; timeoutMinutes: number }>>;
        updateLockSettings: (data: { enabled?: boolean; timeoutMinutes?: number }) => Promise<ApiResponse<{ enabled: boolean; timeoutMinutes: number }>>;
        createEncryptedBackup: (password: string, customDir?: string) => Promise<ApiResponse<{
          backupPath: string;
          filename: string;
          sizeBytes: number;
          sizeFormatted: string;
          sha256: string;
        }>>;
        selectEncryptedBackup: () => Promise<ApiResponse<string | null>>;
        inspectEncryptedBackup: (filePath: string) => Promise<ApiResponse<{
          scope: 'school' | 'system';
          schoolCode: string | null;
          createdAt: string;
          plainSizeBytes: number;
        }>>;
        restoreEncryptedBackup: (filePath: string, password: string, creatorPassword?: string) => Promise<ApiResponse<{
          safetyBackupPath: string;
          restoredFrom: string;
        }>>;
        listDrives: () => Promise<ApiResponse<Array<{
          driveLetter: string;
          mountPath: string;
          label: string;
          freeBytes: number;
          totalBytes: number;
          freeFormatted: string;
          totalFormatted: string;
        }>>>;
        selectPendriveFolder: () => Promise<ApiResponse<string | null>>;
        backupToPendrive: (params: { targetRoot: string; encrypted: boolean; password?: string }) => Promise<ApiResponse<{
          backupPath: string;
          filename: string;
          sizeBytes: number;
          sizeFormatted: string;
          sha256: string;
          verified: boolean;
          encrypted: boolean;
        }>>;
        getDbEncryptionStatus: () => Promise<ApiResponse<{
          enabled: boolean;
          vaultExists: boolean;
          dpapiAvailable: boolean;
          dpapiProtected: boolean;
          lastSealedAt: string | null;
          createdAt: string | null;
          note: string;
        }>>;
        enableDbEncryption: () => Promise<ApiResponse<{
          recoveryKey: string;
          dpapiProtected: boolean;
          vaultPath: string;
        }>>;
        disableDbEncryption: (passwordOrKey: string, isRecoveryKey?: boolean) => Promise<ApiResponse<boolean>>;
        sealDatabaseNow: () => Promise<ApiResponse<{
          sealed: boolean;
          status: {
            enabled: boolean;
            vaultExists: boolean;
            dpapiAvailable: boolean;
            dpapiProtected: boolean;
            lastSealedAt: string | null;
            createdAt: string | null;
            note: string;
          };
        }>>;
        getRecoveryCodesStatus: () => Promise<ApiResponse<{
          configured: boolean;
          total: number;
          remaining: number;
          generatedAt: string | null;
        }>>;
        generateRecoveryCodes: (password: string) => Promise<ApiResponse<{
          codes: string[];
          generatedAt: string;
        }>>;
        resetWithRecoveryCode: (params: {
          isCreator: boolean;
          username: string;
          schoolCode?: string;
          recoveryCode: string;
          newPassword: string;
        }) => Promise<ApiResponse<{ remainingCodes: number }>>;
      };
      license: {
        status: () => Promise<ApiResponse<{
          status: 'ACTIVE' | 'UNLICENSED' | 'INVALID' | 'WRONG_MACHINE';
          machineId: string;
          hasTrustedPublicKey: boolean;
          trustedPublicKey: string | null;
          license: {
            version: 1;
            licenseId: string;
            type: 'LIFETIME';
            schoolName: string;
            schoolCode: string;
            plan: string;
            maxStudents: number;
            maxStaff: number;
            machineId: string;
            issuedAt: string;
          } | null;
          activatedAt: string | null;
          error: string | null;
        }>>;
        setPublicKey: (publicKeyPem: string) => Promise<ApiResponse<any>>;
        generateKeyPair: () => Promise<ApiResponse<{ publicKeyPem: string; privateKeyPem: string }>>;
        issueKey: (privateKeyPem: string, params: {
          schoolName: string;
          schoolCode: string;
          machineId: string;
          plan?: 'BASIC' | 'STANDARD' | 'PREMIUM' | 'LIFETIME';
          maxStudents?: number;
          maxStaff?: number;
        }) => Promise<ApiResponse<{ licenseKey: string; payload: any }>>;
        reissueFromReceipt: (privateKeyPem: string, receipt: string, newMachineId: string) => Promise<ApiResponse<{ licenseKey: string; payload: any; transfer: any }>>;
        activate: (licenseKey: string) => Promise<ApiResponse<any>>;
        deactivateForTransfer: () => Promise<ApiResponse<{ transferReceipt: string; payload: any }>>;
      };
      lan: {
        status: () => Promise<ApiResponse<{
          running: boolean;
          port: number | null;
          urls: string[];
          activeClients: number;
          startedAt: string | null;
          firewallNote: string;
        }>>;
        start: (port?: number) => Promise<ApiResponse<{
          running: boolean;
          port: number | null;
          urls: string[];
          activeClients: number;
          startedAt: string | null;
          firewallNote: string;
        }>>;
        stop: () => Promise<ApiResponse<{
          running: boolean;
          port: number | null;
          urls: string[];
          activeClients: number;
          startedAt: string | null;
          firewallNote: string;
        }>>;
      };
      imports: {
        saveTemplate: (kind: 'students' | 'teachers') => Promise<ApiResponse<string | null>>;
        preview: (kind: 'students' | 'teachers', buffer: ArrayBuffer | Uint8Array) => Promise<ApiResponse<{
          kind: 'students' | 'teachers';
          totalRows: number;
          validCount: number;
          duplicateCount: number;
          errorCount: number;
          rows: Array<{
            rowNumber: number;
            status: 'VALID' | 'DUPLICATE' | 'ERROR';
            data: Record<string, string>;
            issues: string[];
          }>;
        }>>;
        commit: (
          kind: 'students' | 'teachers',
          buffer: ArrayBuffer | Uint8Array,
          options?: { academicYearId?: string; createMissingClasses?: boolean }
        ) => Promise<ApiResponse<{
          importedCount: number;
          skippedCount: number;
          createdClasses: string[];
          createdSections: string[];
        }>>;
      };
    };
  }
}

export {};
