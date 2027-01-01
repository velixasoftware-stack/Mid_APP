import { useEffect, useState } from 'react';
import api from '../../api/client';

const BLANK = { name: '', topMarginMm: '', bottomMarginMm: '' };

// Report Branding > Outside Labs: the labs this client sends samples to, each
// with its own letterhead. The report an outside lab sends back is printed as
// it is on that lab's letterhead (Orders > Send Out). Shown only when Chief
// Admin has turned outsourced reports on for this client.
export default function OutsourceLabs() {
  const [enabled, setEnabled] = useState(false);
  const [labs, setLabs] = useState([]);
  const [form, setForm] = useState(BLANK);
  const [file, setFile] = useState(null);
  const [fileKey, setFileKey] = useState(0); // remounts the file input to clear it
  const [editId, setEditId] = useState(null);
  const [editForm, setEditForm] = useState(BLANK);
  const [editFile, setEditFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function load() {
    const { data } = await api.get('/branding/outsource-labs');
    setLabs(data);
  }
  useEffect(() => {
    api.get('/billing-settings').then(({ data }) => {
      setEnabled(!!data.allowOutsourceReports);
      if (data.allowOutsourceReports) load();
    }).catch(() => {});
  }, []);

  if (!enabled) return null;

  function payload(values, letterhead) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(values)) if (v !== undefined) fd.append(k, v);
    if (letterhead) fd.append('letterhead', letterhead);
    return fd;
  }

  async function run(action, done) {
    if (saving) return;
    setSaving(true); setError(''); setMessage('');
    try {
      await action();
      await load();
      done?.();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the lab');
    } finally {
      setSaving(false);
    }
  }

  function handleAdd(e) {
    e.preventDefault();
    if (!form.name.trim()) { setError('Enter the lab name'); return; }
    run(() => api.post('/branding/outsource-labs', payload(form, file)), () => {
      setMessage(`"${form.name.trim()}" added.`);
      setForm(BLANK); setFile(null); setFileKey((k) => k + 1);
    });
  }

  function startEdit(lab) {
    setEditId(lab.id);
    setEditForm({ name: lab.name, topMarginMm: lab.topMarginMm ?? '', bottomMarginMm: lab.bottomMarginMm ?? '' });
    setEditFile(null);
    setError(''); setMessage('');
  }

  function handleSaveEdit(lab) {
    run(() => api.put(`/branding/outsource-labs/${lab.id}`, payload(editForm, editFile)), () => {
      setEditId(null);
      setMessage(`"${editForm.name.trim()}" saved.`);
    });
  }

  function toggleActive(lab) {
    run(() => api.put(`/branding/outsource-labs/${lab.id}`, payload({ active: String(!lab.active) })));
  }

  return (
    <div className="card">
      <h3>Outside Labs</h3>
      <p style={{ fontSize: 13, color: '#64748b' }}>
        Labs you send samples to. Give each one its own letterhead: when that lab sends its report back, upload it
        on the order (Orders &gt; Send Out) and it prints as it is on this letterhead. With a full A4 (portrait)
        letterhead the report fills the whole page, as the lab sent it, with the letterhead behind it. Leave Top /
        Bottom space empty for that; fill them in only if the report must be shrunk to sit between the letterhead's
        header and footer. A wide letterhead is a header strip, with the report below it. A lab with no letterhead
        uses your own letterhead.
      </p>
      {error && <p className="error-text">{error}</p>}
      {message && <p className="success-text">{message}</p>}

      <form onSubmit={handleAdd}>
        <div className="form-grid" style={{ alignItems: 'end' }}>
          <label><span>Lab Name</span>
            <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. City Reference Lab" />
          </label>
          <label><span>Letterhead (PNG/JPG)</span>
            <input key={fileKey} type="file" accept="image/png,image/jpeg" onChange={(e) => setFile(e.target.files[0] || null)} />
          </label>
          <label><span>Top space (mm)</span>
            <input type="number" min="0" max="120" value={form.topMarginMm} onChange={(e) => setForm((f) => ({ ...f, topMarginMm: e.target.value }))} placeholder="0" />
          </label>
          <label><span>Bottom space (mm)</span>
            <input type="number" min="0" max="120" value={form.bottomMarginMm} onChange={(e) => setForm((f) => ({ ...f, bottomMarginMm: e.target.value }))} placeholder="0" />
          </label>
          <div><button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Add Lab'}</button></div>
        </div>
      </form>

      <table style={{ marginTop: 12 }}>
        <thead><tr><th>Lab</th><th>Letterhead</th><th>Top / Bottom (mm)</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {labs.map((lab) => (editId === lab.id ? (
            <tr key={lab.id}>
              <td><input value={editForm.name} onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))} /></td>
              <td><input type="file" accept="image/png,image/jpeg" onChange={(e) => setEditFile(e.target.files[0] || null)} /></td>
              <td>
                <input type="number" min="0" max="120" style={{ width: 64 }} value={editForm.topMarginMm} placeholder="0" onChange={(e) => setEditForm((f) => ({ ...f, topMarginMm: e.target.value }))} />
                {' / '}
                <input type="number" min="0" max="120" style={{ width: 64 }} value={editForm.bottomMarginMm} placeholder="0" onChange={(e) => setEditForm((f) => ({ ...f, bottomMarginMm: e.target.value }))} />
              </td>
              <td>{lab.active ? 'Active' : 'Inactive'}</td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <button type="button" onClick={() => handleSaveEdit(lab)} disabled={saving}>Save</button>{' '}
                <button type="button" className="secondary" onClick={() => setEditId(null)}>Cancel</button>
              </td>
            </tr>
          ) : (
            <tr key={lab.id}>
              <td><strong>{lab.name}</strong></td>
              <td>
                {lab.letterheadUrl
                  ? <a href={lab.letterheadUrl} target="_blank" rel="noreferrer"><img src={lab.letterheadUrl} alt={`${lab.name} letterhead`} style={{ height: 48, width: 'auto', maxWidth: 'none', border: '1px solid #e2e8f0' }} /></a>
                  : <span className="cell-sub">None - uses your letterhead</span>}
              </td>
              <td>{lab.topMarginMm || lab.bottomMarginMm ? `${lab.topMarginMm ?? 0} / ${lab.bottomMarginMm ?? 0}` : 'Full page'}</td>
              <td><span className={`badge ${lab.active ? 'PAID' : 'EXPIRED'}`}>{lab.active ? 'Active' : 'Inactive'}</span></td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <button type="button" className="secondary" onClick={() => startEdit(lab)}>Edit</button>{' '}
                <button type="button" className="secondary" onClick={() => toggleActive(lab)} disabled={saving}>
                  {lab.active ? 'Make Inactive' : 'Make Active'}
                </button>
              </td>
            </tr>
          )))}
          {labs.length === 0 && <tr><td colSpan={5}>No outside labs yet.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
