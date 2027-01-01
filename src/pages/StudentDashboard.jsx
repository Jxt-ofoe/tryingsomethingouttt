import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, Clock, Laptop } from 'lucide-react';
import { apiFetch } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { StudentLayout } from '../components/Layout.jsx';
import { FormattedTitle } from '../components/FormattedTitle.jsx';

export default function StudentDashboard() {
  const { student, activeDeviceCount, maxDevices } = useAuth();
  const [practicals, setPracticals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    apiFetch('/api/practicals')
      .then((data) => {
        if (active) setPracticals(data.practicals || []);
      })
      .catch((err) => {
        if (active) setError(err.message || 'Could not load practical experiments.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const enabledCount = practicals.filter((p) => p.is_enabled && !p.is_coming_soon).length;

  return (
    <StudentLayout>
      <section className="hero" aria-labelledby="page-title">
        <div className="hero__copy">
          <p className="eyebrow">Your virtual laboratory</p>
          <h1 id="page-title">Curiosity, meet <span>chemistry.</span></h1>
          <p className="hero__intro">
            Welcome back, {student?.full_name}. All enabled practical simulations are unlocked for your approved account — no payment required.
          </p>
          <div className="hero__meta">
            <span className="hero__tag">
              <CheckCircle2 size={15} color="#98dec2" />
              {enabledCount || 7} active experiments
            </span>
            <span className="hero__tag">
              <Laptop size={15} color="#98dec2" />
              {activeDeviceCount} / {maxDevices} registered devices
            </span>
            <span className="hero__tag">
              <Clock size={15} color="#98dec2" />
              Learn at your own pace
            </span>
          </div>
        </div>
        <div className="hero__art" aria-hidden="true">
          <svg viewBox="0 0 300 260" fill="none">
            <circle cx="157" cy="126" r="105" stroke="currentColor" strokeOpacity=".15" />
            <circle cx="157" cy="126" r="78" stroke="currentColor" strokeOpacity=".12" strokeDasharray="3 8" />
            <path d="M132 45h38m-31 0v55l-44 78a13 13 0 0 0 11 19h89a13 13 0 0 0 11-19l-44-78V45" fill="#d9f3e7" fillOpacity=".08" stroke="#bcebd7" strokeWidth="2.5" strokeLinejoin="round" />
            <path d="M111 153h80l27 46a13 13 0 0 1-11 19h-89a13 13 0 0 1-11-19l24-42Z" fill="#58b79a" fillOpacity=".35" />
            <path d="M111 153h80" stroke="#a9e3ce" strokeWidth="2" />
            <circle cx="143" cy="177" r="4" fill="#c8f1df" /><circle cx="164" cy="190" r="3" fill="#c8f1df" /><circle cx="175" cy="169" r="2.5" fill="#c8f1df" />
            <circle cx="220" cy="75" r="5" fill="#f1c979" /><circle cx="73" cy="111" r="4" fill="#f1c979" /><circle cx="222" cy="165" r="3" fill="#f1c979" />
            <path d="m76 70 3.5 7.5L87 81l-7.5 3.5L76 92l-3.5-7.5L65 81l7.5-3.5L76 70Z" fill="#9ce0c7" />
            <path d="m232 113 2.5 5.5 5.5 2.5-5.5 2.5-2.5 5.5-2.5-5.5-5.5-2.5 5.5-2.5 2.5-5.5Z" fill="#9ce0c7" />
          </svg>
        </div>
      </section>

      <section className="collection" id="experiments">
        <div className="section-heading">
          <div>
            <p className="section-heading__eyebrow">The collection</p>
            <h2>Choose your experiment</h2>
          </div>
          <span className="section-heading__count">01 — {String(practicals.length || 8).padStart(2, '0')}</span>
        </div>

        {error && (
          <div className="alert alert--error" role="alert">
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div className="loading-screen" style={{ minHeight: 220 }}>
            <div className="spinner" />
            <span>Loading practical simulations…</span>
          </div>
        ) : (
          <div className="grid">
            {practicals.map((p) => {
              const num = String(p.display_order).padStart(2, '0');
              const toneClass = `card--${p.accent_tone || 'blue'}`;

              if (p.is_coming_soon) {
                return (
                  <div key={p.id} className={`card ${toneClass} card--soon`} aria-disabled="true">
                    <div className="card__top">
                      <span className="card__label">{p.category}</span>
                      <span className="card__num">{num}</span>
                    </div>
                    <h3 className="card__title"><FormattedTitle text={p.title} /></h3>
                    <p className="card__desc">{p.description}</p>
                    <span className="card__cta">
                      <span className="card__badge">Coming soon</span>
                    </span>
                  </div>
                );
              }

              if (!p.is_enabled) {
                return (
                  <div key={p.id} className={`card ${toneClass} card--soon`} aria-disabled="true">
                    <div className="card__top">
                      <span className="card__label">{p.category}</span>
                      <span className="card__num">{num}</span>
                    </div>
                    <h3 className="card__title"><FormattedTitle text={p.title} /></h3>
                    <p className="card__desc">{p.description}</p>
                    <span className="card__cta">
                      <span className="card__badge">Temporarily Unavailable</span>
                    </span>
                  </div>
                );
              }

              return (
                <Link key={p.id} id={`practical-card-${p.slug}`} className={`card ${toneClass} card--interactive`} to={`/lab/${p.slug}`}>
                  <div className="card__top">
                    <span className="card__label">{p.category}</span>
                    <span className="card__num">{num}</span>
                  </div>
                  <h3 className="card__title"><FormattedTitle text={p.title} /></h3>
                  <p className="card__desc">{p.description}</p>
                  <span className="card__cta">
                    Enter experiment
                    <ArrowRight size={16} />
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </section>
    </StudentLayout>
  );
}
