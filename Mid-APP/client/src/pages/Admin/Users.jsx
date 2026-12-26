import { useEffect, useState } from 'react';
import api from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { locationTypeLabel } from './Locations';

const EMPTY_FORM = {
  id: null, userType: 'EMPLOYEE', username: '', password: '', name: '', email: '', mobile: '', department: '', designation: '',
  qualification: '', signatureName: '', signaturePath: null,
  roleIds: [], allLocations: true, locationIds: [], active: true,
};

/**
 * The lab's staff logins. Users are created here only (never from the Chief
 * Admin console): by the lab's ADMIN, or by Chief Admin signed in on this
 * lab's URL. A user is an Employee or a Doctor; a doctor's qualification,
 * designation and signature print on the reports they release. A user works
 * at every location or only at the locations they are tagged to.
 */
export default function Users() {
  const { auth } = useAuth();
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [locations, setLocations] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [signatureFile, setSignatureFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');

  async function load() {
    const [u, r, l, dp] = await Promise.all([
      api.get('/client-admin/users'),
      api.get('/client-admin/roles'),
      api.get('/client-admin/locations'),
      api.get('/client-admin/departments'),
    ]);
    setDepartments(dp.data);
    setUsers(u.data);
    setRoles(r.data.roles);
    setLocations(l.data);
  }
  useEffect(() => { load().catch(() => setError('Could not load users')); }, []);

  const activeLocations = locations.filter((l) => l.active);
  const deptOf = (name) => departments.find((x) => x.name.toLowerCase() === (name || '').trim().toLowerCase());
  const deptOptions = departments.filter((x) => x.active || x === deptOf(form.department));
  const isDoctor = form.userType === 'DOCTOR';
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const toggle = (key, id) => setForm((f) => ({ ...f, [key]: f[key].includes(id) ? f[key].filter((x) => x !== id) : [...f[key], id] }));

  function reset() {
    setForm(EMPTY_FORM);
    setSignatureFile(null);
  }

  function edit(u) {
    setError('');
    setMessage('');
    setSignatureFile(null);
    setForm({
      id: u.id, userType: u.userType || 'EMPLOYEE', username: u.username, password: '', name: u.name || '', email: u.email || '',
      mobile: u.mobile || '', department: u.department || '', designation: u.designation || '',
      qualification: u.qualification || '', signatureName: u.signatureName || '', signaturePath: u.signaturePath,
      roleIds: u.roles.map((r) => r.id), allLocations: u.allLocations, locationIds: u.locationIds || [], active: u.active,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function save(e) {
    e.preventDefault();
    if (saving) return;
    if (form.roleIds.length === 0) { setError('Select at least one role'); return; }
    if (activeLocations.length > 0 && !form.allLocations && form.locationIds.length === 0) {
      setError('Tag the user to at least one location, or tick All locations');
      return;
    }
    setError('');
    setMessage('');
    setSaving(true);
    try {
      const body = {
        userType: form.userType, name: form.name, email: form.email, mobile: form.mobile, department: form.department,
        designation: form.designation, qualification: isDoctor ? form.qualification : null, signatureName: isDoctor ? form.signatureName : null,
        roleIds: form.roleIds,
        ...(activeLocations.length > 0 ? { allLocations: form.allLocations, locationIds: form.allLocations ? [] : form.locationIds } : {}),
      };
      let userId = form.id;
      if (form.id) {
        await api.put(`/client-admin/users/${form.id}`, { ...body, active: form.active });
        if (form.password) await api.put(`/client-admin/users/${form.id}/password`, { password: form.password });
      } else {
        const { data } = await api.post('/client-admin/users', { ...body, username: form.username, password: form.password });
        userId = data.id;
      }
      if (isDoctor && signatureFile) {
        const fd = new FormData();
        fd.append('signature', signatureFile);
        await api.post(`/client-admin/users/${userId}/signature`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      }
      setMessage(form.id ? `User ${form.username} updated.` : `${isDoctor ? 'Doctor' : 'User'} ${form.username} created. They sign in at this same address.`);
      reset();
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the user');
    } finally {
      setSaving(false);
    }
  }

  const locationNames = (u) => {
    if (u.allLocations || !(u.locationIds || []).length) return 'All';
    return u.locationIds.map((id) => locations.find((l) => l.id === id)?.name || '?').join(', ');
  };
  const q = search.trim().toLowerCase();
  const shown = users.filter((u) => !q || [u.username, u.name, u.mobile, u.userType, ...u.roles.map((r) => r.name)].some((v) => (v || '').toLowerCase().includes(q)));

  const typeBtn = (value, label) => (
    <button
      type="button"
      onClick={() => setForm((f) => ({ ...f, userType: value }))}
      className={form.userType === value ? '' : 'secondary'}
      style={{ minWidth: 120 }}
    >
      {label}
    </button>
  );

  return (
    <div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>{form.id ? `Edit user: ${form.username}` : 'Create a user'}</h3>
        <p className="cell-sub" style={{ margin: '2px 0 12px' }}>
          Staff sign in at <strong>{window.location.host}</strong> with their username and password - no client code.
        </p>
        <form onSubmit={save}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <span style={{ fontWeight: 600, fontSize: 13, marginRight: 4 }}>User type</span>
            {typeBtn('EMPLOYEE', 'Employee')}
            {typeBtn('DOCTOR', 'Doctor')}
          </div>

          <div className="form-grid">
            <label><span>Username</span>
              <input value={form.username} onChange={set('username')} disabled={!!form.id} required autoComplete="off" />
            </label>
            <label><span>{form.id ? 'New password (leave blank to keep)' : 'Password'}</span>
              <input type="password" value={form.password} onChange={set('password')} required={!form.id} minLength={4} autoComplete="new-password" />
            </label>
            <label><span>Full name</span><input value={form.name} onChange={set('name')} placeholder={isDoctor ? 'e.g. Dr. K. Rao' : ''} /></label>
            <label><span>Mobile</span><input value={form.mobile} onChange={set('mobile')} /></label>
            <label><span>Email</span><input type="email" value={form.email} onChange={set('email')} /></label>
            <label><span>Department</span>
              <select value={deptOf(form.department)?.name || (form.department ? '__old' : '')} onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))}>
                <option value="">{departments.length ? '— Select department —' : 'No departments – create them on the Departments screen'}</option>
                {form.department && !deptOf(form.department) && <option value="__old" disabled>{form.department} (not in list)</option>}
                {deptOptions.map((x) => <option key={x.id} value={x.name}>{x.name}{x.histo ? ' (Histopathology)' : ''}</option>)}
              </select>
              {deptOf(form.department)?.histo && <small className="cell-sub">Shows in the Histopathology pathologist dropdown.</small>}
            </label>
            {!isDoctor && <label><span>Designation</span><input value={form.designation} onChange={set('designation')} /></label>}
            {form.id && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={form.active} onChange={set('active')} disabled={form.id === auth?.user?.id} />
                <span>Active</span>
              </label>
            )}
          </div>

          {isDoctor && (
            <fieldset style={{ border: '1px solid #99f6e4', background: '#f8fafc', borderRadius: 10, padding: '12px 14px', margin: '14px 0 0' }}>
              <legend style={{ fontWeight: 700, fontSize: 13, color: '#0f766e', padding: '0 6px' }}>Doctor details (printed on reports)</legend>
              <div className="form-grid">
                <label><span>Qualification</span><input value={form.qualification} onChange={set('qualification')} placeholder="e.g. MBBS, MD (Pathology)" /></label>
                <label><span>Designation</span><input value={form.designation} onChange={set('designation')} placeholder="e.g. Consultant Pathologist" /></label>
                <label><span>Name printed with signature</span><input value={form.signatureName} onChange={set('signatureName')} placeholder="Leave blank to use the full name" /></label>
                <label><span>Signature image</span>
                  <input type="file" accept="image/png,image/jpeg" onChange={(e) => setSignatureFile(e.target.files?.[0] || null)} />
                </label>
              </div>
              {(signatureFile || form.signaturePath) && (
                <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span className="cell-sub">{signatureFile ? 'New signature:' : 'Current signature:'}</span>
                  <img src={signatureFile ? URL.createObjectURL(signatureFile) : form.signaturePath} alt="Signature" style={{ height: 40, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 6, padding: 2 }} />
                </div>
              )}
            </fieldset>
          )}

          {activeLocations.length > 0 && (
            <div style={{ margin: '14px 0 0' }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>Locations</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 18px', marginTop: 6 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  <input type="checkbox" style={{ width: 'auto' }} checked={form.allLocations} onChange={set('allLocations')} />
                  All locations
                </label>
                {!form.allLocations && activeLocations.map((l) => (
                  <label key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 400 }}>
                    <input type="checkbox" style={{ width: 'auto' }} checked={form.locationIds.includes(l.id)} onChange={() => toggle('locationIds', l.id)} />
                    {l.name}<span className="cell-sub">({locationTypeLabel(l.locationType)})</span>
                  </label>
                ))}
              </div>
              {!form.allLocations && <p className="cell-sub" style={{ margin: '4px 0 0' }}>The user can sign in only at the ticked locations.</p>}
            </div>
          )}

          <div style={{ margin: '14px 0 12px' }}>
            <span style={{ fontWeight: 600, fontSize: 13 }}>Roles</span>
            <span className="cell-sub" style={{ marginLeft: 8 }}>Create more roles, with their screens, in Roles &amp; Screens.</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 18px', marginTop: 6 }}>
              {/* Your own roles (Roles & Screens) plus ADMIN, MARKETING and MASTER_MANAGER. The other
                  built-in roles show only on a user who already has one, so it can be kept or removed. */}
              {roles.filter((r) => !r.builtIn || ['ADMIN', 'MARKETING', 'MASTER_MANAGER'].includes(r.name) || form.roleIds.includes(r.id)).map((r) => (
                <label key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 400 }}>
                  <input type="checkbox" style={{ width: 'auto' }} checked={form.roleIds.includes(r.id)} onChange={() => toggle('roleIds', r.id)} />
                  {r.name}{!r.builtIn && <span className="cell-sub"> (your role)</span>}
                </label>
              ))}
            </div>
          </div>
          {error && <p className="error-text">{error}</p>}
          {message && <p style={{ color: '#115e59' }}>{message}</p>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" disabled={saving}>{saving ? 'Saving…' : (form.id ? 'Save user' : `Create ${isDoctor ? 'doctor' : 'user'}`)}</button>
            {form.id && <button type="button" className="secondary" onClick={reset}>Cancel</button>}
          </div>
        </form>
      </div>

      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0 }}>Users ({users.length})</h3>
          <input placeholder="Search username, name, role…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ maxWidth: 280 }} />
        </div>
        <table style={{ marginTop: 12 }}>
          <thead>
            <tr><th>Username</th><th>Name</th><th>Type</th><th>Roles</th><th>Locations</th><th>Status</th><th /></tr>
          </thead>
          <tbody>
            {shown.map((u) => (
              <tr key={u.id}>
                <td><strong>{u.username}</strong></td>
                <td>
                  {u.name}
                  <div className="cell-sub">{u.userType === 'DOCTOR' ? [u.qualification, u.designation].filter(Boolean).join(' · ') : u.mobile}</div>
                </td>
                <td>
                  {u.userType === 'DOCTOR' ? 'Doctor' : 'Employee'}
                  {u.userType === 'DOCTOR' && <div className="cell-sub">{u.signaturePath ? 'Signature added' : 'No signature'}</div>}
                </td>
                <td>{u.roles.map((r) => r.name).join(', ')}</td>
                <td>{locationNames(u)}</td>
                <td><span className={`badge ${u.active ? 'PAID' : 'EXPIRED'}`}>{u.active ? 'Active' : 'Inactive'}</span></td>
                <td><button type="button" className="secondary" onClick={() => edit(u)}>Edit</button></td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={7} className="cell-sub">{users.length ? 'No match.' : 'No users yet - create the first one above.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
