import { useEffect, useState } from 'react';
import api from '../../api/client';

const EMPTY = { id: null, name: '', histo: false, active: true };

/**
 * The lab's departments. A department is picked on a user's form (Users screen).
 * Users of a department marked Histopathology are the doctors offered in the
 * pathologist dropdown on a Histopathology case (Accession, Case Worklist).
 */
export default function Departments() {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function load() {
    const { data } = await api.get('/client-admin/departments');
    setRows(data);
  }
  useEffect(() => { load().catch(() => setError('Could not load the departments')); }, []);

  async function save(e) {
    e.preventDefault();
    if (saving) return;
    setSaving(true); setError(''); setMessage('');
    try {
      const body = { name: form.name, histo: form.histo };
      if (form.id) await api.put(`/client-admin/departments/${form.id}`, { ...body, active: form.active });
      else await api.post('/client-admin/departments', body);
      setMessage(form.id ? `Department ${form.name.trim()} updated.` : `Department ${form.name.trim()} created.`);
      setForm(EMPTY);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the department');
    } finally { setSaving(false); }
  }

  async function toggle(d) {
    setError(''); setMessage('');
    try {
      await api.put(`/client-admin/departments/${d.id}`, { active: !d.active });
      await load();
    } catch (err) { setError(err.response?.data?.message || 'Could not update the department'); }
  }

  return (
    <div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>{form.id ? `Edit department: ${rows.find((r) => r.id === form.id)?.name || ''}` : 'Create a department'}</h3>
        <p className="cell-sub" style={{ margin: '2px 0 12px' }}>
          Departments are picked on the user form. Users of a <b>Histopathology</b> department appear in the pathologist dropdown on Histopathology cases.
        </p>
        <form onSubmit={save}>
          <div className="form-grid">
            <label><span>Department name *</span>
              <input value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Histopathology, Biochemistry" required />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, alignSelf: 'end' }}>
              <input type="checkbox" style={{ width: 'auto' }} checked={form.histo} onChange={(e) => setForm({ ...form, histo: e.target.checked })} />
              <span>Histopathology department (its doctors are the pathologists)</span>
            </label>
            {form.id && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, alignSelf: 'end' }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
                <span>Active</span>
              </label>
            )}
          </div>
          {error && <p className="error-text">{error}</p>}
          {message && <p style={{ color: '#047857', fontWeight: 600 }}>{message}</p>}
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button type="submit" disabled={saving}>{saving ? 'Saving…' : form.id ? 'Update' : 'Create'}</button>
            {form.id && <button type="button" className="secondary" onClick={() => { setForm(EMPTY); setError(''); }}>Cancel</button>}
          </div>
        </form>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Departments ({rows.length})</h3>
        <table style={{ marginTop: 12 }}>
          <thead><tr><th>Department</th><th>Histopathology</th><th>Users</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.id}>
                <td><b>{d.name}</b></td>
                <td>{d.histo ? <span className="badge">Yes – pathologists</span> : '—'}</td>
                <td>{d.users}</td>
                <td>{d.active ? 'Active' : <span className="cell-sub">Inactive</span>}</td>
                <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                  <button type="button" className="secondary" onClick={() => { setForm({ id: d.id, name: d.name, histo: d.histo, active: d.active }); setError(''); setMessage(''); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Edit</button>{' '}
                  <button type="button" className="secondary" onClick={() => toggle(d)}>{d.active ? 'Deactivate' : 'Activate'}</button>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="cell-sub">No departments yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
