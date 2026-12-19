import { useEffect, useState } from 'react';
import api from '../../api/client';

const EMPTY = { name: 'NABL', validFrom: '', validTo: '', file: null };

const fmtDate = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

/** "Valid 01 Jan 2026 – 31 Dec 2027", "Valid from …", "No date limit". */
function periodText(l) {
  if (l.validFrom && l.validTo) return `Valid ${fmtDate(l.validFrom)} – ${fmtDate(l.validTo)}`;
  if (l.validFrom) return `Valid from ${fmtDate(l.validFrom)}`;
  if (l.validTo) return `Valid until ${fmtDate(l.validTo)}`;
  return 'No date limit';
}

function statusBadge(l) {
  if (!l.active) return <span className="accr-badge off">Inactive</span>;
  if (l.validToday) return <span className="accr-badge on">Printing on reports</span>;
  return <span className="accr-badge wait">Outside its dates</span>;
}

/**
 * Report & Branding: the lab's accreditation logos (NABL, CAP …). Each has a
 * name, an Active switch and Valid From / To dates. Tests are tagged with a
 * logo in Test Master. A report prints the logo that was valid when it was
 * approved - later changes here never change reports already approved.
 */
export default function AccreditationLogos() {
  const [logos, setLogos] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState(null); // { id, name, validFrom, validTo, file }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [fileKey, setFileKey] = useState(0);

  const load = () => api.get('/branding/accreditation-logos').then((r) => setLogos(r.data));
  useEffect(() => { load().catch(() => setLogos([])); }, []);

  async function run(fn, done) {
    setBusy(true); setError(''); setMessage('');
    try { await fn(); await load(); setMessage(done); } catch (e) { setError(e.response?.data?.message || 'Could not save'); } finally { setBusy(false); }
  }

  function addLogo(e) {
    e.preventDefault();
    if (!form.file) { setError('Choose the logo image to upload'); return; }
    const fd = new FormData();
    fd.append('image', form.file);
    fd.append('name', form.name);
    fd.append('validFrom', form.validFrom);
    fd.append('validTo', form.validTo);
    run(() => api.post('/branding/accreditation-logos', fd), `${form.name} logo added.`)
      .then(() => { setForm(EMPTY); setFileKey((k) => k + 1); });
  }

  function saveEdit(e) {
    e.preventDefault();
    const fd = new FormData();
    if (editing.file) fd.append('image', editing.file);
    fd.append('name', editing.name);
    fd.append('validFrom', editing.validFrom || '');
    fd.append('validTo', editing.validTo || '');
    run(() => api.put(`/branding/accreditation-logos/${editing.id}`, fd), 'Logo updated.').then(() => setEditing(null));
  }

  const toggle = (l) => run(() => api.put(`/branding/accreditation-logos/${l.id}`, { active: !l.active }),
    `${l.name} is now ${l.active ? 'inactive' : 'active'}.`);

  return (
    <div className="card">
      <h3>Accreditation Logos (NABL etc.)</h3>
      <p style={{ fontSize: 13, color: '#64748b' }}>
        Upload your accreditation logos. Mark tests as accredited in <strong>Test Master</strong> (choose the logo when there is more than one).
        A report prints the logo of its accredited tests only while the logo is <strong>Active</strong> and inside its <strong>Valid From / To</strong> dates
        on the day the report is approved - and keeps it for good: switching a logo off, its dates ending, or removing the test later does not change
        reports already approved. Other tests on such a report are marked * as outside the accreditation scope.
      </p>

      <form onSubmit={addLogo} className="accr-form">
        <label><span>Logo name *</span>
          <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="NABL" maxLength={60} required />
        </label>
        <label><span>Logo image *</span>
          <input key={fileKey} type="file" accept="image/png,image/jpeg" onChange={(e) => setForm((f) => ({ ...f, file: e.target.files[0] || null }))} />
        </label>
        <label><span>Valid From</span>
          <input type="date" value={form.validFrom} onChange={(e) => setForm((f) => ({ ...f, validFrom: e.target.value }))} />
        </label>
        <label><span>Valid To</span>
          <input type="date" value={form.validTo} onChange={(e) => setForm((f) => ({ ...f, validTo: e.target.value }))} />
        </label>
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : '+ Add Logo'}</button>
      </form>
      {error && <p className="error-text">{error}</p>}
      {message && <p style={{ color: '#115e59', margin: '8px 0 0' }}>{message}</p>}

      <div className="accr-list" style={{ marginTop: 14 }}>
        {logos === null && <p className="cell-sub">Loading…</p>}
        {logos?.length === 0 && <p className="cell-sub">No accreditation logos yet.</p>}
        {logos?.map((l) => (editing?.id === l.id ? (
          <form key={l.id} className="accr-row" onSubmit={saveEdit}>
            <img src={l.logoUrl} alt={l.name} />
            <div className="accr-form">
              <label><span>Name</span><input value={editing.name} onChange={(e) => setEditing((x) => ({ ...x, name: e.target.value }))} maxLength={60} required /></label>
              <label><span>New image (optional)</span><input type="file" accept="image/png,image/jpeg" onChange={(e) => setEditing((x) => ({ ...x, file: e.target.files[0] || null }))} /></label>
              <label><span>Valid From</span><input type="date" value={editing.validFrom || ''} onChange={(e) => setEditing((x) => ({ ...x, validFrom: e.target.value }))} /></label>
              <label><span>Valid To</span><input type="date" value={editing.validTo || ''} onChange={(e) => setEditing((x) => ({ ...x, validTo: e.target.value }))} /></label>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="submit" disabled={busy}>Save</button>
              <button type="button" className="secondary" onClick={() => setEditing(null)}>Cancel</button>
            </div>
          </form>
        ) : (
          <div key={l.id} className={`accr-row${l.active ? '' : ' off'}`}>
            <img src={l.logoUrl} alt={l.name} />
            <div>
              <strong>{l.name}</strong>{statusBadge(l)}
              <div className="accr-meta">{periodText(l)} · {l.testCount} test{l.testCount === 1 ? '' : 's'} tagged</div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="secondary" disabled={busy}
                onClick={() => setEditing({ id: l.id, name: l.name, validFrom: l.validFrom || '', validTo: l.validTo || '', file: null })}>Edit</button>
              <button type="button" className={l.active ? 'secondary' : ''} disabled={busy} onClick={() => toggle(l)}>
                {l.active ? 'Make Inactive' : 'Make Active'}
              </button>
            </div>
          </div>
        )))}
      </div>
    </div>
  );
}
