import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export function StudentRoute({ children }) {
  const { student, studentLoading } = useAuth();
  const location = useLocation();

  if (studentLoading) {
    return (
      <div className="loading-screen">
        <div className="spinner" />
        <span>Verifying student session and registered device…</span>
      </div>
    );
  }

  if (!student) {
    const next = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }

  return children;
}

export function AdminRoute({ children }) {
  const { admin, adminLoading } = useAuth();

  if (adminLoading) {
    return (
      <div className="loading-screen">
        <div className="spinner" />
        <span>Verifying administrator session…</span>
      </div>
    );
  }

  if (!admin) {
    return <Navigate to="/admin/login" replace />;
  }

  return children;
}
