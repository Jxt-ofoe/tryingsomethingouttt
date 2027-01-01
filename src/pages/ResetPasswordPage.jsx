import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '../api/client.js';
import { BrandMark } from '../components/Layout.jsx';
import { PasswordInput } from '../components/PasswordInput.jsx';

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const initialToken = searchParams.get('token') || '';
  const [mode, setMode] = useState(initialToken ? 'confirm' : 'request');

  const [studentId, setStudentId] = useState('');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function handleRequest(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setLoading(true);
    try {
      const data = await apiFetch('/api/auth/password-reset/request', {
        method: 'POST',
        body: { student_id: studentId.trim(), email: email.trim() },
      });
      setSuccess(data.message);
    } catch (err) {
      setError(err.message || 'Unable to submit password reset request.');
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirm(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch('/api/auth/password-reset/confirm', {
        method: 'POST',
        body: { token: token.trim(), new_password: newPassword },
      });
      setSuccess(data.message);
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err.message || 'Could not reset password.');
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
          </Link>
          <Link to="/login" className="btn btn--secondary btn--sm">Back to Sign In</Link>
        </header>

        <main>
          <section className="auth-card auth-card--single">
            <h1>Password Reset</h1>
            <p className="auth-card__sub">
              {mode === 'request'
                ? 'Request a secure password reset or paste a reset token issued by your lab administrator.'
                : 'Enter your one-time reset token and choose a new strong password.'}
            </p>

            <div className="tabs" style={{ marginBottom: 18 }}>
              <button
                type="button"
                className={`tab-btn${mode === 'request' ? ' active' : ''}`}
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => { setMode('request'); setError(''); setSuccess(''); }}
              >
                Request Reset
              </button>
              <button
                type="button"
                className={`tab-btn${mode === 'confirm' ? ' active' : ''}`}
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => { setMode('confirm'); setError(''); setSuccess(''); }}
              >
                Use Reset Token
              </button>
            </div>

            {error && (
              <div className="alert alert--error" role="alert">
                <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{error}</span>
              </div>
            )}
            {success && (
              <div className="alert alert--success" role="status">
                <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{success}</span>
              </div>
            )}

            {mode === 'request' ? (
              <form className="form-stack" onSubmit={handleRequest}>
                <div className="field">
                  <label htmlFor="reset-student-id">University Student ID</label>
                  <input
                    id="reset-student-id"
                    type="text"
                    placeholder="e.g. UG2027001"
                    value={studentId}
                    onChange={(e) => setStudentId(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="reset-email">Registered Email Address</label>
                  <input
                    id="reset-email"
                    type="email"
                    placeholder="name@university.edu"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>
                <button id="btn-reset-request" type="submit" className="btn btn--primary btn--full" disabled={loading}>
                  {loading ? 'Submitting…' : 'Request Password Reset'}
                </button>
              </form>
            ) : (
              <form className="form-stack" onSubmit={handleConfirm}>
                <div className="field">
                  <label htmlFor="reset-token">Reset Token</label>
                  <input
                    id="reset-token"
                    type="text"
                    className="mono"
                    placeholder="Paste one-time reset token"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="reset-new-pw">New Password</label>
                  <PasswordInput
                    id="reset-new-pw"
                    autoComplete="new-password"
                    placeholder="Minimum 10 chars, upper, lower, number"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="reset-confirm-pw">Confirm New Password</label>
                  <PasswordInput
                    id="reset-confirm-pw"
                    autoComplete="new-password"
                    placeholder="Re-enter new password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                  />
                </div>
                <button id="btn-reset-confirm" type="submit" className="btn btn--primary btn--full" disabled={loading}>
                  {loading ? 'Updating password…' : 'Reset Password'}
                </button>
              </form>
            )}

            <div className="auth-links">
              <Link to="/login">Return to Student Sign In</Link>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
