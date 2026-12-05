import { useEffect, useState } from 'react';
import api from '../../api/client';

export const LOCATION_TYPES = [
  { value: 'PROCESSING', label: 'Processing Location', hint: 'Tests are run here' },
  { value: 'COLLECTION', label: 'Collection Centre', hint: 'Samples are collected here and sent on' },
  { value: 'BOTH', label: 'Both', hint: 'Collects samples and runs tests' },
];
export const locationTypeLabel = (v) => LOCATION_TYPES.find((t) => t.value === v)?.label || 'Both';

const EMPTY_FORM = { id: null, name: '', locationType: 'PROCESSING', address: '', phone: '', active: true, isMain: false };

/**
 * The lab's own locations: processing labs, collection centres, or both.
 * The first one created is the Main location. Users are tagged to locations
 * on the Users screen.
 */
export default function Locations() {
  const [locations, setLocations] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function load() {
    const { data } = await api.get('/client-admin/locations');
    setLocations(data);
  }
  useEffect(() => { load().catch(() => setError('Could not load locations')); }, []);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  function edit(l) {
    setError('');
    setMessage('');
    setForm({ id: l.id, name: l.name, locationType: l.locationType, address: l.address || '', phone: l.phone || '', active: l.active, isMain: l.isMain });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function save(e) {
    e.preventDefault();
    if (saving) return;
    setError('');
    setMessage('');
    setSaving(true);
    try {
      const body = { name: form.name, locationType: form.locationType, address: form.address, phone: form.phone };
      if (form.id) {
        await api.put(`/client-admin/locations/${form.id}`, { ...body, active: form.active });
        setMessage(`Location "${form.name.trim()}" updated.`);
      } else {
        const { data } = await api.post('/client-admin/locations', body);
        setMessage(`Location "${data.name}" created${data.isMain ? ' as your Main location' : ''}. Tag users to it on the Users screen.`);
      }
      setForm(EMPTY_FORM);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the location');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>{form.id ? `Edit location: ${form.name}` : 'Create a location'}</h3>
        <form onSubmit={save}>
          <div style={{ margin: '4px 0 14px' }}>
            <span style={{ fontWeight: 600, fontSize: 13 }}>Location type</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 6 }}>
              {LOCATION_TYPES.map((t) => (
                <label
                  key={t.value}
                  style={{
                    display: 'flex', alignItems: 'flex-start', gap: 8, padding: '10px 14px', borderRadius: 10, cursor: 'pointer', minWidth: 210,
                    border: `2px solid ${form.locationType === t.value ? '#2563eb' : '#e2e8f0'}`,
                    background: form.locationType === t.value ? '#eff6ff' : '#fff', fontWeight: 400,
                  }}
                >
                  <input type="radio" name="locationType" value={t.value} checked={form.locationType === t.value} onChange={set('locationType')} style={{ width: 'auto', marginTop: 3 }} />
                  <span><strong style={{ display: 'block' }}>{t.label}</strong><span className="cell-sub">{t.hint}</span></span>
                </label>
              ))}
            </div>
          </div>
          <div className="form-grid">
            <label><span>Location name</span><input value={form.name} onChange={set('name')} placeholder="e.g. Kukatpally Collection Centre" required /></label>
            <label><span>Phone</span><input value={form.phone} onChange={set('phone')} /></label>
            <label style={{ gridColumn: '1 / -1' }}><span>Address</span><input value={form.address} onChange={set('address')} /></label>
            {form.id && !form.isMain && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={form.active} onChange={set('active')} />
                <span>Active</span>
              </label>
            )}
          </div>
          {error && <p className="error-text">{error}</p>}
          {message && <p style={{ color: '#166534' }}>{message}</p>}
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button type="submit" disabled={saving}>{saving ? 'Saving…' : (form.id ? 'Save location' : 'Create location')}</button>
            {form.id && <button type="button" className="secondary" onClick={() => setForm(EMPTY_FORM)}>Cancel</button>}
          </div>
        </form>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Locations ({locations.length})</h3>
        <table>
          <thead>
            <tr><th>Location</th><th>Type</th><th>Address / Phone</th><th>Tagged users</th><th>Status</th><th /></tr>
          </thead>
          <tbody>
            {locations.map((l) => (
              <tr key={l.id}>
                <td><strong>{l.name}</strong>{l.isMain && <span className="badge PAID" style={{ marginLeft: 6 }}>Main</span>}</td>
                <td>{locationTypeLabel(l.locationType)}</td>
                <td>{l.address || '—'}<div className="cell-sub">{l.phone}</div></td>
                <td>{l.userCount}</td>
                <td><span className={`badge ${l.active ? 'PAID' : 'EXPIRED'}`}>{l.active ? 'Active' : 'Inactive'}</span></td>
                <td><button type="button" className="secondary" onClick={() => edit(l)}>Edit</button></td>
              </tr>
            ))}
            {locations.length === 0 && <tr><td colSpan={6} className="cell-sub">No locations yet. The first one you create becomes the Main location.</td></tr>}
          </tbody>
        </table>
        <p className="cell-sub" style={{ marginTop: 10 }}>
          Users with &quot;All locations&quot; can work at every location. Others sign in only at the locations they are tagged to.
        </p>
      </div>
    </div>
  );
}
