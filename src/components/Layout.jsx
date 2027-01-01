import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Laptop, LogOut, Shield } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

export function BrandMark() {
  return (
    <span className="brand__mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 3h6M10 3v6.2L4.8 18a2 2 0 0 0 1.7 3h11a2 2 0 0 0 1.7-3L14 9.2V3" />
        <path d="M7.3 15h9.4M9 18h.01M14 17h.01" />
      </svg>
    </span>
  );
}

export function StudentLayout({ children }) {
  const { student, device, logoutStudent } = useAuth();
  const navigate = useNavigate();

  async function handleLogout() {
    await logoutStudent();
    navigate('/login');
  }

  return (
    <div className="page-shell">
      <div className="wrap">
        <header className="topbar">
          <Link className="brand" to="/dashboard" aria-label="Chemistry Lab home">
            <BrandMark />
            CHEMISTRY LAB
          </Link>

          <nav className="topbar__nav" aria-label="Student navigation">
            <NavLink to="/dashboard" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              Practicals
            </NavLink>
            <NavLink to="/devices" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              My Devices
            </NavLink>
            <NavLink to="/device-requests" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              Replacements
            </NavLink>
            <NavLink to="/settings" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              Account
            </NavLink>
          </nav>

          <div className="topbar__right">
            {device && (
              <span className="device-pill" title={`Registered device: ${device.device_name} (Slot ${device.slot_number}/2)`}>
                <span className="device-pill__dot" />
                <Laptop size={13} />
                {device.device_name}
              </span>
            )}
            <button id="btn-student-logout" type="button" className="btn btn--ghost btn--sm" onClick={handleLogout}>
              <LogOut size={14} />
              Sign out
            </button>
          </div>
        </header>
      </div>

      <main className="page-main">
        <div className="wrap">{children}</div>
      </main>

      <div className="wrap">
        <footer className="footer">
          <span className="footer__brand">University Virtual Practical Lab</span>
          <span>
            Signed in as <strong>{student?.full_name}</strong> ({student?.student_id})
          </span>
          <Link to="/admin/login" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Shield size={13} /> Admin Portal
          </Link>
        </footer>
      </div>
    </div>
  );
}

export function AdminLayout({ children, onLogout }) {
  const { admin } = useAuth();
  return (
    <div className="page-shell">
      <div className="wrap">
        <header className="topbar topbar--admin">
          <Link className="brand" to="/admin" aria-label="Lab Admin Dashboard">
            <BrandMark />
            CHEMISTRY LAB
            <span className="admin-badge"><Shield size={11} /> Admin</span>
          </Link>

          <div className="topbar__right topbar__right--admin">
            <span className="admin-user-label" title={`${admin?.full_name || ''} (${admin?.email || ''})`}>
              {admin?.full_name} ({admin?.email})
            </span>
            <div className="action-group">
              <Link to="/dashboard" className="btn btn--secondary btn--sm">
                Student View
              </Link>
              <button id="btn-admin-logout" type="button" className="btn btn--ghost btn--sm" onClick={onLogout}>
                <LogOut size={14} />
                Sign out
              </button>
            </div>
          </div>
        </header>
      </div>

      <main className="page-main">
        <div className="wrap">{children}</div>
      </main>

      <div className="wrap">
        <footer className="footer">
          <span className="footer__brand">University Virtual Practical Lab — Administrator Console</span>
          <span>Demonstration Mode · No payment processing</span>
        </footer>
      </div>
    </div>
  );
}
