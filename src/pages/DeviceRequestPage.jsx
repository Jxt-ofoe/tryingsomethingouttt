import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { apiFetch, formatDateTime } from '../api/client.js';
import { StudentLayout } from '../components/Layout.jsx';

export default function DeviceRequestPage() {
  const [searchParams] = useSearchParams();
  const [devices, setDevices] = useState([]);
  const [requests, setRequests] = useState([]);
  const [oldDeviceId, setOldDeviceId] = useState(searchParams.get('device') || '');
  const [newDeviceName, setNewDeviceName] = useState('');
  const [newDeviceType, setNewDeviceType] = useState('desktop');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [devRes, reqRes] = await Promise.all([
        apiFetch('/api/student/devices'),
        apiFetch('/api/student/device-requests'),
      ]);
      const actives = (devRes.devices || []).filter((d) => d.status === 'active');
      setDevices(actives);
      setRequests(reqRes.requests || []);
      setOldDeviceId((prev) => {
        if (prev && actives.some((d) => d.id === prev)) return prev;
        return actives[0]?.id || '';
      });
    } catch (err) {
      setError(err.message || 'Could not load device data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const data = await apiFetch('/api/student/device-requests', {
        method: 'POST',
        body: {
          old_device_id: oldDeviceId,
          requested_device_name: newDeviceName.trim() || undefined,
          requested_device_type: newDeviceType,
          reason: reason.trim(),
        },
      });
      setSuccess(data.message || 'Replacement request submitted.');
      setNewDeviceName('');
      setReason('');
      await loadData();
    } catch (err) {
      setError(err.message || 'Could not submit request.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <StudentLayout>
      <div className="page-header">
        <div>
          <h1>Device Replacement Requests</h1>
          <p>Submit a request to replace one of your registered devices. Only administrators can approve replacements.</p>
        </div>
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

      <div className="two-col-panels">
        <div className="panel">
          <div className="panel__head">
            <h2>New Replacement Request</h2>
          </div>

          {loading ? (
            <div className="muted">Loading registered devices…</div>
          ) : devices.length === 0 ? (
            <div className="muted">You do not have any active registered devices to replace.</div>
          ) : (
            <form className="form-stack" onSubmit={handleSubmit}>
              <div className="field">
                <label htmlFor="req-old-device">Device to Replace</label>
                <select
                  id="req-old-device"
                  value={oldDeviceId}
                  onChange={(e) => setOldDeviceId(e.target.value)}
                  required
                >
                  {devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      Slot {d.slot_number}: {d.device_name} ({d.device_type}){d.is_current ? ' — This device' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="req-new-name">New Device Label (optional)</label>
                  <input
                    id="req-new-name"
                    type="text"
                    maxLength={80}
                    placeholder="e.g. HP Pavilion Laptop"
                    value={newDeviceName}
                    onChange={(e) => setNewDeviceName(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="req-new-type">New Device Type</label>
                  <select id="req-new-type" value={newDeviceType} onChange={(e) => setNewDeviceType(e.target.value)}>
                    <option value="desktop">Laptop / Desktop</option>
                    <option value="mobile">Mobile Phone</option>
                    <option value="tablet">Tablet</option>
                  </select>
                </div>
              </div>

              <div className="field">
                <label htmlFor="req-reason">Reason for Replacement</label>
                <textarea
                  id="req-reason"
                  placeholder="Describe why the previous device needs to be replaced (e.g., lost, broken, upgraded)…"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  minLength={10}
                  required
                />
              </div>

              <button id="btn-submit-device-request" type="submit" className="btn btn--primary" disabled={submitting}>
                {submitting ? 'Submitting…' : 'Submit Request for Admin Review'}
              </button>
            </form>
          )}
        </div>

        <div className="panel">
          <div className="panel__head">
            <h2>Request History</h2>
          </div>

          {requests.length === 0 ? (
            <div className="empty-state">No device replacement requests submitted yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Old Device</th>
                    <th>Status</th>
                    <th>Submitted</th>
                    <th>Admin Note</th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.old_device_name}</strong>
                        {r.requested_device_name && (
                          <div className="muted" style={{ fontSize: '0.78rem' }}>→ {r.requested_device_name}</div>
                        )}
                      </td>
                      <td><span className={`badge badge--${r.status}`}>{r.status}</span></td>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(r.created_at)}</td>
                      <td className="muted">{r.admin_note || 'Pending review'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </StudentLayout>
  );
}
