import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppProvider } from './context/AppContext';
import { ToastProvider } from './context/ToastContext';
import { GlobalSelectEnhancer } from './components/ui/GlobalSelectEnhancer';
import { MainLayout } from './components/layout/MainLayout';
import { CreatorLayout } from './components/layout/CreatorLayout';
import { ProtectedRoute, CreatorRoute, PublicRoute } from './components/layout/ProtectedRoute';

import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import StudentsPage from './pages/students/StudentsPage';
import StudentProfilePage from './pages/students/StudentProfilePage';
import StudentFormPage from './pages/students/StudentFormPage';
import DeletedStudentsPage from './pages/students/DeletedStudentsPage';
import ClassesPage from './pages/classes/ClassesPage';
import TeachersPage from './pages/teachers/TeachersPage';
import TeacherFormPage from './pages/teachers/TeacherFormPage';
import DeletedTeachersPage from './pages/teachers/DeletedTeachersPage';
import FeesPage from './pages/fees/FeesPage';
import PaymentsPage from './pages/fees/PaymentsPage';
import PaymentFormPage from './pages/fees/PaymentFormPage';
import AttendancePage from './pages/attendance/AttendancePage';
import AdmissionsPage from './pages/admissions/AdmissionsPage';
import AdmissionFormPage from './pages/admissions/AdmissionFormPage';
import SubjectsPage from './pages/subjects/SubjectsPage';
import ExaminationsPage from './pages/examinations/ExaminationsPage';
import ResultsPage from './pages/results/ResultsPage';
import ReportsPage from './pages/reports/ReportsPage';
import NotificationsPage from './pages/notifications/NotificationsPage';
import BackupPage from './pages/backup/BackupPage';
import SettingsPage from './pages/settings/SettingsPage';
import TimetablePage from './pages/academic/TimetablePage';
import PayrollExpensesPage from './pages/finance/PayrollExpensesPage';
import PromotionsPage from './pages/students/PromotionsPage';
import DocumentsPage from './pages/documents/DocumentsPage';

// Creator Pages
import CreatorDashboardPage from './pages/creator/CreatorDashboardPage';
import CreatorSchoolsPage from './pages/creator/CreatorSchoolsPage';
import CreatorSuperAdminsPage from './pages/creator/CreatorSuperAdminsPage';
import CreatorFeaturesPage from './pages/creator/CreatorFeaturesPage';
import CreatorSessionsPage from './pages/creator/CreatorSessionsPage';
import CreatorActiveUsersPage from './pages/creator/CreatorActiveUsersPage';
import CreatorAuditPage from './pages/creator/CreatorAuditPage';
import CreatorBackupPage from './pages/creator/CreatorBackupPage';
import CreatorSettingsPage from './pages/creator/CreatorSettingsPage';

function RootRedirect() {
  const { isCreator, impersonatedSchoolId } = useAuth();
  if (isCreator && !impersonatedSchoolId) {
    return <Navigate to="/creator/dashboard" replace />;
  }
  return <Navigate to="/dashboard" replace />;
}

export default function App() {
  return (
    <HashRouter>
      <AuthProvider>
        <AppProvider>
          <ToastProvider>
            <GlobalSelectEnhancer />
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
          </ToastProvider>
        </AppProvider>
      </AuthProvider>
    </HashRouter>
  );
}
