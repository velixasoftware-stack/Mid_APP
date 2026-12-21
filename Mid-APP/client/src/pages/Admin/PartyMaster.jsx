import { useEffect, useMemo, useState } from 'react';
import api from '../../api/client';

const BLANK = {
  codeMode: 'auto', code: '', name: '', qualification: '', hospital: '', contactPerson: '', billingCycle: 'MONTHLY',
  mobile: '', whatsapp: '', sameAsMobile: true, email: '', address: '',
  sendEmail: false, sendWhatsApp: false, active: true, salesUserId: '',
  loginUsername: '', loginPassword: '', // Payor only: its Payor Portal login
};

// What differs between a Ref Doctor and a Payor; the rest of the form is shared.
const KINDS = {
  doctor: {
    title: 'Ref Doctor', codeKey: 'doctorCode', codeLabel: 'Doctor Code', codeHint: 'e.g. DR0101', nameLabel: 'Doctor Name', namePh: 'Dr. Name',
    list: () => api.get('/doctors', { params: { all: 1 } }), next: () => api.get('/doctors/next-code'),
    create: (b) => api.post('/doctors', b), update: (id, b) => api.put(`/doctors/${id}`, b),
  },
  payor: {
    title: 'Payor', codeKey: 'payorCode', codeLabel: 'Payor Code', codeHint: 'e.g. PY0101', nameLabel: 'Payor Name', namePh: 'Company / TPA / insurer',
    list: () => api.get('/masters/payors'), next: () => api.get('/masters/payors/next-code'),
    create: (b) => api.post('/masters/payors', b), update: (id, b) => api.put(`/masters/payors/${id}`, b),
  },
};

/**
 * Ref Doctor or Payor master (Payors screen): code (auto or typed), contacts,
 * whether reports go out by email / WhatsApp, and the Sales Person (a lab
 * user with the Marketing role).
 */
