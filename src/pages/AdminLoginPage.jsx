import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, Shield } from 'lucide-react';
import { apiFetch } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { BrandMark } from '../components/Layout.jsx';
import { PasswordInput } from '../components/PasswordInput.jsx';

export default function AdminLoginPage() {
  const { setAdminSession } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiFetch('/api/admin/login', {
        method: 'POST',
        body: { email: email.trim(), password },
      });
      setAdminSession(data.admin);
      navigate('/admin', { replace: true });
    } catch (err) {
      setError(err.message || 'Invalid administrator credentials.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="wrap">
        <header className="topbar">
          <Link className="brand" to="/login">
            <BrandMark />
            CHEMISTRY LAB
            <span className="admin-badge"><Shield size={11} /> Admin</span>
          </Link>
          <Link to="/login" className="btn btn--secondary btn--sm">Student Portal</Link>
        </header>

        <main>
          <section className="auth-card auth-card--single">
            <h1>Administrator Sign In</h1>
            <p className="auth-card__sub">
              Restricted portal for managing approved student records, registered devices, replacement requests, and practical availability.
            </p>

            {error && (
              <div className="alert alert--error" role="alert">
                <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{error}</span>
              </div>
            )}

            <form className="form-stack" onSubmit={handleSubmit}>
              <div className="field">
                <label htmlFor="admin-email">Administrator Email</label>
                <input
                  id="admin-email"
                  type="email"
                  autoComplete="username"
                  placeholder="admin@university.edu"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="admin-password">Password</label>
                <PasswordInput
                  id="admin-password"
                  autoComplete="current-password"
                  placeholder="Enter administrator password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>

              <button id="btn-admin-login-submit" type="submit" className="btn btn--primary btn--full" disabled={loading}>
                {loading ? 'Signing in…' : 'Sign In to Admin Console'}
              </button>
            </form>

            <div className="auth-links">
              <Link to="/login">← Return to Student Sign In</Link>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
