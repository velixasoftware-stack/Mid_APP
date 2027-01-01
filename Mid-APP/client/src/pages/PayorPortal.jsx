import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';

const today = () => new Date().toISOString().slice(0, 10);
const money = (n) => `₹${Number(n || 0).toFixed(2)}`;
const EMPTY = { name: '', age: '', ageUnit: 'Years', gender: '', mobile: '', email: '', address: '', referredDoctorName: '', remarks: '' };

/** New Booking: a patient and tests, billed to this payor at its own prices. */
function NewBooking({ onBooked }) {
  const [tests, setTests] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [picked, setPicked] = useState([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => { api.get('/payor-portal/tests').then((r) => setTests(r.data)).catch(() => setTests([])); }, []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const pickedIds = new Set(picked.map((t) => t.testId));
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return tests.filter((t) => !pickedIds.has(t.testId)
      && [t.testName, t.testCode, t.shortName, t.category].some((v) => v && v.toLowerCase().includes(q))).slice(0, 12);
  }, [search, tests, picked]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = picked.reduce((s, t) => s + Number(t.price), 0);

  function add(t) { setPicked((p) => [...p, t]); setSearch(''); }

  async function book(e) {
    e.preventDefault();
    setError('');
    if (!picked.length) { setError('Select at least one test'); return; }
    setSaving(true);
    try {
      const { data } = await api.post('/payor-portal/bookings', { ...form, testIds: picked.map((t) => t.testId) });
      setForm(EMPTY);
      setPicked([]);
      onBooked(data);
    } catch (err) {
      setError(err.response?.data?.message || 'Booking failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="card pp-book" onSubmit={book}>
      <h3>Patient</h3>
      <div className="form-grid">
        <label><span>Patient Name *</span><input value={form.name} onChange={set('name')} required /></label>
        <label><span>Age *</span>
          <div className="pp-age">
            <input type="number" min="0" value={form.age} onChange={set('age')} required />
            <select value={form.ageUnit} onChange={set('ageUnit')}>
              <option>Years</option><option>Months</option><option>Days</option>
            </select>
          </div>
        </label>
        <label><span>Gender *</span>
          <select value={form.gender} onChange={set('gender')} required>
            <option value="">Select</option><option>Male</option><option>Female</option><option>Other</option>
          </select>
        </label>
        <label><span>Mobile</span><input value={form.mobile} onChange={set('mobile')} maxLength={10} inputMode="numeric" placeholder="10 digits" /></label>
        <label><span>Email</span><input type="email" value={form.email} onChange={set('email')} /></label>
        <label><span>Ref. Doctor</span><input value={form.referredDoctorName} onChange={set('referredDoctorName')} placeholder="Self" /></label>
        <label className="pp-wide"><span>Address</span><input value={form.address} onChange={set('address')} /></label>
      </div>

      <h3>Tests</h3>
      <div className="pp-search">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search test by name or code…" />
        {matches.length > 0 && (
          <ul className="pp-matches">
            {matches.map((t) => (
              <li key={t.testId}>
                <button type="button" onClick={() => add(t)}>
                  <span>{t.testName}{t.testCode ? <small> {t.testCode}</small> : null}</span>
                  <b>{money(t.price)}</b>
                </button>
              </li>
            ))}
          </ul>
        )}
        {search.trim() && matches.length === 0 && <p className="pp-muted">No test matches “{search}”.</p>}
      </div>

      {picked.length > 0 ? (
        <table className="pp-table">
          <thead><tr><th>#</th><th>Test</th><th style={{ textAlign: 'right' }}>Price</th><th /></tr></thead>
          <tbody>
            {picked.map((t, i) => (
              <tr key={t.testId}>
                <td>{i + 1}</td><td>{t.testName}</td><td style={{ textAlign: 'right' }}>{money(t.price)}</td>
                <td style={{ textAlign: 'right' }}><button type="button" className="pp-x" onClick={() => setPicked((p) => p.filter((x) => x.testId !== t.testId))}>Remove</button></td>
              </tr>
            ))}
            <tr className="pp-total"><td /><td>Total ({picked.length} test{picked.length > 1 ? 's' : ''})</td><td style={{ textAlign: 'right' }}>{money(total)}</td><td /></tr>
          </tbody>
        </table>
      ) : <p className="pp-muted">No tests selected yet.</p>}

      <label className="pp-remarks"><span>Remarks</span><input value={form.remarks} onChange={set('remarks')} maxLength={500} /></label>
      {error && <p className="error-text">{error}</p>}
      <div className="pp-actions">
        <button type="submit" disabled={saving}>{saving ? 'Booking…' : 'Book Tests'}</button>
      </div>
    </form>
  );
}

const STAGE_CLASS = { 'Report Ready': 'RELEASED', 'Report at Lab': 'RELEASED', 'Sample Pending': 'PENDING_COLLECTION', 'In Process': 'RECEIVED', Cancelled: 'CANCELLED' };

/** My Bills & Reports: this payor's bills, with the released reports to print. */
function MyBills({ highlight }) {
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');

  function load() {
    setError('');
    api.get('/payor-portal/bills', { params: { from, to, search: search.trim() || undefined } })
      .then((r) => setRows(r.data))
      .catch((err) => { setRows([]); setError(err.response?.data?.message || 'Could not load bills'); });
  }
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function openReport(bill) {
    // Opened first, then pointed at the report, so the browser doesn't block it as a pop-up.
    const win = window.open('', '_blank');
    try {
      const { data } = await api.get(`/payor-portal/bills/${bill.id}/report-link`);
      if (win) win.location.href = `/r/${data.token}`;
      else window.location.href = `/r/${data.token}`;
    } catch (err) {
      if (win) win.close();
      setError(err.response?.data?.message || 'Could not open the report');
    }
  }

  const ready = (rows || []).filter((b) => b.reportsReady > 0).length;
  return (
    <div className="card">
      <form className="pp-filters" onSubmit={(e) => { e.preventDefault(); load(); }}>
        <label><span>From</span><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label><span>To</span><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="pp-grow"><span>Search</span><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Patient name, mobile or UMR" /></label>
        <button type="submit">Show</button>
      </form>
      {error && <p className="error-text">{error}</p>}
      {rows && <p className="pp-muted">{rows.length} bill{rows.length === 1 ? '' : 's'} · {ready} with reports ready</p>}
      {rows === null ? <p className="pp-muted">Loading…</p> : rows.length === 0 ? <p className="pp-muted">No bills in these dates.</p> : (
        <div className="pp-scroll">
          <table className="pp-table">
            <thead>
              <tr><th>Bill No</th><th>Date</th><th>Patient</th><th>Tests</th><th style={{ textAlign: 'right' }}>Amount</th><th>Report</th></tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id} className={b.id === highlight ? 'pp-new' : ''}>
                  <td><b>{b.billNo}</b>{!b.bookedHere && <div className="pp-muted">Booked at lab</div>}</td>
                  <td>{new Date(b.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                  <td>
                    {b.patient?.title ? `${b.patient.title} ` : ''}{b.patient?.name}
                    <div className="pp-muted">{b.patient?.age} {b.patient?.ageUnit === 'Years' ? 'Y' : b.patient?.ageUnit} / {b.patient?.gender}{b.patient?.mobile ? ` · ${b.patient.mobile}` : ''}</div>
                  </td>
                  <td>
                    {b.tests.map((t, i) => (
                      <div key={i} className="pp-test">{t.testName} <span className={`badge ${STAGE_CLASS[t.stage] || ''}`}>{t.stage}</span></div>
                    ))}
                  </td>
                  <td style={{ textAlign: 'right' }}>{money(b.amount)}</td>
                  <td>
                    {b.reportsReady > 0 ? (
                      <>
                        <button type="button" onClick={() => openReport(b)}>View / Print</button>
                        <div className="pp-muted">{b.reportsReady} of {b.testCount} ready</div>
                      </>
                    ) : <span className="pp-muted">Not ready</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * The Payor Portal (/payor): a payor's own login. Books tests for its patients
 * (billed to the payor - they reach the lab's Sample Collection like any bill)
 * and views / prints the released reports of its own bills.
 */
export default function PayorPortal() {
  const { auth, logout } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [me, setMe] = useState(null);
  const [booked, setBooked] = useState(null);
  const tab = params.get('tab') === 'bills' ? 'bills' : 'book';

  useEffect(() => { api.get('/payor-portal/me').then((r) => setMe(r.data)).catch(() => {}); }, []);

  function signOut() {
    logout();
    navigate('/payor/login');
  }

  return (
    <div className="pp-page">
      <header className="pp-head">
        <div>
          <div className="pp-lab">{me?.lab?.name || auth?.client?.clientName}</div>
          <div className="pp-payor">Payor Portal · <b>{me?.payor?.name || auth?.user?.payorName}</b></div>
        </div>
        <div className="pp-user">
          <span>{auth?.user?.name || auth?.user?.username}</span>
          <button type="button" className="secondary" onClick={signOut}>Logout</button>
        </div>
      </header>

      <main className="pp-main">
        <div className="lab-step-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'book'} className={`lab-step-tab${tab === 'book' ? ' active' : ''}`} onClick={() => setParams({})}>New Booking</button>
          <button type="button" role="tab" aria-selected={tab === 'bills'} className={`lab-step-tab${tab === 'bills' ? ' active' : ''}`} onClick={() => setParams({ tab: 'bills' })}>My Bills &amp; Reports</button>
        </div>

        {booked && (
          <p className="success-text">
            Booked: Bill No <b>{booked.billNo}</b> for {money(Number(booked.totalAmount) - Number(booked.discount || 0))}. The lab will collect the sample.
            {' '}<button type="button" className="vl-inline-link" onClick={() => { setParams({ tab: 'bills' }); }}>See it in My Bills</button>
          </p>
        )}

        {tab === 'book'
          ? <NewBooking onBooked={(b) => { setBooked(b); window.scrollTo(0, 0); }} />
          : <MyBills key={booked?.id || 'bills'} highlight={booked?.id} />}
      </main>
    </div>
  );
}
