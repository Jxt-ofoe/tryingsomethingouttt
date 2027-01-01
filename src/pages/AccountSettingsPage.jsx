import { useState } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { apiFetch, formatDate, formatDateTime } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { StudentLayout } from '../components/Layout.jsx';

export default function AccountSettingsPage() {
  const { student, refreshStudent } = useAuth();
  const [fullName, setFullName] = useState(student?.full_name || '');
  const [department, setDepartment] = useState(student?.department || '');
  const [profileMsg, setProfileMsg] = useState('');
  const [profileErr, setProfileErr] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [pwErr, setPwErr] = useState('');
  const [pwSaving, setPwSaving] = useState(false);

  async function handleProfileSave(e) {
    e.preventDefault();
    setProfileErr('');
    setProfileMsg('');
    setProfileSaving(true);
    try {
      await apiFetch('/api/student/profile', {
        method: 'PATCH',
        body: { full_name: fullName.trim(), department: department.trim() },
      });
      await refreshStudent();
      setProfileMsg('Profile details updated.');
    } catch (err) {
      setProfileErr(err.message || 'Could not update profile.');
    } finally {
      setProfileSaving(false);
    }
  }

  async function handlePasswordSave(e) {
    e.preventDefault();
    setPwErr('');
    setPwMsg('');
    if (newPassword !== confirmPassword) {
      setPwErr('New passwords do not match.');
      return;
    }
    setPwSaving(true);
    try {
      const data = await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: { current_password: currentPassword, new_password: newPassword },
      });
      setPwMsg(data.message || 'Password updated successfully.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setPwErr(err.message || 'Could not update password.');
    } finally {
      setPwSaving(false);
    }
  }

  return (
    <StudentLayout>
      <div className="page-header">
        <div>
          <h1>Account Settings</h1>
          <p>Review your university account information and manage your password.</p>
        </div>
      </div>

      <div className="two-col-panels">
        <div className="panel">
          <div className="panel__head">
            <h2>Student Profile</h2>
            <span className={`badge badge--${student?.status || 'active'}`}>{student?.status}</span>
          </div>

          <div className="device-card__meta" style={{ borderTop: 'none', paddingTop: 0, marginBottom: 18 }}>
            <div>
              University Student ID
              <strong className="mono">{student?.student_id}</strong>
            </div>
            <div>
              Email Address
              <strong>{student?.email || '—'}</strong>
            </div>
            <div>
              Registration Date
              <strong>{formatDate(student?.registered_at)}</strong>
            </div>
            <div>
              Last Sign In
              <strong>{formatDateTime(student?.last_login_at)}</strong>
            </div>
          </div>

          {profileErr && (
            <div className="alert alert--error" role="alert">
              <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{profileErr}</span>
            </div>
          )}
          {profileMsg && (
            <div className="alert alert--success" role="status">
              <CheckCircle2 size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{profileMsg}</span>
            </div>
          )}

          <form className="form-stack" onSubmit={handleProfileSave}>
            <div className="field">
              <label htmlFor="settings-name">Full Name</label>
              <input
                id="settings-name"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="settings-dept">Department</label>
              <input
                id="settings-dept"
                type="text"
                placeholder="e.g. Chemistry"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
              />
            </div>
            <button id="btn-save-profile" type="submit" className="btn btn--secondary" disabled={profileSaving}>
              {profileSaving ? 'Saving…' : 'Save Profile'}
            </button>
          </form>
        </div>

        <div className="panel">
          <div className="panel__head">
            <h2>Change Password</h2>
          </div>

          {pwErr && (
            <div className="alert alert--error" role="alert">
              <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{pwErr}</span>
            </div>
          )}
          {pwMsg && (
            <div className="alert alert--success" role="status">
              <CheckCircle2 size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{pwMsg}</span>
            </div>
          )}

          <form className="form-stack" onSubmit={handlePasswordSave}>
            <div className="field">
              <label htmlFor="settings-cur-pw">Current Password</label>
              <input
                id="settings-cur-pw"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="settings-new-pw">New Password</label>
              <input
                id="settings-new-pw"
                type="password"
                autoComplete="new-password"
                placeholder="Min 10 chars, upper, lower, number"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="settings-confirm-pw">Confirm New Password</label>
              <input
                id="settings-confirm-pw"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </div>
            <button id="btn-change-password" type="submit" className="btn btn--primary" disabled={pwSaving}>
              {pwSaving ? 'Updating…' : 'Update Password'}
            </button>
            <span className="field__hint">Changing your password signs out all other active device sessions.</span>
          </form>
        </div>
      </div>
    </StudentLayout>
  );
}
