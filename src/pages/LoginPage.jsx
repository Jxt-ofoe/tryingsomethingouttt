import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Laptop, Lock, Shield, ShieldCheck, Smartphone } from 'lucide-react';
import { apiFetch, formatDateTime } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { BrandMark } from '../components/Layout.jsx';
import { PasswordInput } from '../components/PasswordInput.jsx';

export default function LoginPage() {
  const { setStudentSession } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [studentId, setStudentId] = useState('');
  const [password, setPassword] = useState('');
  const [deviceLabel, setDeviceLabel] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Blocked 3rd-device state
  const [blockedInfo, setBlockedInfo] = useState(null);
  const [selectedOldDevice, setSelectedOldDevice] = useState('');
  const [replaceReason, setReplaceReason] = useState('');
  const [reqSubmitting, setReqSubmitting] = useState(false);
  const [reqMessage, setReqMessage] = useState('');
  const [reqError, setReqError] = useState('');

  function getSafeNext() {
    const raw = searchParams.get('next') || '';
    if (raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/login')) {
      return raw;
    }
    return '/dashboard';
  }

  async function handleLogin(e) {
    e.preventDefault();
    setError('');
    setBlockedInfo(null);
    setReqMessage('');
    setReqError('');
    setLoading(true);
    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: {
          student_id: studentId.trim(),
          password,
          device_label: deviceLabel.trim() || undefined,
        },
      });
      setStudentSession(data);
      navigate(getSafeNext(), { replace: true });
    } catch (err) {
      if (err.code === 'DEVICE_LIMIT_REACHED' && err.data) {
        setBlockedInfo(err.data);
        setSelectedOldDevice(err.data.devices?.[0]?.id || '');
      } else {
        setError(err.message || 'Unable to sign in.');
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleBlockedReplacement(e) {
    e.preventDefault();
    if (!blockedInfo?.replacement_token) return;
    setReqError('');
    setReqMessage('');
    setReqSubmitting(true);
    try {
      const res = await apiFetch('/api/student/device-requests/from-blocked-login', {
        method: 'POST',
        body: {
          replacement_token: blockedInfo.replacement_token,
          old_device_id: selectedOldDevice,
          requested_device_name: blockedInfo.attempted_device?.device_name || deviceLabel || undefined,
          requested_device_type: blockedInfo.attempted_device?.device_type || undefined,
          reason: replaceReason.trim(),
        },
      });
      setReqMessage(res.message || 'Replacement request submitted. An administrator will review it shortly.');
      setReplaceReason('');
    } catch (err) {
      setReqError(err.message || 'Could not submit replacement request.');
    } finally {
      setReqSubmitting(false);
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
            <Link to="/register" className="btn btn--secondary btn--sm">
              Activate Student Account
            </Link>
            <Link to="/admin/login" className="btn btn--ghost btn--sm">
              <Shield size={14} /> Admin Portal
            </Link>
          </div>
        </header>

        <main className="auth-main">
          <section className="auth-hero">
            <p className="eyebrow">University Virtual Laboratory</p>
            <h1>Secure access to <span>interactive chemistry.</span></h1>
            <p>
              Sign in with your approved university student ID to perform all available virtual practicals with automatic two-device account protection.
            </p>
            <ul className="auth-hero__list">
              <li>
                <span className="auth-hero__icon"><ShieldCheck size={17} /></span>
                <span><strong>Administrator-approved IDs only</strong> — accounts are activated by your university student ID with Argon2id password security.</span>
              </li>
              <li>
                <span className="auth-hero__icon"><Laptop size={17} /></span>
                <span><strong>Strict two-device limit</strong> — use up to two registered devices (for example, one laptop and one phone).</span>
              </li>
              <li>
                <span className="auth-hero__icon"><Lock size={17} /></span>
                <span><strong>No payment required</strong> — approved students can access all available practical simulations in this demonstration edition.</span>
              </li>
            </ul>
          </section>

          <section className="auth-card">
            {!blockedInfo ? (
              <>
                <h2>Student Sign In</h2>
                <p className="auth-card__sub">Enter your university student ID and password to enter the laboratory.</p>

                {error && (
                  <div className="alert alert--error" role="alert">
                    <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{error}</span>
                  </div>
                )}

                <form className="form-stack" onSubmit={handleLogin}>
                  <div className="field">
                    <label htmlFor="login-student-id">University Student ID</label>
                    <input
                      id="login-student-id"
                      type="text"
                      autoComplete="username"
                      placeholder="e.g. UG2027001"
                      value={studentId}
                      onChange={(e) => setStudentId(e.target.value)}
                      required
                    />
                  </div>

                  <div className="field">
                    <label htmlFor="login-password">Password</label>
                    <PasswordInput
                      id="login-password"
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                  </div>

                  <div className="field">
                    <label htmlFor="login-device-label">Device Name (optional for new device)</label>
                    <input
                      id="login-device-label"
                      type="text"
                      maxLength={60}
                      placeholder="e.g. My Study Laptop"
                      value={deviceLabel}
                      onChange={(e) => setDeviceLabel(e.target.value)}
                    />
                    <span className="field__hint">Helps you recognize this device under My Devices.</span>
                  </div>

                  <button id="btn-login-submit" type="submit" className="btn btn--primary btn--full" disabled={loading}>
                    {loading ? 'Verifying credentials & device…' : 'Sign In to Lab'}
                  </button>
                </form>

                <div className="auth-links">
                  <span>First time here? <Link to="/register">Register with your student ID</Link></span>
                  <span><Link to="/reset-password">Forgot your password?</Link></span>
                </div>
              </>
            ) : (
              <>
                <h2>Device Limit Reached</h2>
                <p className="auth-card__sub">
                  Your account already has <strong>2 active registered devices</strong>. A third device cannot be registered automatically.
                </p>

                <div className="alert alert--warn" role="alert">
                  <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{blockedInfo.error}</span>
                </div>

                {reqMessage ? (
                  <div className="alert alert--success" role="status">
                    <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{reqMessage}</span>
                  </div>
                ) : (
                  <form className="form-stack" onSubmit={handleBlockedReplacement}>
                    {reqError && (
                      <div className="alert alert--error" role="alert">
                        <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                        <span>{reqError}</span>
                      </div>
                    )}

                    <div className="field">
                      <label htmlFor="blocked-old-device">Select the registered device to replace</label>
                      <select
                        id="blocked-old-device"
                        value={selectedOldDevice}
                        onChange={(e) => setSelectedOldDevice(e.target.value)}
                        required
                      >
                        {(blockedInfo.devices || []).map((d) => (
                          <option key={d.id} value={d.id}>
                            Slot {d.slot_number}: {d.device_name} ({d.device_type}) — last active {formatDateTime(d.last_active_at)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="field">
                      <label htmlFor="blocked-reason">Reason for replacement</label>
                      <textarea
                        id="blocked-reason"
                        placeholder="Example: My previous laptop stopped working and I am using a new computer for lab practicals."
                        value={replaceReason}
                        onChange={(e) => setReplaceReason(e.target.value)}
                        minLength={10}
                        required
                      />
                    </div>

                    <button id="btn-blocked-submit" type="submit" className="btn btn--primary btn--full" disabled={reqSubmitting}>
                      {reqSubmitting ? 'Submitting request…' : 'Submit Replacement Request'}
                    </button>
                  </form>
                )}

                <div style={{ marginTop: 14 }}>
                  <p className="field__hint" style={{ marginBottom: 8 }}>Currently registered devices:</p>
                  <div className="form-stack" style={{ gap: 8 }}>
                    {(blockedInfo.devices || []).map((d) => (
                      <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', border: '1px solid var(--line)', borderRadius: 12, fontSize: '0.82rem' }}>
                        {d.device_type === 'mobile' ? <Smartphone size={15} /> : <Laptop size={15} />}
                        <div>
                          <strong>{d.device_name}</strong>
                          <div className="muted">Slot {d.slot_number} · Active {formatDateTime(d.last_active_at)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="auth-links">
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => {
                      setBlockedInfo(null);
                      setReqMessage('');
                      setReqError('');
                    }}
                  >
                    Back to Sign In
                  </button>
                </div>
              </>
            )}
          </section>
        </main>

        <footer className="footer">
          <span className="footer__brand">Chemistry Lab</span>
          <span>Observe · Experiment · Discover</span>
        </footer>
      </div>
    </div>
  );
}
