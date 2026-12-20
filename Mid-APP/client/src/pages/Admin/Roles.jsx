import { useEffect, useState } from 'react';
import api from '../../api/client';
import { SCREEN_CATALOG, useScreenCatalog } from '../../components/Layout';
import RoleScreens from './RoleScreens';

const EMPTY_FORM = { id: null, name: '', screens: [] };

/**
 * The lab's own roles (e.g. "Phlebotomist", "Accounts"): a name plus the
 * screens it opens. Only this lab sees them. The built-in roles' screens are
 * set in the table below. Users get roles on the Users page.
 */
export default function Roles() {
  const catalog = useScreenCatalog();
  const [roles, setRoles] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function load() {
    const { data } = await api.get('/client-admin/roles');
    setRoles(data.roles);
  }
  useEffect(() => { load().catch(() => setError('Could not load roles')); }, []);

  function toggleScreen(key) {
    setForm((f) => ({ ...f, screens: f.screens.includes(key) ? f.screens.filter((k) => k !== key) : [...f.screens, key] }));
  }

  async function save(e) {
    e.preventDefault();
    if (saving) return;
    setError('');
    setMessage('');
    setSaving(true);
    try {
      const body = { name: form.name, screens: form.screens };
      if (form.id) await api.put(`/client-admin/roles/${form.id}`, body);
      else await api.post('/client-admin/roles', body);
      setMessage(`Role "${form.name.trim()}" ${form.id ? 'updated' : 'created'}.`);
      setForm(EMPTY_FORM);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the role');
    } finally {
      setSaving(false);
    }
  }

  async function remove(role) {
    if (!window.confirm(`Delete the role "${role.name}"?`)) return;
    setError('');
    setMessage('');
    try {
      await api.delete(`/client-admin/roles/${role.id}`);
      setMessage(`Role "${role.name}" deleted.`);
      if (form.id === role.id) setForm(EMPTY_FORM);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not delete the role');
    }
  }

  const ownRoles = roles.filter((r) => !r.builtIn);
  const builtIn = roles.filter((r) => r.builtIn);

  return (
    <div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>{form.id ? `Edit role: ${form.name}` : 'Create a role'}</h3>
        <p className="cell-sub" style={{ margin: '2px 0 12px' }}>
          Name the role and tick the screens it can open. Give it to users on the Users page.
          ADMIN always has every screen.
        </p>
        <form onSubmit={save}>
          <label style={{ maxWidth: 360, display: 'block' }}>
            <span>Role name</span>
            <input value={form.name} maxLength={60} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Phlebotomist" required />
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 18px', margin: '12px 0' }}>
            {catalog.map((s) => (
              <label key={s.key} style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 400 }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={form.screens.includes(s.key)} onChange={() => toggleScreen(s.key)} />
                {s.label}
              </label>
            ))}
          </div>
          {error && <p className="error-text">{error}</p>}
          {message && <p style={{ color: '#115e59' }}>{message}</p>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" disabled={saving}>{saving ? 'Saving…' : (form.id ? 'Save role' : 'Create role')}</button>
            {form.id && <button type="button" className="secondary" onClick={() => setForm(EMPTY_FORM)}>Cancel</button>}
          </div>
        </form>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Your roles</h3>
        <table>
          <thead>
            <tr><th>Role</th><th>Screens</th><th>Users</th><th /></tr>
          </thead>
          <tbody>
            {ownRoles.map((r) => (
              <tr key={r.id}>
                <td><strong>{r.name}</strong></td>
                <td>{(r.screens || []).map((k) => SCREEN_CATALOG.find((s) => s.key === k)?.label || k).join(', ')}</td>
                <td>{r.userCount}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button type="button" className="secondary" onClick={() => setForm({ id: r.id, name: r.name, screens: r.screens || [] })}>Edit</button>{' '}
                  <button type="button" className="secondary" onClick={() => remove(r)} disabled={r.userCount > 0} title={r.userCount > 0 ? 'Change these users\' roles first' : ''}>Delete</button>
                </td>
              </tr>
            ))}
            {ownRoles.length === 0 && <tr><td colSpan={4} className="cell-sub">No roles of your own yet.</td></tr>}
          </tbody>
        </table>
        <p className="cell-sub" style={{ marginTop: 10 }}>
          Built-in roles: {builtIn.map((r) => `${r.name} (${r.userCount})`).join(', ') || '…'}
        </p>
      </div>

      {/* The built-in roles' screens (FRONT_OFFICE, LAB_USER, MANAGER, MASTER_MANAGER). */}
      <RoleScreens />
    </div>
  );
}
