import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Laptop, LogOut } from 'lucide-react';
import { apiFetch } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

export default function PracticalViewer() {
  const { slug } = useParams();
  const { device, logoutStudent } = useAuth();
  const navigate = useNavigate();

  const [practical, setPractical] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    apiFetch('/api/practicals')
      .then((data) => {
        if (!active) return;
        const found = (data.practicals || []).find((p) => p.slug === slug);
        if (!found) {
          setError('The requested practical simulation could not be found.');
        } else if (found.is_coming_soon) {
          setError('This practical simulation is coming soon and is not yet available.');
        } else if (!found.is_enabled) {
          setError('This practical has been temporarily disabled by the administrator.');
        } else {
          setPractical(found);
        }
      })
      .catch((err) => {
        if (!active) return;
        if (err.status === 401) {
          navigate(`/login?next=${encodeURIComponent(`/lab/${slug}`)}`, { replace: true });
          return;
        }
        setError(err.message || 'Could not verify access to this practical simulation.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug, navigate]);

  async function handleLogout() {
    await logoutStudent();
    navigate('/login');
  }

  return (
    <div className="viewer-shell">
      <header className="viewer-bar">
        <div className="viewer-bar__left">
          <Link id="btn-viewer-back" to="/dashboard" className="viewer-bar__back">
            <ArrowLeft size={14} /> Experiments
          </Link>
          <span className="viewer-bar__title">
            {practical ? `${String(practical.display_order).padStart(2, '0')} · ${practical.title}` : 'Virtual Practical Laboratory'}
          </span>
        </div>

        <div className="topbar__right">
          {device && (
            <span className="viewer-bar__device">
              <Laptop size={13} /> {device.device_name} (Slot {device.slot_number}/2)
            </span>
          )}
          <button
            type="button"
            className="viewer-bar__back"
            style={{ border: 0, cursor: 'pointer' }}
            onClick={handleLogout}
          >
            <LogOut size={13} /> Sign out
          </button>
        </div>
      </header>

      {loading ? (
        <div className="loading-screen" style={{ flex: 1 }}>
          <div className="spinner" />
          <span>Verifying session and loading simulation…</span>
        </div>
      ) : error ? (
        <div className="wrap" style={{ paddingTop: 48 }}>
          <div className="panel" style={{ maxWidth: 540, margin: '0 auto', textAlign: 'center' }}>
            <AlertCircle size={32} color="#b43c44" style={{ marginBottom: 10 }} />
            <h1 style={{ fontSize: '1.35rem', margin: '0 0 8px' }}>Simulation Unavailable</h1>
            <p className="muted" style={{ marginBottom: 20 }}>{error}</p>
            <Link to="/dashboard" className="btn btn--primary">Return to Experiments</Link>
          </div>
        </div>
      ) : (
        <iframe
          id="practical-iframe"
          className="viewer-frame"
          title={practical.title}
          src={`/api/practicals/${practical.slug}/content`}
        />
      )}
    </div>
  );
}
