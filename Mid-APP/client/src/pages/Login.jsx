import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api, { apiErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import './login.css';
import { currentTenant, BASE_DOMAIN } from '../utils/tenant';

function IconUser() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
    </svg>
  );
}
function IconBuilding() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 21V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v16" />
      <path d="M14 21V9a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v12" />
      <path d="M8 9h0M8 13h0M8 17h0" />
    </svg>
  );
}
function IconPin() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </svg>
  );
}

function IconLock() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}
function IconEye({ off }) {
  return off ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 3l18 18" />
      <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
      <path d="M9.4 5.5A9.6 9.6 0 0 1 12 5c5 0 9 4.5 10 7-.4 1-1.1 2.2-2.1 3.3M6.1 6.9C4.2 8.2 2.9 10 2 12c1 2.5 5 7 10 7 1.3 0 2.5-.3 3.6-.8" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
function IconAlert() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5M12 16h.01" />
    </svg>
  );
}
function Svg({ size = 18, children }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}
const IconShield = () => <Svg size={22}><path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z" /><path d="M9 12l2 2 4-4" /></Svg>;
const IconCloud = () => <Svg size={22}><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4 4 0 0 1-.5 8.5H7z" /></Svg>;
const IconDevices = () => <Svg size={22}><rect x="2" y="4" width="14" height="10" rx="1.5" /><path d="M6 18h6M9 14v4" /><rect x="17" y="8" width="5" height="11" rx="1" /></Svg>;
const IconHeadset = () => <Svg size={22}><path d="M4 14v-2a8 8 0 0 1 16 0v2" /><rect x="3" y="14" width="4" height="6" rx="1.5" /><rect x="17" y="14" width="4" height="6" rx="1.5" /></Svg>;

const BADGES = [
  { label: 'Secure Access', icon: <IconShield /> },
  { label: 'Cloud Enabled', icon: <IconCloud /> },
  { label: 'Web & Mobile App', icon: <IconDevices /> },
  { label: '24/7 Support', icon: <IconHeadset /> },
];

const REMEMBER_KEY = 'vl_remember_username';

/**
 * Login page. variant="client" (the default, at /) is the lab staff login:
 * the lab is the one this address belongs to (care.thevelixa.in -> "care"),
 * so there is no client code to type. Chief Admin may also sign in here with
 * their own credentials, on any lab's address.
 * variant="chief" (at /chief-admin/login) is the Chief Admin login - a
 * separate page, reached from a small link at the bottom of the client one.
 * Self sign-up is no longer offered here - clients are created by Chief Admin.
 */
