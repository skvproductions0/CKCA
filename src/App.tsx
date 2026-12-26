import { lazy, Suspense } from 'react';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppProvider } from './context/AppContext';
import { ToastProvider } from './context/ToastContext';
import { GlobalSelectEnhancer } from './components/ui/GlobalSelectEnhancer';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { LoadingSpinner } from './components/ui/Common';
import { MainLayout } from './components/layout/MainLayout';
import { CreatorLayout } from './components/layout/CreatorLayout';
import { ProtectedRoute, CreatorRoute, PublicRoute } from './components/layout/ProtectedRoute';

import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';

const StudentsPage = lazy(() => import('./pages/students/StudentsPage'));
const StudentProfilePage = lazy(() => import('./pages/students/StudentProfilePage'));
const StudentFormPage = lazy(() => import('./pages/students/StudentFormPage'));
const DeletedStudentsPage = lazy(() => import('./pages/students/DeletedStudentsPage'));
const ClassesPage = lazy(() => import('./pages/classes/ClassesPage'));
const TeachersPage = lazy(() => import('./pages/teachers/TeachersPage'));
const TeacherFormPage = lazy(() => import('./pages/teachers/TeacherFormPage'));
const DeletedTeachersPage = lazy(() => import('./pages/teachers/DeletedTeachersPage'));
const FeesPage = lazy(() => import('./pages/fees/FeesPage'));
const PaymentsPage = lazy(() => import('./pages/fees/PaymentsPage'));
const PaymentFormPage = lazy(() => import('./pages/fees/PaymentFormPage'));
const AttendancePage = lazy(() => import('./pages/attendance/AttendancePage'));
const AdmissionsPage = lazy(() => import('./pages/admissions/AdmissionsPage'));
const AdmissionFormPage = lazy(() => import('./pages/admissions/AdmissionFormPage'));
const SubjectsPage = lazy(() => import('./pages/subjects/SubjectsPage'));
const ExaminationsPage = lazy(() => import('./pages/examinations/ExaminationsPage'));
const ResultsPage = lazy(() => import('./pages/results/ResultsPage'));
const ReportsPage = lazy(() => import('./pages/reports/ReportsPage'));
const NotificationsPage = lazy(() => import('./pages/notifications/NotificationsPage'));
const BackupPage = lazy(() => import('./pages/backup/BackupPage'));
const SettingsPage = lazy(() => import('./pages/settings/SettingsPage'));
const TimetablePage = lazy(() => import('./pages/academic/TimetablePage'));
const PayrollExpensesPage = lazy(() => import('./pages/finance/PayrollExpensesPage'));
const PromotionsPage = lazy(() => import('./pages/students/PromotionsPage'));
const DocumentsPage = lazy(() => import('./pages/documents/DocumentsPage'));

// Creator Pages (lazy-loaded on demand)
const CreatorDashboardPage = lazy(() => import('./pages/creator/CreatorDashboardPage'));
const CreatorSchoolsPage = lazy(() => import('./pages/creator/CreatorSchoolsPage'));
const CreatorSuperAdminsPage = lazy(() => import('./pages/creator/CreatorSuperAdminsPage'));
const CreatorFeaturesPage = lazy(() => import('./pages/creator/CreatorFeaturesPage'));
const CreatorSessionsPage = lazy(() => import('./pages/creator/CreatorSessionsPage'));
const CreatorActiveUsersPage = lazy(() => import('./pages/creator/CreatorActiveUsersPage'));
const CreatorAuditPage = lazy(() => import('./pages/creator/CreatorAuditPage'));
const CreatorBackupPage = lazy(() => import('./pages/creator/CreatorBackupPage'));
const CreatorSettingsPage = lazy(() => import('./pages/creator/CreatorSettingsPage'));

