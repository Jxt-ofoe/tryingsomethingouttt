import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { AdminRoute, StudentRoute } from './components/ProtectedRoute.jsx';
import LoginPage from './pages/LoginPage.jsx';
import RegisterPage from './pages/RegisterPage.jsx';
import ResetPasswordPage from './pages/ResetPasswordPage.jsx';
import StudentDashboard from './pages/StudentDashboard.jsx';
import PracticalViewer from './pages/PracticalViewer.jsx';
import MyDevicesPage from './pages/MyDevicesPage.jsx';
import DeviceRequestPage from './pages/DeviceRequestPage.jsx';
import AccountSettingsPage from './pages/AccountSettingsPage.jsx';
import AdminLoginPage from './pages/AdminLoginPage.jsx';
import AdminDashboard from './pages/AdminDashboard.jsx';

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />

          <Route
            path="/"
            element={
              <StudentRoute>
                <StudentDashboard />
              </StudentRoute>
            }
          />
          <Route
            path="/dashboard"
            element={
              <StudentRoute>
                <StudentDashboard />
              </StudentRoute>
            }
          />
          <Route
            path="/lab/:slug"
            element={
              <StudentRoute>
                <PracticalViewer />
              </StudentRoute>
            }
          />
          <Route
            path="/devices"
            element={
              <StudentRoute>
                <MyDevicesPage />
              </StudentRoute>
            }
          />
          <Route
            path="/device-requests"
            element={
              <StudentRoute>
                <DeviceRequestPage />
              </StudentRoute>
            }
          />
          <Route
            path="/settings"
            element={
              <StudentRoute>
                <AccountSettingsPage />
              </StudentRoute>
            }
          />

          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route
            path="/admin"
            element={
              <AdminRoute>
                <AdminDashboard />
              </AdminRoute>
            }
          />

          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
