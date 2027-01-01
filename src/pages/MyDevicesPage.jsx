import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Laptop, Lock, PlusCircle, Smartphone, Tablet } from 'lucide-react';
import { apiFetch, formatDateTime } from '../api/client.js';
import { StudentLayout } from '../components/Layout.jsx';

function DeviceIcon({ type }) {
  if (type === 'mobile') return <Smartphone size={20} />;
  if (type === 'tablet') return <Tablet size={20} />;
  return <Laptop size={20} />;
}

export default function MyDevicesPage() {
  const [devices, setDevices] = useState([]);
  const [activeCount, setActiveCount] = useState(0);
  const [maxDevices, setMaxDevices] = useState(2);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    apiFetch('/api/student/devices')
      .then((data) => {
        if (!active) return;
        setDevices(data.devices || []);
        setActiveCount(data.active_count || 0);
        setMaxDevices(data.max_devices || 2);
      })
      .catch((err) => {
        if (active) setError(err.message || 'Could not load registered devices.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const activeDevices = devices.filter((d) => d.status === 'active');
  const historyDevices = devices.filter((d) => d.status !== 'active');

  return (
    <StudentLayout>
      <div className="page-header">
        <div>
          <h1>My Registered Devices</h1>
          <p>
            You are using <strong>{activeCount} of {maxDevices}</strong> allowed device slots.
          </p>
        </div>
        <Link to="/device-requests" className="btn btn--primary">
          <PlusCircle size={16} /> Request Device Replacement
        </Link>
      </div>

      <div className="alert alert--info">
        <Lock size={17} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          To protect your account against unauthorized sharing, students cannot remove their own registered devices.
          If you lose or upgrade a device, submit a replacement request for administrator approval.
        </span>
      </div>

      {error && (
        <div className="alert alert--error" role="alert">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="loading-screen" style={{ minHeight: 200 }}>
          <div className="spinner" />
          <span>Loading your devices…</span>
        </div>
      ) : (
        <>
          <div className="device-grid">
            {activeDevices.map((d) => (
              <div key={d.id} className={`device-card${d.is_current ? ' device-card--current' : ''}`}>
                <div className="device-card__top">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span className="device-card__icon">
                      <DeviceIcon type={d.device_type} />
                    </span>
                    <div>
                      <strong style={{ fontSize: '1rem' }}>{d.device_name}</strong>
                      <div className="muted" style={{ fontSize: '0.82rem', textTransform: 'capitalize' }}>
                        {d.device_type} · Slot {d.slot_number} of {maxDevices}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                    <span className="badge badge--active">Active</span>
                    {d.is_current && <span className="badge badge--info">This device</span>}
                  </div>
                </div>

                <div className="device-card__meta">
                  <div>
                    Registered
                    <strong>{formatDateTime(d.registered_at)}</strong>
                  </div>
                  <div>
                    Last active
                    <strong>{formatDateTime(d.last_active_at)}</strong>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem' }}>
                  <span className="muted">Removal requires admin approval</span>
                  <Link to={`/device-requests?device=${encodeURIComponent(d.id)}`} style={{ color: 'var(--teal-dark)', fontWeight: 600, textDecoration: 'none' }}>
                    Request replacement →
                  </Link>
                </div>
              </div>
            ))}

            {Array.from({ length: Math.max(0, maxDevices - activeDevices.length) }).map((_, i) => (
              <div key={`empty-${i}`} className="device-card device-card--empty">
                <Laptop size={26} />
                <strong style={{ color: 'var(--ink)' }}>Available Device Slot</strong>
                <span style={{ fontSize: '0.84rem' }}>
                  Sign in from a second device (e.g., your phone or laptop) to register it automatically.
                </span>
              </div>
            ))}
          </div>

          {historyDevices.length > 0 && (
            <div className="panel" style={{ marginTop: 24 }}>
              <div className="panel__head">
                <h2>Previous Devices</h2>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Device</th>
                      <th>Type</th>
                      <th>Status</th>
                      <th>Registered</th>
                      <th>Deactivated</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyDevices.map((d) => (
                      <tr key={d.id}>
                        <td><strong>{d.device_name}</strong></td>
                        <td style={{ textTransform: 'capitalize' }}>{d.device_type}</td>
                        <td><span className={`badge badge--${d.status}`}>{d.status}</span></td>
                        <td>{formatDateTime(d.registered_at)}</td>
                        <td>{formatDateTime(d.revoked_at)}</td>
                        <td className="muted">{d.revoke_reason || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </StudentLayout>
  );
}
