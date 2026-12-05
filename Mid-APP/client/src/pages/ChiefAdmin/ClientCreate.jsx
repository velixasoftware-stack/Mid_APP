import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { labUrl, localLabUrl, BASE_DOMAIN } from '../../utils/tenant';
import SearchSelect from '../../components/SearchSelect';
import { calculatePlanAmount, BASE_USER_COUNT, BASE_MONTHLY_AMOUNT, EXTRA_USER_AMOUNT } from '../../utils/pricing';

function blankLocation() {
  return { name: '', address: '' };
}

// "Care Diagnostics Lab" -> "care-diagnostics-lab" (a suggestion; Chief Admin can change it).
function suggestSubdomain(name) {
  return (name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '');
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

export default function ClientCreate() {
  const { auth } = useAuth();
  // A MARKETING user (no ADMIN role) always creates clients assigned to themselves.
  const marketingSelf = !(auth?.user?.roles || []).includes('ADMIN') ? auth?.user?.username : null;
  const [form, setForm] = useState({
    clientName: '', subdomain: '', mobile: '', email: '', address: '', salesPerson: '', marketingPersonPrice: '0',
    startDate: todayISO(), endDate: '', qrPaymentRequired: true, isFreeTrial: false,
  });
  // Only for the plan amount - the lab creates its own users on its URL.
  const [userCount, setUserCount] = useState(2);
  const [subdomainEdited, setSubdomainEdited] = useState(false);
  // Optional branches; the first one is Main. Left empty = a single-location client.
  const [locationRows, setLocationRows] = useState([blankLocation()]);
  const [monthlyAmountOverride, setMonthlyAmountOverride] = useState(null); // null = auto-calculated from the plan
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [marketingPersons, setMarketingPersons] = useState([]);
  const [nextClientCode, setNextClientCode] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    api.get('/clients/marketing-persons').then((r) => setMarketingPersons(r.data));
    api.get('/clients/next-code').then((r) => setNextClientCode(r.data.clientCode));
  }, []);

  function update(field, value) {
    setForm((f) => {
      const next = { ...f, [field]: value };
      // Suggest the subdomain from the name until Chief Admin types one.
      if (field === 'clientName' && !subdomainEdited) next.subdomain = suggestSubdomain(value);
      return next;
    });
  }

  const calculatedMonthlyAmount = calculatePlanAmount(userCount) + (Number(form.marketingPersonPrice) || 0);
  const totalMonthlyAmount = monthlyAmountOverride ?? calculatedMonthlyAmount;

  function handleUserCountChange(value) {
    setUserCount(Math.max(1, Math.min(50, Number(value) || 1)));
  }

  function updateLocationRow(index, field, value) {
    setLocationRows((rows) => rows.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  }

  function removeLocationRow(index) {
    setLocationRows((rows) => (rows.length === 1 ? [blankLocation()] : rows.filter((_, i) => i !== index)));
  }

  const namedLocations = locationRows.map((l) => l.name.trim()).filter(Boolean);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    if (!form.startDate || !form.endDate) {
      setError('Start Date and End Date are required');
      return;
    }
    if (form.endDate < form.startDate) {
      setError('End Date cannot be before Start Date');
      return;
    }
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(form.subdomain)) {
      setError('Subdomain may use only small letters, numbers and hyphens (e.g. "care")');
      return;
    }

    const seenLocations = new Set();
    for (const name of namedLocations) {
      if (seenLocations.has(name.toLowerCase())) {
        setError(`Location "${name}" is entered more than once`);
        return;
      }
      seenLocations.add(name.toLowerCase());
    }

    setLoading(true);
    try {
      const payload = {
        ...form,
        locations: locationRows.filter((l) => l.name.trim()),
        monthlyAmount: totalMonthlyAmount,
      };
      const { data } = await api.post('/clients', payload);
      setResult(data);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to create client');
    } finally {
      setLoading(false);
    }
  }

  if (result) {
    return (
      <div className="card">
        <h3>Client "{result.client.clientName}" created (Code: {result.client.clientCode})</h3>
        <p>Subscription: {form.startDate} to {form.endDate} · ₹{result.client.monthlyAmount}/month</p>
        {result.locations?.length > 0 && (
          <p>Locations: {result.locations.map((name, i) => (i === 0 ? `${name} (Main)` : name)).join(', ')}</p>
        )}
        <div style={{ marginTop: 12, background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: 8, padding: 12 }}>
          <strong>Lab address:</strong>{' '}
          <a href={result.url} target="_blank" rel="noreferrer">{result.url}</a>
          <span className="cell-sub"> (local: <a href={localLabUrl(result.client.subdomain)} target="_blank" rel="noreferrer">{localLabUrl(result.client.subdomain)}</a>)</span>
          <p style={{ margin: '6px 0 0', fontSize: 13 }}>
            No users were created. Open the lab address, sign in with <strong>your own Chief Admin username and password</strong>,
            then create the lab's roles (Admin → Roles &amp; Screens) and users (Admin → Users). Its masters start empty.
          </p>
        </div>
        {result.systemUser && (
          <div style={{ marginTop: 16, background: '#fef9c3', border: '1px solid #fde68a', borderRadius: 8, padding: 12 }}>
            <strong>Chief Admin support login:</strong>
            <p style={{ margin: '6px 0 0' }}>
              Username <strong>{result.systemUser.username}</strong> ·
              Password <strong>{result.systemUser.password}</strong>
            </p>
            <p style={{ margin: '6px 0 0', fontSize: 12, color: '#854d0e' }}>
              This is the standard Chief Admin support password, the same on every client - nothing to write down.
              It isn't counted as one of this client's billable users. You can also skip typing it entirely via
              "Log In as This Client" on this client's detail page.
            </p>
          </div>
        )}
        <button style={{ marginTop: 16 }} onClick={() => navigate('/chief-admin')}>
          Done — Back to Dashboard
        </button>
      </div>
    );
  }

  return (
    <div className="card">
      <h3>Create Client</h3>
      <form onSubmit={handleSubmit}>
        <div className="form-grid">
          <label><span>Client Code</span>
            <input value={nextClientCode || 'Generating…'} disabled />
          </label>
          <label><span>Client Name</span><input value={form.clientName} onChange={(e) => update('clientName', e.target.value)} required /></label>
          <label><span>Lab URL (subdomain)</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                value={form.subdomain}
                onChange={(e) => { setSubdomainEdited(true); update('subdomain', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '')); }}
                placeholder="e.g. care"
                maxLength={63}
                required
              />
              <span className="cell-sub" style={{ whiteSpace: 'nowrap' }}>.{BASE_DOMAIN}</span>
            </div>
            {form.subdomain && <span className="cell-sub">Staff will sign in at {labUrl(form.subdomain)}</span>}
          </label>
          <label><span>Mobile</span><input value={form.mobile} onChange={(e) => update('mobile', e.target.value)} /></label>
          <label><span>Email</span><input value={form.email} onChange={(e) => update('email', e.target.value)} /></label>
          <label><span>Address</span><input value={form.address} onChange={(e) => update('address', e.target.value)} /></label>
          {marketingSelf ? (
            <label><span>Sales Person</span>
              <input value={marketingSelf} disabled title="Clients you create are assigned to you" />
            </label>
          ) : (
            <div><span>Sales Person</span>
              <SearchSelect
                options={marketingPersons.map((m) => ({ value: m.username, label: `${m.name || m.username} (${m.username})` }))}
                value={form.salesPerson}
                onChange={(v) => update('salesPerson', v)}
                placeholder="Search marketing person…"
              />
            </div>
          )}
          <label><span>Marketing Person Price (₹/month)</span>
            <input type="number" min={0} value={form.marketingPersonPrice} onChange={(e) => update('marketingPersonPrice', e.target.value)} />
          </label>
          <label><span>Subscription Start Date</span>
            <input type="date" value={form.startDate} onChange={(e) => update('startDate', e.target.value)} required />
          </label>
          <label><span>Subscription End Date</span>
            <input type="date" value={form.endDate} onChange={(e) => update('endDate', e.target.value)} required />
          </label>
          <label><span>Free Trial</span>
            <select value={form.isFreeTrial ? 'yes' : 'no'} onChange={(e) => update('isFreeTrial', e.target.value === 'yes')}>
              <option value="no">No — charge for this first cycle</option>
              <option value="yes">Yes — this first cycle (the dates above) is free</option>
            </select>
          </label>
          <label><span>Expected Users (plan amount only)</span>
            <input type="number" min={1} max={50} value={userCount} onChange={(e) => handleUserCountChange(e.target.value)} />
          </label>
          <label><span>QR / Online Payment</span>
            <select value={form.qrPaymentRequired ? 'yes' : 'no'} onChange={(e) => update('qrPaymentRequired', e.target.value === 'yes')}>
              <option value="yes">Required — client self-pays via QR</option>
              <option value="no">Not required — I'll record payments manually</option>
            </select>
          </label>
          <div>
            <span style={{ display: 'block', marginBottom: 6, fontWeight: 600, fontSize: 13 }}>Monthly Subscription Amount</span>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                type="number"
                min={0}
                value={totalMonthlyAmount}
                onChange={(e) => setMonthlyAmountOverride(e.target.value === '' ? 0 : Number(e.target.value))}
              />
              {monthlyAmountOverride != null && (
                <button type="button" className="secondary" onClick={() => setMonthlyAmountOverride(null)}>
                  Reset
                </button>
              )}
            </div>
          </div>
        </div>
        <p style={{ fontSize: 13, color: '#64748b', marginTop: -8 }}>
          Plan: ₹{BASE_MONTHLY_AMOUNT}/month covers {BASE_USER_COUNT} users, +₹{EXTRA_USER_AMOUNT}/month per additional
          user, + Marketing Person Price if set — auto-calculated as ₹{calculatedMonthlyAmount}/month above, but you
          can type a different amount to override it for this client (e.g. a custom negotiated rate). This is what's
          billed every month, and multiplies exactly for 3/6/12-month advance payments.
        </p>
        {form.isFreeTrial && (
          <p style={{ fontSize: 13, color: '#166534', marginTop: -8 }}>
            Free Trial is on — the client gets full access from {form.startDate || '…'} through {form.endDate || '…'}
            at no charge. Their next cycle after that will bill the normal monthly amount.
          </p>
        )}

        <h4>Locations</h4>
        <p style={{ fontSize: 13, color: '#64748b', marginTop: -8 }}>
          Optional - leave empty for a single-location client. The first location is Main: its prices are the client's
          own prices, and other locations use them until the client sets their own. With 2 or more locations the
          lab's login asks for a Location, and each user can be kept to one location.
        </p>
        {locationRows.map((l, i) => (
          <div className="form-grid" key={i} style={{ alignItems: 'end' }}>
            <label><span>{i === 0 ? 'Main Location Name' : `Location ${i + 1} Name`}</span>
              <input value={l.name} onChange={(e) => updateLocationRow(i, 'name', e.target.value)} placeholder={i === 0 ? 'e.g. Hyderabad' : 'e.g. Warangal'} />
            </label>
            <label><span>Address (optional)</span>
              <input value={l.address} onChange={(e) => updateLocationRow(i, 'address', e.target.value)} />
            </label>
            <div>
              {(locationRows.length > 1 || l.name || l.address) && (
                <button type="button" className="secondary" onClick={() => removeLocationRow(i)}>Remove</button>
              )}
            </div>
          </div>
        ))}
        <button type="button" className="secondary" style={{ marginBottom: 12 }} onClick={() => setLocationRows((rows) => [...rows, blankLocation()])}>
          + Add Location
        </button>

        {error && <p className="error-text">{error}</p>}
        <button type="submit" disabled={loading} style={{ marginTop: 16 }}>
          {loading ? 'Creating…' : 'Create Client'}
        </button>
      </form>
    </div>
  );
}
