import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  FlaskConical,
  KeyRound,
  Laptop,
  LayoutDashboard,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, formatDateTime } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { AdminLayout } from '../components/Layout.jsx';
import { FormattedTitle } from '../components/FormattedTitle.jsx';

export default function AdminDashboard() {
  const { logoutAdmin } = useAuth();
  const navigate = useNavigate();

  const [tab, setTab] = useState('overview');
  const [banner, setBanner] = useState({ type: '', text: '' });

  // Overview
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(true);

  // Students
  const [students, setStudents] = useState([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [studentStatusFilter, setStudentStatusFilter] = useState('');
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [newStudent, setNewStudent] = useState({ student_id: '', full_name: '', email: '', department: '' });
  const [csvText, setCsvText] = useState('');
  const [csvResult, setCsvResult] = useState(null);

  // Student Profile Modal
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [studentDetailLoading, setStudentDetailLoading] = useState(false);
  const [issuedReset, setIssuedReset] = useState(null);

  // Devices & Requests
  const [devices, setDevices] = useState([]);
  const [requests, setRequests] = useState([]);
  const [deviceFilter, setDeviceFilter] = useState('');
  const [requestFilter, setRequestFilter] = useState('');
  const [reviewNotes, setReviewNotes] = useState({});

  // Practicals
  const [practicals, setPracticals] = useState([]);

  // Audit logs
  const [logs, setLogs] = useState([]);
  const [suspiciousOnly, setSuspiciousOnly] = useState(false);

  const flash = (type, text) => setBanner({ type, text });

  const handleAdminAuthError = useCallback((err) => {
    if (err.status === 401) {
      navigate('/admin/login', { replace: true });
      return true;
    }
    return false;
  }, [navigate]);

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    try {
      const data = await apiFetch('/api/admin/overview');
      setOverview(data);
    } catch (err) {
      if (!handleAdminAuthError(err)) flash('error', err.message);
    } finally {
      setOverviewLoading(false);
    }
  }, [handleAdminAuthError]);

  const loadStudents = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (studentSearch.trim()) params.set('search', studentSearch.trim());
      if (studentStatusFilter) params.set('status', studentStatusFilter);
      const data = await apiFetch(`/api/admin/students?${params.toString()}`);
      setStudents(data.students || []);
    } catch (err) {
      if (!handleAdminAuthError(err)) flash('error', err.message);
    }
  }, [studentSearch, studentStatusFilter, handleAdminAuthError]);

  const loadDevicesAndRequests = useCallback(async () => {
    try {
      const dParams = new URLSearchParams();
      if (deviceFilter) dParams.set('status', deviceFilter);
      const rParams = new URLSearchParams();
      if (requestFilter) rParams.set('status', requestFilter);
      const [dRes, rRes] = await Promise.all([
        apiFetch(`/api/admin/devices?${dParams.toString()}`),
        apiFetch(`/api/admin/device-requests?${rParams.toString()}`),
      ]);
      setDevices(dRes.devices || []);
      setRequests(rRes.requests || []);
    } catch (err) {
      if (!handleAdminAuthError(err)) flash('error', err.message);
    }
  }, [deviceFilter, requestFilter, handleAdminAuthError]);

  const loadPracticals = useCallback(async () => {
    try {
      const data = await apiFetch('/api/admin/practicals');
      setPracticals(data.practicals || []);
    } catch (err) {
      if (!handleAdminAuthError(err)) flash('error', err.message);
    }
  }, [handleAdminAuthError]);

  const loadLogs = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: '100' });
      if (suspiciousOnly) params.set('suspicious', 'true');
      const data = await apiFetch(`/api/admin/activity-logs?${params.toString()}`);
      setLogs(data.logs || []);
    } catch (err) {
      if (!handleAdminAuthError(err)) flash('error', err.message);
    }
  }, [suspiciousOnly, handleAdminAuthError]);

  useEffect(() => {
    if (tab === 'overview') loadOverview();
    else if (tab === 'students') loadStudents();
    else if (tab === 'devices') loadDevicesAndRequests();
    else if (tab === 'practicals') loadPracticals();
    else if (tab === 'logs') loadLogs();
  }, [tab, loadOverview, loadStudents, loadDevicesAndRequests, loadPracticals, loadLogs]);

  async function handleLogout() {
    await logoutAdmin();
    navigate('/admin/login');
  }

  async function openStudentDetail(studentRowId) {
    setIssuedReset(null);
    setStudentDetailLoading(true);
    try {
      const data = await apiFetch(`/api/admin/students/${studentRowId}`);
      setSelectedStudent(data);
    } catch (err) {
      flash('error', err.message);
    } finally {
      setStudentDetailLoading(false);
    }
  }

  async function handleAddStudent(e) {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/students', {
        method: 'POST',
        body: {
          student_id: newStudent.student_id.trim(),
          full_name: newStudent.full_name.trim(),
          email: newStudent.email.trim() || undefined,
          department: newStudent.department.trim() || undefined,
        },
      });
      setNewStudent({ student_id: '', full_name: '', email: '', department: '' });
      setShowAddStudent(false);
      flash('success', 'Student ID added. The student can now complete registration.');
      await loadStudents();
      await loadOverview();
    } catch (err) {
      flash('error', err.message);
    }
  }

  async function handleCsvFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
  }

  async function handleCsvImport(e) {
    e.preventDefault();
    setCsvResult(null);
    try {
      const res = await apiFetch('/api/admin/students/import-csv', {
        method: 'POST',
        body: { csvText },
      });
      setCsvResult(res);
      flash('success', `Imported ${res.imported} student(s). Skipped ${res.skipped} duplicate(s).`);
      await loadStudents();
      await loadOverview();
    } catch (err) {
      flash('error', err.message);
    }
  }

  async function handleToggleStudentStatus(studentObj) {
    const nextStatus = studentObj.status === 'suspended' ? 'active' : 'suspended';
    try {
      await apiFetch(`/api/admin/students/${studentObj.id}/status`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      flash('success', `Account ${studentObj.student_id} is now ${nextStatus}.`);
      await loadStudents();
      if (selectedStudent?.student?.id === studentObj.id) {
        await openStudentDetail(studentObj.id);
      }
      await loadOverview();
    } catch (err) {
      flash('error', err.message);
    }
  }

  async function handleIssueReset(studentObj) {
    try {
      const res = await apiFetch(`/api/admin/students/${studentObj.id}/reset-password`, {
        method: 'POST',
      });
      setIssuedReset(res);
      flash('success', `Generated one-time reset link for ${studentObj.student_id} and revoked active sessions.`);
      if (selectedStudent?.student?.id === studentObj.id) {
        const refreshed = await apiFetch(`/api/admin/students/${studentObj.id}`);
        setSelectedStudent(refreshed);
      }
    } catch (err) {
      flash('error', err.message);
    }
  }

  async function handleRevokeAllSessions(studentObj) {
    try {
      const res = await apiFetch(`/api/admin/students/${studentObj.id}/revoke-sessions`, {
        method: 'POST',
      });
      flash('success', `Revoked ${res.revoked_count} active session(s) for ${studentObj.student_id}.`);
      await loadStudents();
      if (selectedStudent?.student?.id === studentObj.id) {
        await openStudentDetail(studentObj.id);
      }
    } catch (err) {
      flash('error', err.message);
    }
  }

  async function handleRevokeSingleSession(sessionId, studentRowId) {
    try {
      await apiFetch(`/api/admin/sessions/${sessionId}/revoke`, { method: 'POST' });
      flash('success', 'Session revoked immediately.');
      if (studentRowId) await openStudentDetail(studentRowId);
      if (tab === 'devices') await loadDevicesAndRequests();
      await loadOverview();
    } catch (err) {
      flash('error', err.message);
    }
  }

  async function handleRemoveDevice(deviceId, studentRowId) {
    try {
      await apiFetch(`/api/admin/devices/${deviceId}`, {
        method: 'DELETE',
        body: { reason: 'Removed by administrator' },
      });
      flash('success', 'Registered device removed and its active session was revoked.');
      if (studentRowId) await openStudentDetail(studentRowId);
      await loadDevicesAndRequests();
      await loadOverview();
    } catch (err) {
      flash('error', err.message);
    }
  }

  async function handleReviewRequest(reqId, action) {
    try {
      const note = (reviewNotes[reqId] || '').trim() || undefined;
      await apiFetch(`/api/admin/device-requests/${reqId}/${action}`, {
        method: 'POST',
        body: { admin_note: note },
      });
      flash(
        'success',
        action === 'approve'
          ? 'Device replacement approved. Old device deactivated and its sessions revoked.'
          : 'Device replacement request rejected.',
      );
      await loadDevicesAndRequests();
      await loadOverview();
    } catch (err) {
      flash('error', err.message);
    }
  }

  async function handleTogglePractical(practical) {
    try {
      await apiFetch(`/api/admin/practicals/${practical.id}`, {
        method: 'PATCH',
        body: { is_enabled: !practical.is_enabled },
      });
      flash('success', `${practical.title} is now ${!practical.is_enabled ? 'enabled' : 'disabled'}.`);
      await loadPracticals();
    } catch (err) {
      flash('error', err.message);
    }
  }

  const stats = overview?.stats || {};

  return (
    <AdminLayout onLogout={handleLogout}>
      <div className="page-header">
        <div>
          <h1>Administrator Dashboard</h1>
          <p>Manage pre-approved student accounts, two-device enforcement, replacement requests, and practical availability.</p>
        </div>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={() => {
            if (tab === 'overview') loadOverview();
            else if (tab === 'students') loadStudents();
            else if (tab === 'devices') loadDevicesAndRequests();
            else if (tab === 'practicals') loadPracticals();
            else if (tab === 'logs') loadLogs();
          }}
        >
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {banner.text && (
        <div className={`alert alert--${banner.type === 'error' ? 'error' : 'success'}`} role="status">
          {banner.type === 'error' ? <AlertCircle size={18} style={{ flexShrink: 0 }} /> : <CheckCircle2 size={18} style={{ flexShrink: 0 }} />}
          <span style={{ flex: 1 }}>{banner.text}</span>
          <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => setBanner({ type: '', text: '' })} aria-label="Dismiss message">
            <X size={14} />
          </button>
        </div>
      )}

      <nav className="tabs" aria-label="Admin sections">
        <button id="tab-overview" type="button" className={`tab-btn${tab === 'overview' ? ' active' : ''}`} onClick={() => setTab('overview')}>
          <LayoutDashboard size={15} /> Overview
        </button>
        <button id="tab-students" type="button" className={`tab-btn${tab === 'students' ? ' active' : ''}`} onClick={() => setTab('students')}>
          <Users size={15} /> Students
        </button>
        <button id="tab-devices" type="button" className={`tab-btn${tab === 'devices' ? ' active' : ''}`} onClick={() => setTab('devices')}>
          <Laptop size={15} /> Devices &amp; Requests
          {stats.pendingDeviceRequests > 0 && (
            <span className="badge badge--pending" style={{ marginLeft: 4 }}>{stats.pendingDeviceRequests}</span>
          )}
        </button>
        <button id="tab-practicals" type="button" className={`tab-btn${tab === 'practicals' ? ' active' : ''}`} onClick={() => setTab('practicals')}>
          <FlaskConical size={15} /> Practicals
        </button>
        <button id="tab-logs" type="button" className={`tab-btn${tab === 'logs' ? ' active' : ''}`} onClick={() => setTab('logs')}>
          <Activity size={15} /> Audit Logs
        </button>
      </nav>

      {/* ====================== OVERVIEW TAB ====================== */}
      {tab === 'overview' && (
        <>
          {overviewLoading && !overview ? (
            <div className="loading-screen" style={{ minHeight: 200 }}>
              <div className="spinner" />
              <span>Loading dashboard metrics…</span>
            </div>
          ) : (
            <>
              <div className="kpi-grid">
                <div className="kpi-card">
                  <div className="kpi-card__label">Total Students</div>
                  <div className="kpi-card__value">{stats.totalStudents ?? 0}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-card__label">Active Accounts</div>
                  <div className="kpi-card__value kpi-card__value--teal">{stats.activeStudents ?? 0}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-card__label">Suspended Accounts</div>
                  <div className="kpi-card__value kpi-card__value--danger">{stats.suspendedStudents ?? 0}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-card__label">Registered Devices</div>
                  <div className="kpi-card__value">{stats.totalActiveDevices ?? 0}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-card__label">Pending Student IDs</div>
                  <div className="kpi-card__value">{stats.pendingStudents ?? 0}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-card__label">Pending Device Requests</div>
                  <div className="kpi-card__value kpi-card__value--warn">{stats.pendingDeviceRequests ?? 0}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-card__label">Active Student Sessions</div>
                  <div className="kpi-card__value kpi-card__value--teal">{stats.activeSessions ?? 0}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-card__label">Suspicious Events (24h)</div>
                  <div className="kpi-card__value kpi-card__value--danger">{stats.suspiciousCount24h ?? 0}</div>
                </div>
              </div>

              <div className="two-col-panels two-col-panels--overview">
                <div className="panel">
                  <div className="panel__head">
                    <h2>Recent Login Activity</h2>
                  </div>
                  {(overview?.recentLogins || []).length === 0 ? (
                    <div className="empty-state">No logins recorded yet.</div>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table overview-table">
                        <thead>
                          <tr>
                            <th>User</th>
                            <th>Device</th>
                            <th>IP</th>
                            <th>Time</th>
                          </tr>
                        </thead>
                        <tbody>
                          {overview.recentLogins.map((ev) => (
                            <tr key={ev.id}>
                              <td>
                                <strong>{ev.full_name || (ev.event_type === 'admin_login_success' ? 'Administrator' : '—')}</strong>
                                {ev.student_id && <div className="mono muted">{ev.student_id}</div>}
                              </td>
                              <td>{ev.device_name || (ev.event_type === 'admin_login_success' ? 'Admin Console' : '—')}</td>
                              <td className="mono muted">{ev.ip_address || '—'}</td>
                              <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(ev.created_at)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="panel">
                  <div className="panel__head">
                    <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <ShieldAlert size={18} color="#b43c44" /> Suspicious Login &amp; Device Alerts
                    </h2>
                  </div>
                  {(overview?.suspiciousEvents || []).length === 0 ? (
                    <div className="empty-state">No suspicious events detected.</div>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table overview-table">
                        <thead>
                          <tr>
                            <th>Event</th>
                            <th>Severity</th>
                            <th>Student / IP</th>
                            <th>Time</th>
                          </tr>
                        </thead>
                        <tbody>
                          {overview.suspiciousEvents.map((ev) => (
                            <tr key={ev.id}>
                              <td>
                                <span className="mono">{ev.event_type}</span>
                              </td>
                              <td><span className={`badge badge--${ev.severity}`}>{ev.severity}</span></td>
                              <td>
                                {ev.student_id ? <strong className="mono">{ev.student_id}</strong> : <span className="muted">Anonymous</span>}
                                <div className="mono muted">{ev.ip_address || '—'}</div>
                              </td>
                              <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(ev.created_at)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </>
      )}

      {/* ====================== STUDENTS TAB ====================== */}
      {tab === 'students' && (
        <div className="panel">
          <div className="panel__head">
            <h2>Student Accounts</h2>
            <div className="action-group">
              <button id="btn-open-csv-import" type="button" className="btn btn--secondary btn--sm" onClick={() => { setShowCsvModal(true); setCsvResult(null); }}>
                <Upload size={14} /> Bulk CSV Import
              </button>
              <button id="btn-open-add-student" type="button" className="btn btn--primary btn--sm" onClick={() => setShowAddStudent(true)}>
                <UserPlus size={14} /> Add Student
              </button>
            </div>
          </div>

          <div className="toolbar" style={{ marginBottom: 16 }}>
            <div className="search-input">
              <Search size={15} />
              <input
                id="admin-student-search"
                type="search"
                placeholder="Search by student ID, name, or email…"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
              />
            </div>
            <select
              aria-label="Filter by student status"
              value={studentStatusFilter}
              onChange={(e) => setStudentStatusFilter(e.target.value)}
              style={{ padding: '9px 12px', borderRadius: 11, border: '1px solid var(--line-strong)', background: 'var(--white)', fontSize: '0.88rem' }}
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="pending">Pending registration</option>
              <option value="suspended">Suspended</option>
            </select>
            <button type="button" className="btn btn--secondary btn--sm" onClick={loadStudents}>
              Search
            </button>
          </div>

          {students.length === 0 ? (
            <div className="empty-state">No students match the current filter.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Student ID</th>
                    <th>Full Name</th>
                    <th>Email</th>
                    <th>Status</th>
                    <th>Devices</th>
                    <th>Sessions</th>
                    <th>Last Login</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((s) => (
                    <tr key={s.id}>
                      <td className="mono"><strong>{s.student_id}</strong></td>
                      <td>
                        {s.full_name}
                        {s.department && <div className="muted" style={{ fontSize: '0.76rem' }}>{s.department}</div>}
                      </td>
                      <td className="muted">{s.email || '—'}</td>
                      <td><span className={`badge badge--${s.status}`}>{s.status}</span></td>
                      <td>{s.active_device_count} / 2</td>
                      <td>{s.active_session_count}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(s.last_login_at)}</td>
                      <td>
                        <div className="action-group">
                          <button type="button" className="btn btn--secondary btn--sm" onClick={() => openStudentDetail(s.id)}>
                            Manage
                          </button>
                          {s.status !== 'pending' && (
                            <button
                              type="button"
                              className={`btn btn--sm ${s.status === 'suspended' ? 'btn--secondary' : 'btn--danger-soft'}`}
                              onClick={() => handleToggleStudentStatus(s)}
                            >
                              {s.status === 'suspended' ? 'Activate' : 'Suspend'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ====================== DEVICES & REQUESTS TAB ====================== */}
      {tab === 'devices' && (
        <>
          <div className="panel">
            <div className="panel__head">
              <h2>Device Replacement Requests</h2>
              <select
                aria-label="Filter replacement requests"
                value={requestFilter}
                onChange={(e) => setRequestFilter(e.target.value)}
                style={{ padding: '7px 10px', borderRadius: 10, border: '1px solid var(--line-strong)', background: 'var(--white)', fontSize: '0.84rem' }}
              >
                <option value="">All requests</option>
                <option value="pending">Pending only</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>

            {requests.length === 0 ? (
              <div className="empty-state">No device replacement requests found.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>Old Device</th>
                      <th>Requested</th>
                      <th>Reason</th>
                      <th>Status</th>
                      <th>Review</th>
                    </tr>
                  </thead>
                  <tbody>
                    {requests.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <strong>{r.full_name}</strong>
                          <div className="mono muted">{r.student_id}</div>
                        </td>
                        <td>
                          <strong>{r.old_device_name}</strong>
                          <div className="muted" style={{ fontSize: '0.76rem' }}>Slot {r.old_device_slot} · {r.old_device_type}</div>
                        </td>
                        <td>{r.requested_device_name || 'Next login device'}</td>
                        <td style={{ maxWidth: 260 }}>{r.reason}</td>
                        <td><span className={`badge badge--${r.status}`}>{r.status}</span></td>
                        <td>
                          {r.status === 'pending' ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 190 }}>
                              <input
                                type="text"
                                placeholder="Optional admin note"
                                value={reviewNotes[r.id] || ''}
                                onChange={(e) => setReviewNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                                style={{ padding: '5px 8px', borderRadius: 8, border: '1px solid var(--line-strong)', fontSize: '0.78rem' }}
                              />
                              <div className="action-group">
                                <button type="button" className="btn btn--primary btn--sm" onClick={() => handleReviewRequest(r.id, 'approve')}>
                                  Approve
                                </button>
                                <button type="button" className="btn btn--danger-soft btn--sm" onClick={() => handleReviewRequest(r.id, 'reject')}>
                                  Reject
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="muted" style={{ fontSize: '0.8rem' }}>
                              {r.admin_note || '—'}
                              <div>{formatDateTime(r.reviewed_at)}</div>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="panel">
            <div className="panel__head">
              <h2>Registered Devices &amp; History</h2>
              <select
                aria-label="Filter registered devices"
                value={deviceFilter}
                onChange={(e) => setDeviceFilter(e.target.value)}
                style={{ padding: '7px 10px', borderRadius: 10, border: '1px solid var(--line-strong)', background: 'var(--white)', fontSize: '0.84rem' }}
              >
                <option value="">All devices</option>
                <option value="active">Active</option>
                <option value="replaced">Replaced</option>
                <option value="revoked">Revoked</option>
              </select>
            </div>

            {devices.length === 0 ? (
              <div className="empty-state">No registered devices found.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>Device</th>
                      <th>Slot</th>
                      <th>Status</th>
                      <th>Last Active / IP</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {devices.map((d) => (
                      <tr key={d.id}>
                        <td>
                          <strong>{d.full_name}</strong>
                          <div className="mono muted">{d.student_id}</div>
                        </td>
                        <td>
                          <strong>{d.device_name}</strong>
                          <div className="muted" style={{ fontSize: '0.76rem', textTransform: 'capitalize' }}>{d.device_type}</div>
                        </td>
                        <td>Slot {d.slot_number}</td>
                        <td><span className={`badge badge--${d.status}`}>{d.status}</span></td>
                        <td>
                          {formatDateTime(d.last_active_at)}
                          <div className="mono muted" style={{ fontSize: '0.76rem' }}>{d.last_ip || '—'}</div>
                        </td>
                        <td>
                          <div className="action-group">
                            {d.active_session_id && (
                              <button type="button" className="btn btn--secondary btn--sm" onClick={() => handleRevokeSingleSession(d.active_session_id)}>
                                Revoke Session
                              </button>
                            )}
                            {d.status === 'active' && (
                              <button type="button" className="btn btn--danger-soft btn--sm" onClick={() => handleRemoveDevice(d.id)}>
                                <Trash2 size={13} /> Remove
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* ====================== PRACTICALS TAB ====================== */}
      {tab === 'practicals' && (
        <div className="panel">
          <div className="panel__head">
            <h2>Practical Simulations Availability</h2>
            <span className="muted" style={{ fontSize: '0.84rem' }}>Demonstration Mode — All enabled practicals are free for approved students</span>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Practical Title</th>
                  <th>Category</th>
                  <th>Simulation File</th>
                  <th>Status</th>
                  <th>Availability</th>
                </tr>
              </thead>
              <tbody>
                {practicals.map((p) => (
                  <tr key={p.id}>
                    <td className="mono"><strong>{String(p.display_order).padStart(2, '0')}</strong></td>
                    <td><strong><FormattedTitle text={p.title} /></strong></td>
                    <td className="muted">{p.category}</td>
                    <td className="mono muted">{p.file_name || 'Not uploaded'}</td>
                    <td>
                      {p.is_coming_soon ? (
                        <span className="badge badge--info">Coming soon</span>
                      ) : p.is_enabled ? (
                        <span className="badge badge--active">Enabled</span>
                      ) : (
                        <span className="badge badge--suspended">Disabled</span>
                      )}
                    </td>
                    <td>
                      {p.is_coming_soon ? (
                        <span className="muted" style={{ fontSize: '0.8rem' }}>Awaiting file</span>
                      ) : (
                        <button
                          id={`toggle-practical-${p.slug}`}
                          type="button"
                          className={`toggle-btn ${p.is_enabled ? 'toggle-btn--on' : 'toggle-btn--off'}`}
                          onClick={() => handleTogglePractical(p)}
                        >
                          {p.is_enabled ? 'Disable' : 'Enable'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ====================== AUDIT LOGS TAB ====================== */}
      {tab === 'logs' && (
        <div className="panel">
          <div className="panel__head">
            <h2>Security &amp; Activity Audit Logs</h2>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.86rem', fontWeight: 600, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={suspiciousOnly}
                onChange={(e) => setSuspiciousOnly(e.target.checked)}
              />
              Suspicious events only
            </label>
          </div>

          {logs.length === 0 ? (
            <div className="empty-state">No audit logs recorded yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Event</th>
                    <th>Severity</th>
                    <th>Actor</th>
                    <th>IP</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(l.created_at)}</td>
                      <td>
                        <span className="mono">{l.event_type}</span>
                        {l.suspicious && <span className="badge badge--critical" style={{ marginLeft: 6 }}>Alert</span>}
                      </td>
                      <td><span className={`badge badge--${l.severity}`}>{l.severity}</span></td>
                      <td>
                        {l.student_id ? (
                          <>
                            <strong className="mono">{l.student_id}</strong>
                            {l.device_name && <div className="muted" style={{ fontSize: '0.75rem' }}>{l.device_name}</div>}
                          </>
                        ) : l.admin_email ? (
                          <span>{l.admin_email}</span>
                        ) : (
                          <span className="muted">{l.actor_type}</span>
                        )}
                      </td>
                      <td className="mono muted">{l.ip_address || '—'}</td>
                      <td className="mono muted" style={{ fontSize: '0.75rem', maxWidth: 260, wordBreak: 'break-word' }}>
                        {l.details ? JSON.stringify(l.details) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ====================== ADD STUDENT MODAL ====================== */}
      {showAddStudent && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Add Student">
          <div className="modal-card modal-card--sm">
            <div className="modal-head">
              <h2>Add Approved Student ID</h2>
              <button type="button" className="icon-btn" onClick={() => setShowAddStudent(false)} aria-label="Close"><X size={16} /></button>
            </div>
            <form className="form-stack" onSubmit={handleAddStudent}>
              <div className="field">
                <label htmlFor="add-student-id">University Student ID *</label>
                <input id="add-student-id" type="text" placeholder="e.g. UG2027105" value={newStudent.student_id} onChange={(e) => setNewStudent((p) => ({ ...p, student_id: e.target.value }))} required />
              </div>
              <div className="field">
                <label htmlFor="add-student-name">Full Name *</label>
                <input id="add-student-name" type="text" placeholder="e.g. Kofi Asante" value={newStudent.full_name} onChange={(e) => setNewStudent((p) => ({ ...p, full_name: e.target.value }))} required />
              </div>
              <div className="field">
                <label htmlFor="add-student-email">Email Address (optional)</label>
                <input id="add-student-email" type="email" placeholder="name@university.edu" value={newStudent.email} onChange={(e) => setNewStudent((p) => ({ ...p, email: e.target.value }))} />
              </div>
              <div className="field">
                <label htmlFor="add-student-dept">Department (optional)</label>
                <input id="add-student-dept" type="text" placeholder="Chemistry" value={newStudent.department} onChange={(e) => setNewStudent((p) => ({ ...p, department: e.target.value }))} />
              </div>
              <div className="action-group" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
                <button type="button" className="btn btn--ghost" onClick={() => setShowAddStudent(false)}>Cancel</button>
                <button id="btn-submit-add-student" type="submit" className="btn btn--primary">Add Student</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ====================== BULK CSV IMPORT MODAL ====================== */}
      {showCsvModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Bulk CSV Import">
          <div className="modal-card modal-card--sm">
            <div className="modal-head">
              <h2>Bulk Import Students (CSV)</h2>
              <button type="button" className="icon-btn" onClick={() => setShowCsvModal(false)} aria-label="Close"><X size={16} /></button>
            </div>
            <p className="muted" style={{ fontSize: '0.84rem', marginTop: 0 }}>
              Format: <span className="mono">student_id,full_name,email,department</span> (header row optional; duplicates are skipped automatically).
            </p>
            <form className="form-stack" onSubmit={handleCsvImport}>
              <div className="field">
                <label htmlFor="csv-file-upload">Upload CSV file</label>
                <input id="csv-file-upload" type="file" accept=".csv,text/csv" onChange={handleCsvFile} />
              </div>
              <div className="field">
                <label htmlFor="csv-textarea">Or paste CSV rows</label>
                <textarea
                  id="csv-textarea"
                  className="mono"
                  rows={6}
                  placeholder={'student_id,full_name,email,department\nUG2027010,Abena Osei,abena@university.edu,Chemistry'}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  required
                />
              </div>

              {csvResult && (
                <div className={`alert ${csvResult.errors?.length ? 'alert--warn' : 'alert--success'}`} style={{ marginBottom: 0 }}>
                  <div>
                    <strong>Import Summary:</strong> {csvResult.imported} imported, {csvResult.skipped} skipped, {csvResult.errors?.length || 0} errors.
                    {csvResult.errors?.length > 0 && (
                      <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                        {csvResult.errors.slice(0, 8).map((er, i) => (
                          <li key={i}>Line {er.line} ({er.student_id}): {er.error}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              <div className="action-group" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
                <button type="button" className="btn btn--ghost" onClick={() => setShowCsvModal(false)}>Close</button>
                <button id="btn-submit-csv" type="submit" className="btn btn--primary">Import Students</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ====================== STUDENT PROFILE MODAL ====================== */}
      {(selectedStudent || studentDetailLoading) && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Student Profile Details">
          <div className="modal-card">
            <div className="modal-head">
              <div>
                <h2>{selectedStudent?.student?.full_name || 'Loading student…'}</h2>
                {selectedStudent && (
                  <div className="mono muted">{selectedStudent.student.student_id} · {selectedStudent.student.email || 'Unregistered'}</div>
                )}
              </div>
              <button type="button" className="icon-btn" onClick={() => { setSelectedStudent(null); setIssuedReset(null); }} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            {studentDetailLoading && !selectedStudent ? (
              <div className="loading-screen" style={{ minHeight: 160 }}><div className="spinner" /></div>
            ) : selectedStudent && (
              <div className="form-stack">
                <div className="action-group">
                  <span className={`badge badge--${selectedStudent.student.status}`}>{selectedStudent.student.status}</span>
                  {selectedStudent.student.status !== 'pending' && (
                    <button type="button" className="btn btn--secondary btn--sm" onClick={() => handleToggleStudentStatus(selectedStudent.student)}>
                      {selectedStudent.student.status === 'suspended' ? 'Activate Account' : 'Suspend Account'}
                    </button>
                  )}
                  <button type="button" className="btn btn--secondary btn--sm" onClick={() => handleIssueReset(selectedStudent.student)}>
                    <KeyRound size={14} /> Generate Password Reset Link
                  </button>
                  <button type="button" className="btn btn--danger-soft btn--sm" onClick={() => handleRevokeAllSessions(selectedStudent.student)}>
                    Revoke All Sessions
                  </button>
                </div>

                {issuedReset && (
                  <div className="reset-box">
                    <strong>One-Time Password Reset Link</strong> (expires {formatDateTime(issuedReset.expiresAt)}):
                    <div className="mono" style={{ marginTop: 6 }}>{issuedReset.resetUrl}</div>
                  </div>
                )}

                <div>
                  <h3 style={{ margin: '8px 0 8px', fontSize: '0.95rem' }}>Registered Devices ({selectedStudent.devices.filter((d) => d.status === 'active').length} / 2 active)</h3>
                  {selectedStudent.devices.length === 0 ? (
                    <p className="muted" style={{ fontSize: '0.84rem' }}>No devices registered yet.</p>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr><th>Device</th><th>Slot</th><th>Status</th><th>Last Active</th><th>Action</th></tr>
                        </thead>
                        <tbody>
                          {selectedStudent.devices.map((d) => (
                            <tr key={d.id}>
                              <td><strong>{d.device_name}</strong> ({d.device_type})</td>
                              <td>{d.slot_number}</td>
                              <td><span className={`badge badge--${d.status}`}>{d.status}</span></td>
                              <td>{formatDateTime(d.last_active_at)}</td>
                              <td>
                                {d.status === 'active' ? (
                                  <button type="button" className="btn btn--danger-soft btn--sm" onClick={() => handleRemoveDevice(d.id, selectedStudent.student.id)}>
                                    Remove
                                  </button>
                                ) : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div>
                  <h3 style={{ margin: '8px 0 8px', fontSize: '0.95rem' }}>Sessions</h3>
                  {selectedStudent.sessions.length === 0 ? (
                    <p className="muted" style={{ fontSize: '0.84rem' }}>No sessions recorded.</p>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr><th>Device</th><th>IP</th><th>Last Active</th><th>Status</th><th>Action</th></tr>
                        </thead>
                        <tbody>
                          {selectedStudent.sessions.map((sess) => (
                            <tr key={sess.id}>
                              <td>{sess.device_name || '—'}</td>
                              <td className="mono muted">{sess.ip_address || '—'}</td>
                              <td>{formatDateTime(sess.last_active_at)}</td>
                              <td>
                                {sess.is_active ? <span className="badge badge--active">Active</span> : <span className="badge badge--revoked">{sess.revoked_reason || 'Expired'}</span>}
                              </td>
                              <td>
                                {sess.is_active ? (
                                  <button type="button" className="btn btn--danger-soft btn--sm" onClick={() => handleRevokeSingleSession(sess.id, selectedStudent.student.id)}>
                                    Revoke
                                  </button>
                                ) : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div>
                  <h3 style={{ margin: '8px 0 8px', fontSize: '0.95rem' }}>Recent Activity</h3>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead><tr><th>Time</th><th>Event</th><th>IP</th></tr></thead>
                      <tbody>
                        {selectedStudent.logs.slice(0, 10).map((l) => (
                          <tr key={l.id}>
                            <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(l.created_at)}</td>
                            <td className="mono">{l.event_type}</td>
                            <td className="mono muted">{l.ip_address || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
