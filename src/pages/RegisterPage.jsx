import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Check, CheckCircle2, Shield } from 'lucide-react';
import { apiFetch } from '../api/client.js';
import { BrandMark } from '../components/Layout.jsx';
import { PasswordInput } from '../components/PasswordInput.jsx';

export default function RegisterPage() {
  const [studentId, setStudentId] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const checks = {
    length: password.length >= 10,
    lower: /[a-z]/.test(password),
    upper: /[A-Z]/.test(password),
    digit: /\d/.test(password),
  };
  const passwordValid = checks.length && checks.lower && checks.upper && checks.digit;

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!passwordValid) {
      setError('Please choose a password that meets all four security requirements.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const data = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: {
          student_id: studentId.trim(),
          full_name: fullName.trim(),
          email: email.trim(),
          password,
        },
      });
      setSuccess(data.message || 'Account activated! You may now sign in.');
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err.message || 'Registration failed.');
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
          <div className="topbar__right">
            <Link to="/login" className="btn btn--secondary btn--sm">Sign In</Link>
            <Link to="/admin/login" className="btn btn--ghost btn--sm">
              <Shield size={14} /> Admin Portal
            </Link>
          </div>
        </header>

        <main>
          <section className="auth-card auth-card--single">
            <h1>Student Registration</h1>
            <p className="auth-card__sub">
              Only university student IDs pre-approved by the laboratory administrator can complete registration.
            </p>

            {error && (
              <div className="alert alert--error" role="alert">
                <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{error}</span>
              </div>
            )}

            {success ? (
              <div>
                <div className="alert alert--success" role="status">
                  <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{success}</span>
                </div>
                <Link id="btn-go-login" to="/login" className="btn btn--primary btn--full">
                  Continue to Sign In
                </Link>
              </div>
            ) : (
              <form className="form-stack" onSubmit={handleSubmit}>
                <div className="field">
                  <label htmlFor="reg-student-id">University Student ID</label>
                  <input
                    id="reg-student-id"
                    type="text"
                    placeholder="e.g. UG2027001"
                    value={studentId}
                    onChange={(e) => setStudentId(e.target.value)}
                    required
                  />
                </div>

                <div className="field">
                  <label htmlFor="reg-full-name">Full Name</label>
                  <input
                    id="reg-full-name"
                    type="text"
                    autoComplete="name"
                    placeholder="Enter your full name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                  />
                </div>

                <div className="field">
                  <label htmlFor="reg-email">University Email Address</label>
                  <input
                    id="reg-email"
                    type="email"
                    autoComplete="email"
                    placeholder="name@university.edu"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>

                <div className="field">
                  <label htmlFor="reg-password">Create Password</label>
                  <PasswordInput
                    id="reg-password"
                    autoComplete="new-password"
                    placeholder="Minimum 10 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <ul className="pw-checklist">
                    <li className={checks.length ? 'ok' : ''}><Check size={12} /> 10+ characters</li>
                    <li className={checks.upper ? 'ok' : ''}><Check size={12} /> Uppercase letter</li>
                    <li className={checks.lower ? 'ok' : ''}><Check size={12} /> Lowercase letter</li>
                    <li className={checks.digit ? 'ok' : ''}><Check size={12} /> Number (0–9)</li>
                  </ul>
                </div>

                <div className="field">
                  <label htmlFor="reg-confirm-password">Confirm Password</label>
                  <PasswordInput
                    id="reg-confirm-password"
                    autoComplete="new-password"
                    placeholder="Re-enter your password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                  />
                </div>

                <button id="btn-register-submit" type="submit" className="btn btn--primary btn--full" disabled={loading}>
                  {loading ? 'Activating account…' : 'Activate Account'}
                </button>
              </form>
            )}

            <div className="auth-links">
              <span>Already registered? <Link to="/login">Sign in here</Link></span>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