export default function Login({ variant = 'client' }) {
  const isChief = variant === 'chief';
  // variant="payor" (at /payor/login): a payor's own login - the Payor Portal.
  const isPayor = variant === 'payor';
  const tenantKey = currentTenant();
  // { tenant, unknown, inactive } from /auth/tenant; null while loading.
  const [lab, setLab] = useState(null);
  // A client with more than one location picks where they work today; with
  // one location (or none) the dropdown stays hidden.
  const [locations, setLocations] = useState([]);
  const [locationId, setLocationId] = useState('');
  const [username, setUsername] = useState(() => localStorage.getItem(REMEMBER_KEY) || '');
  const [remember, setRemember] = useState(() => !!localStorage.getItem(REMEMBER_KEY));
  const [showForgot, setShowForgot] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [retryNote, setRetryNote] = useState(''); // "server starting" while a login is retried
  useEffect(() => {
    if (!loading) { setRetryNote(''); return undefined; }
    const onRetry = () => setRetryNote('The server is starting - this can take up to a minute. Please wait, you will be signed in automatically.');
    window.addEventListener('api-retry', onRetry);
    return () => window.removeEventListener('api-retry', onRetry);
  }, [loading]);
  const { loginChiefAdmin, loginClientUser, loginPayor, sessionMessage, clearSessionMessage } = useAuth();
  const navigate = useNavigate();

  // Wakes a sleeping server as soon as this page opens, not at Sign In.
  useEffect(() => { api.get('/health').catch(() => {}); }, []);

  useEffect(() => {
    if (isChief) return undefined;
    let cancelled = false;
    api.get('/auth/tenant')
      .then(({ data }) => {
        if (cancelled) return;
        setLab(data);
        setLocations(data.tenant?.locations || []);
      })
      .catch(() => { if (!cancelled) setLab({ tenant: null, error: true }); });
    return () => { cancelled = true; };
  }, [isChief]);

  // Only the locations this username may log in at (re-read as the username is typed).
  const labLocations = lab?.tenant?.locations;
  useEffect(() => {
    if (isChief || isPayor || !labLocations || labLocations.length < 2) return undefined;
    let cancelled = false;
    const name = username.trim();
    const timer = setTimeout(() => {
      api.get('/auth/tenant/locations', { params: { username: name || undefined } })
        .then(({ data }) => {
          if (cancelled) return;
          const list = data.locations || [];
          setLocations(list);
          // Keep the pick if still allowed; a single allowed location is used without asking.
          setLocationId((cur) => (list.some((l) => String(l.id) === String(cur)) ? cur : (list.length === 1 ? String(list[0].id) : '')));
        })
        .catch(() => {});
    }, name ? 350 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [username, labLocations, isChief, isPayor]);

  const labName = lab?.tenant?.name;
  const noLab = !isChief && lab && !lab.tenant;

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    clearSessionMessage();
    setLoading(true);
    if (remember) localStorage.setItem(REMEMBER_KEY, username);
    else localStorage.removeItem(REMEMBER_KEY);
    try {
      if (isChief) {
        await loginChiefAdmin(username, password);
        navigate('/chief-admin');
      } else if (isPayor) {
        await loginPayor(username, password);
        navigate('/payor');
      } else {
        await loginClientUser(username, password, locations.length > 1 ? locationId : undefined);
        navigate('/app');
      }
    } catch (err) {
      setError(apiErrorMessage(err, 'Login failed'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="vl-login">
      {/* Left: the design's hero (scientist, logo, headline, features) */}
      <div className="vl-hero" role="img" aria-label="Velixa HMS / LIMS - Laboratory Information Management System" />

      <div className="vl-side">
        <div className="vl-wave vl-wave-1" />
        <div className="vl-wave vl-wave-2" />

        <div className="vl-card">
          <img src="/velixa-software-logo.png" alt="Velixa Software Solutions Private Limited" className="vl-logo" />
          <h1 className="vl-title">{isChief ? 'Chief Admin Login' : isPayor ? 'Payor Login' : 'Sign In to Your Lab'}</h1>
          <p className="vl-sub">{isChief ? 'Access the Chief Admin control center' : isPayor ? 'Book tests and print reports for your patients' : 'Access your Laboratory Management System'}</p>

          {sessionMessage && <p className="vl-alert"><IconAlert />{sessionMessage}</p>}

          {noLab && (
            <p className="vl-alert">
              <IconBuilding />
              {lab.unknown
                ? <span>No lab is set up at <strong>{tenantKey}.{BASE_DOMAIN}</strong>. Please check the address.</span>
                : lab.inactive
                  ? <span>This lab&apos;s account is inactive. Please contact Velixa.</span>
                  : <span>Labs sign in at their own address, for example <strong>care.{BASE_DOMAIN}</strong>.</span>}
            </p>
          )}

          {!noLab && (
            <form onSubmit={handleSubmit} className="vl-form">
              {/* The lab comes from the address, so it is shown, not typed. */}
              {!isChief && (
                <div className="vl-field">
                  <span className="vl-label">Lab</span>
                  <div className="vl-input vl-readonly">
                    <IconBuilding />
                    <span>{labName || 'Loading…'}</span>
                  </div>
                </div>
              )}
              <label className="vl-field">
                <span className="vl-label">Username</span>
                <div className="vl-input">
                  <IconUser />
                  <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Enter your username" autoComplete="username" required />
                </div>
              </label>
              {!isChief && !isPayor && locations.length === 1 && (labLocations?.length || 0) > 1 && (
                <div className="vl-field">
                  <span className="vl-label">Location</span>
                  <div className="vl-input vl-readonly">
                    <IconPin />
                    <span>{locations[0].name}</span>
                  </div>
                </div>
              )}
              {!isChief && !isPayor && locations.length > 1 && (
                <label className="vl-field">
                  <span className="vl-label">Select Location</span>
                  <div className="vl-input">
                    <IconPin />
                    <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                      <option value="">Select your location</option>
                      {locations.map((l) => <option key={l.id} value={l.id}>{l.name}{l.isMain ? ' (Main)' : ''}</option>)}
                    </select>
                  </div>
                </label>
              )}
              <label className="vl-field">
                <span className="vl-label">Password</span>
                <div className="vl-input">
                  <IconLock />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    autoComplete="current-password"
                    required
                  />
                  <button type="button" className="vl-eye" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                    <IconEye off={showPassword} />
                  </button>
                </div>
              </label>

              <div className="vl-row">
                <label className="vl-remember">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                  Remember Me
                </label>
                <button type="button" className="vl-link" onClick={() => setShowForgot((v) => !v)}>Forgot Password?</button>
              </div>
              {showForgot && (
                <p className="vl-note">
                  {isChief ? 'Contact Velixa support to reset the Chief Admin password.' : isPayor ? 'Please ask the lab to reset your payor login password.' : 'Please ask your lab administrator to reset your password.'}
                </p>
              )}

              {error && <p className="vl-alert"><IconAlert />{error}</p>}
              {loading && retryNote && <p className="vl-note">{retryNote}</p>}
              <button type="submit" className="vl-submit" disabled={loading}>{loading ? 'Signing in…' : 'Login'}</button>
            </form>
          )}

          <div className="vl-switch">
            {isChief || isPayor
              ? <Link to="/">&larr; Back to lab login</Link>
              : (
                <>
                  <Link to="/payor/login">Payor login &rarr;</Link>
                  <span className="vl-switch-sep">|</span>
                  <Link to="/chief-admin/login">Chief Admin login &rarr;</Link>
                </>
              )}
          </div>

          <div className="vl-badges">
            {BADGES.map((b) => (
              <div key={b.label} className="vl-badge">
                {b.icon}
                <span>{b.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