function RootRedirect() {
  const { isCreator, impersonatedSchoolId } = useAuth();
  if (isCreator && !impersonatedSchoolId) {
    return <Navigate to="/creator/dashboard" replace />;
  }
  return <Navigate to="/dashboard" replace />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <HashRouter>
        <AuthProvider>
          <AppProvider>
            <ToastProvider>
              <GlobalSelectEnhancer />
              <Suspense fallback={<LoadingSpinner message="Loading module..." />}>
                <Routes>
              {/* Public Route */}
              <Route element={<PublicRoute />}>
                <Route path="/login" element={<LoginPage />} />
              </Route>

              {/* Creator Layer Routes */}
              <Route element={<CreatorRoute />}>
                <Route element={<CreatorLayout />}>
                  <Route path="/creator/dashboard" element={<CreatorDashboardPage />} />
                  <Route path="/creator/schools" element={<CreatorSchoolsPage />} />
                  <Route path="/creator/super-admins" element={<CreatorSuperAdminsPage />} />
                  <Route path="/creator/features" element={<CreatorFeaturesPage />} />
                  <Route path="/creator/plans" element={<CreatorFeaturesPage />} />
                  <Route path="/creator/sessions" element={<CreatorSessionsPage />} />
                  <Route path="/creator/active-users" element={<CreatorActiveUsersPage />} />
                  <Route path="/creator/audit" element={<CreatorAuditPage />} />
                  <Route path="/creator/backup" element={<CreatorBackupPage />} />
                  <Route path="/creator/settings" element={<CreatorSettingsPage />} />
                </Route>
              </Route>

              {/* School Panel Routes */}
              <Route element={<ProtectedRoute />}>
                <Route element={<MainLayout />}>
                  <Route path="/dashboard" element={<DashboardPage />} />
                  <Route element={<ProtectedRoute permission="settings" />}>
                    <Route path="/settings" element={<SettingsPage />} />
                  </Route>

                  <Route element={<ProtectedRoute permission="documents" />}>
                    <Route path="/documents" element={<DocumentsPage />} />
                  </Route>

                  {/* Feature-guarded routes */}
                  <Route element={<ProtectedRoute permission="students" featureId="students" />}>
                    <Route path="/students" element={<StudentsPage />} />
                    <Route path="/students/deleted" element={<DeletedStudentsPage />} />
                    <Route path="/students/add" element={<StudentFormPage />} />
                    <Route path="/students/:id" element={<StudentProfilePage />} />
                    <Route path="/students/:id/edit" element={<StudentFormPage />} />
                    <Route path="/promotions" element={<PromotionsPage />} />
                  </Route>

                  <Route element={<ProtectedRoute permission="admissions" featureId="admissions" />}>
                    <Route path="/admissions" element={<AdmissionsPage />} />
                    <Route path="/admissions/new" element={<AdmissionFormPage />} />
                  </Route>

                  <Route element={<ProtectedRoute permission="classes" featureId="classes" />}>
                    <Route path="/classes" element={<ClassesPage />} />
                    <Route path="/timetable" element={<TimetablePage />} />
                  </Route>

                  <Route element={<ProtectedRoute permission="teachers" featureId="teachers" />}>
                    <Route path="/teachers" element={<TeachersPage />} />
                    <Route path="/teachers/deleted" element={<DeletedTeachersPage />} />
                    <Route path="/teachers/add" element={<TeacherFormPage />} />
                    <Route path="/teachers/:id/edit" element={<TeacherFormPage />} />
                  </Route>

                  <Route element={<ProtectedRoute permission="subjects" featureId="subjects" />}>
                    <Route path="/subjects" element={<SubjectsPage />} />
                  </Route>

                  <Route element={<ProtectedRoute permission="fees" featureId="fees" />}>
                    <Route path="/fees" element={<FeesPage />} />
                    <Route path="/payroll" element={<PayrollExpensesPage />} />
                  </Route>

                  <Route element={<ProtectedRoute permission="payments" featureId="payments" />}>
                    <Route path="/payments" element={<PaymentsPage />} />
                    <Route path="/payments/new" element={<PaymentFormPage />} />
                  </Route>

                  <Route element={<ProtectedRoute permission="attendance" featureId="attendance" />}>
                    <Route path="/attendance" element={<AttendancePage />} />
                  </Route>

                  <Route element={<ProtectedRoute permission="exams" featureId="examinations" />}>
                    <Route path="/examinations" element={<ExaminationsPage />} />
                  </Route>

                  <Route element={<ProtectedRoute permission="results" featureId="results" />}>
                    <Route path="/results" element={<ResultsPage />} />
                  </Route>

                  <Route element={<ProtectedRoute permission="reports" featureId="reports" />}>
                    <Route path="/reports" element={<ReportsPage />} />
                  </Route>

                  <Route element={<ProtectedRoute permission="notifications" featureId="notifications" />}>
                    <Route path="/notifications" element={<NotificationsPage />} />
                  </Route>

                  <Route element={<ProtectedRoute permission="backup" featureId="backup" />}>
                    <Route path="/backup" element={<BackupPage />} />
                  </Route>
                </Route>
              </Route>

              {/* Default redirects */}
              <Route path="/" element={<RootRedirect />} />
              <Route path="*" element={<RootRedirect />} />
                </Routes>
              </Suspense>
            </ToastProvider>
          </AppProvider>
        </AuthProvider>
      </HashRouter>
    </ErrorBoundary>
  );
}