export default function PartyMaster({ kind = 'doctor', onSaved }) {
  const K = KINDS[kind];
  const isPayor = kind === 'payor';
  const [salesPeople, setSalesPeople] = useState([]);
  const [doctors, setDoctors] = useState(null);
  const [form, setForm] = useState(BLANK);
  const [editingId, setEditingId] = useState(null);
  const [nextCode, setNextCode] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  // Payor list: Reset Password for one of a payor's logins.
  const [resetLogin, setResetLogin] = useState(null); // { id, username }
  const [resetPw, setResetPw] = useState('');
  const [resetMsg, setResetMsg] = useState({ ok: '', err: '' });
  const editingRow = editingId ? (doctors || []).find((d) => d.id === editingId) : null;
  const editingLogins = editingRow?.PayorUsers || [];

  const load = async () => {
    const [list, code] = await Promise.all([K.list(), K.next()]);
    setDoctors(list.data);
    setNextCode(code.data[K.codeKey]);
  };
  useEffect(() => {
    setForm(BLANK); setEditingId(null);
    load().catch((e) => setError(e.response?.data?.message || 'Could not load'));
    api.get('/doctors/sales-persons').then((r) => setSalesPeople(r.data)).catch(() => setSalesPeople([]));
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const salesName = (id) => salesPeople.find((u) => u.id === id)?.name || '—';

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (doctors || []).filter((d) => !q || [d.name, d[K.codeKey], d.mobile, d.email, d.hospital, d.contactPerson].filter(Boolean).join(' ').toLowerCase().includes(q));
  }, [doctors, search]);

  function edit(d) {
    setEditingId(d.id);
    setError(''); setMessage('');
    setForm({
      codeMode: 'manual', code: d[K.codeKey] || '', name: d.name || '', qualification: d.qualification || '', hospital: d.hospital || '',
      contactPerson: d.contactPerson || '', billingCycle: d.billingCycle || 'MONTHLY',
      mobile: d.mobile || '', whatsapp: d.whatsapp || '', sameAsMobile: !d.whatsapp || d.whatsapp === d.mobile, email: d.email || '', address: d.address || '',
      sendEmail: !!d.sendEmail, sendWhatsApp: !!d.sendWhatsApp, active: d.active !== false, salesUserId: d.salesUserId ? String(d.salesUserId) : '',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function reset() { setEditingId(null); setForm(BLANK); }

  async function saveReset(u) {
    if (resetPw.length < 6) { setResetMsg({ ok: '', err: 'Password must be at least 6 characters' }); return; }
    try {
      await api.put(`/masters/payor-users/${u.id}`, { password: resetPw });
      setResetMsg({ ok: `Password reset for ${u.username}. Share the new password with the payor.`, err: '' });
      setResetLogin(null); setResetPw('');
    } catch (err) {
      setResetMsg({ ok: '', err: err.response?.data?.message || 'Could not reset the password' });
    }
  }

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError(''); setMessage('');
    const body = {
      [K.codeKey]: form.codeMode === 'auto' && !editingId ? '' : form.code,
      name: form.name,
      ...(isPayor ? { contactPerson: form.contactPerson, billingCycle: form.billingCycle } : { qualification: form.qualification, hospital: form.hospital }),
      mobile: form.mobile, whatsapp: form.sameAsMobile ? form.mobile : form.whatsapp, email: form.email, address: form.address,
      sendEmail: form.sendEmail, sendWhatsApp: form.sendWhatsApp, active: form.active, salesUserId: form.salesUserId || null,
      ...(isPayor && form.loginUsername.trim() ? { loginUsername: form.loginUsername.trim(), loginPassword: form.loginPassword } : {}),
    };
    try {
      const { data } = editingId ? await K.update(editingId, body) : await K.create(body);
      setMessage(`${data.name} (${data[K.codeKey]}) ${editingId ? 'updated' : 'created'}.${body.loginUsername ? ` Login ${body.loginUsername} created - the payor signs in at ${window.location.origin}/payor/login` : ''}`);
      reset();
      await load();
      onSaved?.();
    } catch (err) {
      setError(err.response?.data?.message || `Could not save the ${K.title.toLowerCase()}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>{editingId ? `Edit ${K.title}` : `Create ${K.title}`}</h3>
        {isPayor && (
          <p className="cell-sub" style={{ marginTop: -6 }}>
            A Payor is a corporate, TPA or insurer billed for its patients' tests on credit, at its own prices. It shows up as the
            "Credit" billing type on Order Creation and is invoiced on its billing cycle.
          </p>
        )}
        <form onSubmit={save} className="rdoc-form">
          <div className="rdoc-code">
            <span className="rdoc-label">{K.codeLabel}</span>
            {!editingId && (
              <span className="rdoc-radio">
                <label><input type="radio" name="codeMode" checked={form.codeMode === 'auto'} onChange={() => set({ codeMode: 'auto' })} /> Auto generate</label>
                <label><input type="radio" name="codeMode" checked={form.codeMode === 'manual'} onChange={() => set({ codeMode: 'manual' })} /> Enter manually</label>
              </span>
            )}
            {form.codeMode === 'auto' && !editingId
              ? <input value={nextCode} disabled aria-label={`${K.codeLabel} (auto)`} />
              : <input value={form.code} onChange={(e) => set({ code: e.target.value.toUpperCase() })} placeholder={K.codeHint} maxLength={30} required aria-label={K.codeLabel} />}
          </div>
          <label><span>{K.nameLabel} *</span><input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder={K.namePh} required /></label>
          {isPayor ? (
            <>
              <label><span>Contact Person</span><input value={form.contactPerson} onChange={(e) => set({ contactPerson: e.target.value })} /></label>
              <label><span>Billing Cycle</span>
                <select value={form.billingCycle} onChange={(e) => set({ billingCycle: e.target.value })}>
                  <option value="MONTHLY">Monthly</option><option value="WEEKLY">Weekly</option>
                </select>
              </label>
            </>
          ) : (
            <>
              <label><span>Qualification</span><input value={form.qualification} onChange={(e) => set({ qualification: e.target.value })} placeholder="MBBS, MD" /></label>
              <label><span>Hospital / Clinic</span><input value={form.hospital} onChange={(e) => set({ hospital: e.target.value })} /></label>
            </>
          )}
          <label><span>Mobile Number</span><input value={form.mobile} onChange={(e) => set({ mobile: e.target.value })} inputMode="tel" placeholder="98xxxxxxxx" /></label>
          <label>
            <span>WhatsApp Number</span>
            <input value={form.sameAsMobile ? form.mobile : form.whatsapp} disabled={form.sameAsMobile} onChange={(e) => set({ whatsapp: e.target.value })} inputMode="tel" />
            <small className="rdoc-inline"><input type="checkbox" checked={form.sameAsMobile} onChange={(e) => set({ sameAsMobile: e.target.checked })} /> Same as mobile</small>
          </label>
          <label><span>Email ID</span><input type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} placeholder="name@example.com" /></label>
          <label>
            <span>Sales Person</span>
            <select value={form.salesUserId} onChange={(e) => set({ salesUserId: e.target.value })}>
              <option value="">— None —</option>
              {salesPeople.map((u) => <option key={u.id} value={String(u.id)}>{u.name}{u.mobile ? ` · ${u.mobile}` : ''}</option>)}
            </select>
            {salesPeople.length === 0 && <small className="rdoc-inline">Create a user with the Marketing role (Admin → Users) to pick one here.</small>}
          </label>
          <label className="rdoc-wide"><span>Address</span><input value={form.address} onChange={(e) => set({ address: e.target.value })} /></label>
          <div className="rdoc-checks rdoc-wide">
            <label><input type="checkbox" checked={form.sendEmail} onChange={(e) => set({ sendEmail: e.target.checked })} /> Is Email Required <small>(send reports by email)</small></label>
            <label><input type="checkbox" checked={form.sendWhatsApp} onChange={(e) => set({ sendWhatsApp: e.target.checked })} /> Is WhatsApp Required <small>(send reports on WhatsApp)</small></label>
            <label><input type="checkbox" checked={form.active} onChange={(e) => set({ active: e.target.checked })} /> Active</label>
          </div>
          {isPayor && (editingLogins.length === 0 ? (
            <div className="rdoc-wide pm-login">
              <div className="pm-login-title">Payor Login <small>(optional - the payor signs in at {window.location.origin}/payor/login to book tests and print its reports)</small></div>
              <div className="pm-login-fields">
                <label><span>User Name</span><input value={form.loginUsername} onChange={(e) => set({ loginUsername: e.target.value })} autoComplete="off" placeholder="e.g. acmecorp" /></label>
                <label><span>Password {form.loginUsername.trim() ? '*' : ''}</span><input type="password" value={form.loginPassword} onChange={(e) => set({ loginPassword: e.target.value })} autoComplete="new-password" placeholder="min 6 characters" required={!!form.loginUsername.trim()} minLength={6} /></label>
              </div>
            </div>
          ) : (
            <div className="rdoc-wide pm-login">
              <div className="pm-login-title">Payor Login: <b>{editingLogins.map((u) => u.username).join(', ')}</b> <small>(reset the password from the list below)</small></div>
            </div>
          ))}
          <div className="rdoc-actions rdoc-wide">
            {editingId && <button type="button" className="secondary" onClick={reset}>Cancel</button>}
            <button type="submit" disabled={busy}>{busy ? 'Saving…' : editingId ? `Update ${K.title}` : `Create ${K.title}`}</button>
          </div>
        </form>
        {error && <p className="error-text">{error}</p>}
        {message && <p style={{ color: '#115e59', fontWeight: 600 }}>{message}</p>}
      </div>

      <div className="card">
        <div className="masters-row" style={{ marginBottom: 8 }}>
          <strong style={{ alignSelf: 'center' }}>{K.title}s ({doctors ? doctors.length : '…'})</strong>
          <input className="masters-search" placeholder="Search name, code, mobile, email…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {resetMsg.ok && <p className="success-text">{resetMsg.ok}</p>}
        {resetMsg.err && <p className="error-text">{resetMsg.err}</p>}
        <div className="masters-table-wrap">
          <table className="orders-table">
            <thead><tr><th>Code</th><th>{isPayor ? 'Payor' : 'Doctor'}</th><th>Mobile</th><th>WhatsApp</th><th>Email</th><th>Reports by</th><th>Sales Person</th>{isPayor && <th>Login User Name</th>}<th>Status</th><th /></tr></thead>
            <tbody>
              {shown.map((d) => (
                <tr key={d.id} style={d.active === false ? { opacity: 0.6 } : undefined}>
                  <td><b>{d[K.codeKey] || '—'}</b></td>
                  <td>{d.name}{(d.qualification || d.hospital || d.contactPerson) && <div className="cell-sub">{[d.qualification, d.hospital, d.contactPerson, isPayor && (d.billingCycle === 'WEEKLY' ? 'Weekly' : 'Monthly')].filter(Boolean).join(' · ')}</div>}</td>
                  <td>{d.mobile || '—'}</td>
                  <td>{d.whatsapp || '—'}</td>
                  <td>{d.email || '—'}</td>
                  <td>{[d.sendEmail && 'Email', d.sendWhatsApp && 'WhatsApp'].filter(Boolean).join(' + ') || '—'}</td>
                  <td>{d.salesUserId ? salesName(d.salesUserId) : '—'}</td>
                  {isPayor && (
                    <td>
                      {(d.PayorUsers || []).length === 0 ? <span className="cell-sub">No login</span> : d.PayorUsers.map((u) => (
                        <div key={u.id} className="pm-login-row">
                          <b style={u.active ? undefined : { color: '#94a3b8' }}>{u.username}</b>{!u.active && <span className="cell-sub"> (inactive)</span>}
                          {resetLogin?.id === u.id ? (
                            <span className="pm-reset">
                              <input type="password" value={resetPw} onChange={(e) => setResetPw(e.target.value)} placeholder="New password" autoComplete="new-password" autoFocus />
                              <button type="button" onClick={() => saveReset(u)}>Save</button>
                              <button type="button" className="secondary" onClick={() => { setResetLogin(null); setResetPw(''); }}>Cancel</button>
                            </span>
                          ) : (
                            <button type="button" className="pm-reset-btn" onClick={() => { setResetLogin(u); setResetPw(''); setResetMsg({ ok: '', err: '' }); }}>Reset Password</button>
                          )}
                        </div>
                      ))}
                    </td>
                  )}
                  <td><span className={`badge ${d.active === false ? 'EXPIRED' : 'PAID'}`}>{d.active === false ? 'Inactive' : 'Active'}</span></td>
                  <td><button type="button" className="secondary" onClick={() => edit(d)}>Edit</button></td>
                </tr>
              ))}
              {doctors && shown.length === 0 && <tr><td colSpan={isPayor ? 10 : 9} className="cell-sub">{doctors.length ? 'No match.' : `No ${K.title.toLowerCase()}s yet.`}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
