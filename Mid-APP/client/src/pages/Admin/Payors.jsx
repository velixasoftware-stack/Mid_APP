import { useEffect, useState } from 'react';
import api from '../../api/client';
import SearchSelect from '../../components/SearchSelect';
import { downloadFile } from '../../utils/download';
import PartyMaster from './PartyMaster';

function PayorMaster() {
  const [tests, setTests] = useState([]);
  const [prices, setPrices] = useState([]);
  const [payors, setPayors] = useState([]);
  const [selectedPayorId, setSelectedPayorId] = useState('');
  const [payorPrices, setPayorPrices] = useState([]);
  const [payorPriceForm, setPayorPriceForm] = useState({ testId: '', price: '' });

  const [bulkPreview, setBulkPreview] = useState(null);
  const [bulkFile, setBulkFile] = useState(null);
  const [bulkMessage, setBulkMessage] = useState('');

  async function loadAll() {
    const [testsRes, pricesRes, payorsRes] = await Promise.all([
      api.get('/masters/tests'),
      api.get('/masters/client-test-price'),
      api.get('/masters/payors'),
    ]);
    setTests(testsRes.data);
    setPrices(pricesRes.data);
    setPayors(payorsRes.data);
  }
  useEffect(() => { loadAll(); }, []);

  function reloadPayorPrices() {
    if (!selectedPayorId) return;
    api.get(`/masters/payors/${selectedPayorId}/test-prices`).then((r) => setPayorPrices(r.data));
  }

  useEffect(() => {
    setBulkPreview(null);
    setBulkFile(null);
    setBulkMessage('');
    if (!selectedPayorId) { setPayorPrices([]); return; }
    reloadPayorPrices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPayorId]);

  async function handleSetPayorPrice(e) {
    e.preventDefault();
    await api.put(`/masters/payors/${selectedPayorId}/test-prices`, {
      testId: Number(payorPriceForm.testId), price: Number(payorPriceForm.price),
    });
    setPayorPriceForm({ testId: '', price: '' });
    reloadPayorPrices();
  }

  async function handleBulkPreview(e) {
    e.preventDefault();
    if (!bulkFile) return;
    setBulkMessage('');
    const formData = new FormData();
    formData.append('file', bulkFile);
    const { data } = await api.post(`/masters/payors/${selectedPayorId}/test-prices/upload/preview`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    setBulkPreview(data);
  }

  async function handleBulkCommit() {
    const rows = bulkPreview.preview.filter((r) => r.valid).map((r) => ({ testCode: r.testCode, price: r.price }));
    const { data } = await api.post(`/masters/payors/${selectedPayorId}/test-prices/upload/commit`, { rows });
    setBulkMessage(`Uploaded: ${data.success.length} succeeded, ${data.errors.length} failed.`);
    setBulkPreview(null);
    setBulkFile(null);
    reloadPayorPrices();
  }

  return (
    <div>
      {/* Create / edit payors - the same form as Ref Doctors. */}
      <PartyMaster kind="payor" onSaved={loadAll} />

      <PayorLogins payors={payors} />

      <div className="card">
        <h3>Payor Test Pricing</h3>
        <p style={{ fontSize: 13, color: '#64748b' }}>
          Pick a payor, then set its negotiated price per test. A test with no price set here is billed to that
          payor at the client's standard price.
        </p>
        <div style={{ maxWidth: 340, marginBottom: 14 }}>
          <span style={{ display: 'block', marginBottom: 6, fontWeight: 600, fontSize: 13 }}>Payor</span>
          <SearchSelect
            options={payors.map((p) => ({ value: p.id, label: p.name }))}
            value={selectedPayorId}
            onChange={setSelectedPayorId}
            placeholder="Search payor…"
          />
        </div>

        {selectedPayorId && (
          <>
            <form onSubmit={handleSetPayorPrice} className="form-grid" style={{ alignItems: 'end' }}>
              <div><span>Test</span>
                <SearchSelect
                  options={tests.map((t) => ({ value: t.id, label: `${t.testCode} — ${t.testName}` }))}
                  value={payorPriceForm.testId}
                  onChange={(testId) => setPayorPriceForm((f) => ({ ...f, testId }))}
                  placeholder="Search by test code or name…"
                />
              </div>
              <label><span>Payor Price (₹)</span><input type="number" value={payorPriceForm.price} onChange={(e) => setPayorPriceForm((f) => ({ ...f, price: e.target.value }))} required /></label>
              <button type="submit" disabled={!payorPriceForm.testId}>Set Price</button>
            </form>
            <table>
              <thead><tr><th>Test Code</th><th>Test Name</th><th>Standard Price</th><th>Payor Price</th></tr></thead>
              <tbody>
                {payorPrices.map((p) => {
                  const standard = prices.find((sp) => sp.testId === p.testId);
                  return (
                    <tr key={p.id}>
                      <td>{p.TestMaster?.testCode}</td>
                      <td>{p.TestMaster?.testName}</td>
                      <td>{standard ? `₹${standard.price}` : '—'}</td>
                      <td>₹{p.price}</td>
                    </tr>
                  );
                })}
                {payorPrices.length === 0 && <tr><td colSpan={4}>No payor-specific prices set — every test bills at the standard price.</td></tr>}
              </tbody>
            </table>
          </>
        )}
      </div>

      {selectedPayorId && (
        <div className="card">
          <h3>Bulk Update — Payor Test Prices</h3>
          <p style={{ fontSize: 13, color: '#64748b' }}>
            Columns: TEST_CODE, TEST_NAME, PRICE. The template downloads pre-filled with this payor's current
            prices — leave PRICE blank for a test to keep it billing at the client's standard price.
          </p>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <button
              type="button"
              className="secondary"
              onClick={() => downloadFile(`/masters/payors/${selectedPayorId}/test-prices/template`, 'payor-test-price-template.xlsx')}
            >
              Download Template
            </button>
          </div>
          <form onSubmit={handleBulkPreview} className="form-grid" style={{ alignItems: 'end' }}>
            <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => setBulkFile(e.target.files[0])} />
            <button type="submit" disabled={!bulkFile}>Preview</button>
          </form>

          {bulkPreview && (
            <>
              <p>{bulkPreview.validRows} valid, {bulkPreview.invalidRows} invalid of {bulkPreview.totalRows} rows.</p>
              <table>
                <thead><tr><th>Row</th><th>Test Code</th><th>Price</th><th>Status</th></tr></thead>
                <tbody>
                  {bulkPreview.preview.map((r) => (
                    <tr key={r.row}>
                      <td>{r.row}</td><td>{r.testCode}</td><td>{r.price}</td>
                      <td>{r.valid ? <span className="badge PAID">Valid</span> : <span className="badge EXPIRED">{r.errors.join('; ')}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button onClick={handleBulkCommit} disabled={bulkPreview.validRows === 0} style={{ marginTop: 12 }}>
                Upload {bulkPreview.validRows} Valid Rows
              </button>
            </>
          )}
          {bulkMessage && <p>{bulkMessage}</p>}
        </div>
      )}
    </div>
  );
}

const NEW_LOGIN = { username: '', name: '', mobile: '', password: '' };

/**
 * The payor's own logins for the Payor Portal (/payor/login on this lab's
 * address): the payor books tests under its name and prints its reports.
 */
function PayorLogins({ payors }) {
  const [payorId, setPayorId] = useState('');
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState(NEW_LOGIN);
  const [msg, setMsg] = useState({ ok: '', err: '' });
  const [resetFor, setResetFor] = useState(null);
  const [newPassword, setNewPassword] = useState('');

  function reload(id = payorId) {
    if (!id) { setUsers([]); return; }
    api.get(`/masters/payors/${id}/users`).then((r) => setUsers(r.data)).catch(() => setUsers([]));
  }
  useEffect(() => { reload(payorId); setMsg({ ok: '', err: '' }); }, [payorId]); // eslint-disable-line react-hooks/exhaustive-deps

  const fail = (err) => setMsg({ ok: '', err: err.response?.data?.message || 'Failed' });

  async function create(e) {
    e.preventDefault();
    try {
      await api.post(`/masters/payors/${payorId}/users`, form);
      setMsg({ ok: `Login ${form.username} created. The payor signs in at ${window.location.origin}/payor/login`, err: '' });
      setForm(NEW_LOGIN);
      reload();
    } catch (err) { fail(err); }
  }
  async function update(u, body, ok) {
    try { await api.put(`/masters/payor-users/${u.id}`, body); setMsg({ ok, err: '' }); reload(); } catch (err) { fail(err); }
  }

  return (
    <div className="card">
      <h3>Payor Logins</h3>
      <p style={{ fontSize: 13, color: '#64748b' }}>
        Give a payor its own login. The payor signs in at <b>{window.location.origin}/payor/login</b>, books tests for its
        patients (billed to this payor at its prices - they appear in Sample Collection like any bill) and prints the
        reports of its own bills. It sees nothing else.
      </p>
      <div style={{ maxWidth: 340, marginBottom: 14 }}>
        <span style={{ display: 'block', marginBottom: 6, fontWeight: 600, fontSize: 13 }}>Payor</span>
        <SearchSelect options={payors.map((p) => ({ value: p.id, label: p.name }))} value={payorId} onChange={setPayorId} placeholder="Search payor…" />
      </div>
      {payorId && (
        <>
          <form onSubmit={create} className="form-grid" style={{ alignItems: 'end' }}>
            <label><span>Username *</span><input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required /></label>
            <label><span>Name</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label><span>Mobile</span><input value={form.mobile} maxLength={10} onChange={(e) => setForm({ ...form, mobile: e.target.value })} /></label>
            <label><span>Password * (min 6)</span><input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required autoComplete="new-password" /></label>
            <div><button type="submit">Create Login</button></div>
          </form>
          {msg.ok && <p className="success-text">{msg.ok}</p>}
          {msg.err && <p className="error-text">{msg.err}</p>}
          {users.length === 0 ? <p style={{ fontSize: 13, color: '#64748b' }}>No login for this payor yet.</p> : (
            <table className="pl-users">
              <thead><tr><th>Username</th><th>Name</th><th>Mobile</th><th>Status</th><th>Last login</th><th>Actions</th></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className={u.active ? '' : 'pl-off'}>
                    <td><b>{u.username}</b></td>
                    <td>{u.name || '-'}</td>
                    <td>{u.mobile || '-'}</td>
                    <td><span className={`badge ${u.active ? 'PAID' : 'CANCELLED'}`}>{u.active ? 'Active' : 'Inactive'}</span></td>
                    <td>{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className="secondary" onClick={() => update(u, { active: !u.active }, u.active ? `${u.username} deactivated` : `${u.username} activated`)}>
                        {u.active ? 'Deactivate' : 'Activate'}
                      </button>{' '}
                      {resetFor === u.id ? (
                        <>
                          <input type="password" placeholder="New password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} style={{ width: 130 }} autoComplete="new-password" />{' '}
                          <button type="button" onClick={async () => { await update(u, { password: newPassword }, `Password reset for ${u.username}`); setResetFor(null); setNewPassword(''); }}>Save</button>{' '}
                          <button type="button" className="secondary" onClick={() => { setResetFor(null); setNewPassword(''); }}>Cancel</button>
                        </>
                      ) : <button type="button" onClick={() => { setResetFor(u.id); setNewPassword(''); }}>Reset Password</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}

/** Payors screen: Payor or Ref Doctor creation, picked with the radio at the top. */
export default function Payors() {
  const [kind, setKind] = useState(() => sessionStorage.getItem('vl_payor_kind') || 'payor');
  const pick = (k) => { setKind(k); sessionStorage.setItem('vl_payor_kind', k); };
  return (
    <div>
      <div className="card rdoc-switch" role="radiogroup" aria-label="Create">
        <label className={kind === 'payor' ? 'on' : ''}><input type="radio" name="payorKind" checked={kind === 'payor'} onChange={() => pick('payor')} /> Payor</label>
        <label className={kind === 'doctor' ? 'on' : ''}><input type="radio" name="payorKind" checked={kind === 'doctor'} onChange={() => pick('doctor')} /> Ref Doctor</label>
      </div>
      {kind === 'payor' ? <PayorMaster /> : <PartyMaster kind="doctor" />}
    </div>
  );
}
