import { useEffect, useMemo, useState } from 'react';
import api from '../../api/client';

const BLANK = {
  codeMode: 'auto', doctorCode: '', name: '', qualification: '', hospital: '',
  mobile: '', whatsapp: '', sameAsMobile: true, email: '', address: '',
  sendEmail: false, sendWhatsApp: false, active: true,
};

/**
 * Ref Doctor master (Payors screen): referring doctors with an auto or
 * manually entered doctor code, mobile, WhatsApp number and email, and
 * whether reports are sent to them by email / WhatsApp.
 */
export default function RefDoctors() {
  const [doctors, setDoctors] = useState(null);
  const [form, setForm] = useState(BLANK);
  const [editingId, setEditingId] = useState(null);
  const [nextCode, setNextCode] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = async () => {
    const [list, code] = await Promise.all([api.get('/doctors', { params: { all: 1 } }), api.get('/doctors/next-code')]);
    setDoctors(list.data);
    setNextCode(code.data.doctorCode);
  };
  useEffect(() => { load().catch((e) => setError(e.response?.data?.message || 'Could not load doctors')); }, []);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (doctors || []).filter((d) => !q || [d.name, d.doctorCode, d.mobile, d.email, d.hospital].filter(Boolean).join(' ').toLowerCase().includes(q));
  }, [doctors, search]);

  function edit(d) {
    setEditingId(d.id);
    setError(''); setMessage('');
    setForm({
      codeMode: 'manual', doctorCode: d.doctorCode || '', name: d.name || '', qualification: d.qualification || '', hospital: d.hospital || '',
      mobile: d.mobile || '', whatsapp: d.whatsapp || '', sameAsMobile: !d.whatsapp || d.whatsapp === d.mobile, email: d.email || '', address: d.address || '',
      sendEmail: !!d.sendEmail, sendWhatsApp: !!d.sendWhatsApp, active: d.active !== false,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function reset() { setEditingId(null); setForm(BLANK); }

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError(''); setMessage('');
    const body = {
      doctorCode: form.codeMode === 'auto' && !editingId ? '' : form.doctorCode,
      name: form.name, qualification: form.qualification, hospital: form.hospital,
      mobile: form.mobile, whatsapp: form.sameAsMobile ? form.mobile : form.whatsapp, email: form.email, address: form.address,
      sendEmail: form.sendEmail, sendWhatsApp: form.sendWhatsApp, active: form.active,
    };
    try {
      const { data } = editingId ? await api.put(`/doctors/${editingId}`, body) : await api.post('/doctors', body);
      setMessage(`${data.name} (${data.doctorCode}) ${editingId ? 'updated' : 'created'}.`);
      reset();
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the doctor');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>{editingId ? 'Edit Ref Doctor' : 'Create Ref Doctor'}</h3>
        <form onSubmit={save} className="rdoc-form">
          <div className="rdoc-code">
            <span className="rdoc-label">Doctor Code</span>
            {!editingId && (
              <span className="rdoc-radio">
                <label><input type="radio" name="codeMode" checked={form.codeMode === 'auto'} onChange={() => set({ codeMode: 'auto' })} /> Auto generate</label>
                <label><input type="radio" name="codeMode" checked={form.codeMode === 'manual'} onChange={() => set({ codeMode: 'manual' })} /> Enter manually</label>
              </span>
            )}
            {form.codeMode === 'auto' && !editingId
              ? <input value={nextCode} disabled aria-label="Doctor code (auto)" />
              : <input value={form.doctorCode} onChange={(e) => set({ doctorCode: e.target.value.toUpperCase() })} placeholder="e.g. DR0101" maxLength={30} required aria-label="Doctor code" />}
          </div>
          <label><span>Doctor Name *</span><input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Dr. Name" required /></label>
          <label><span>Qualification</span><input value={form.qualification} onChange={(e) => set({ qualification: e.target.value })} placeholder="MBBS, MD" /></label>
          <label><span>Hospital / Clinic</span><input value={form.hospital} onChange={(e) => set({ hospital: e.target.value })} /></label>
          <label><span>Mobile Number</span><input value={form.mobile} onChange={(e) => set({ mobile: e.target.value })} inputMode="tel" placeholder="98xxxxxxxx" /></label>
          <label>
            <span>WhatsApp Number</span>
            <input value={form.sameAsMobile ? form.mobile : form.whatsapp} disabled={form.sameAsMobile} onChange={(e) => set({ whatsapp: e.target.value })} inputMode="tel" />
            <small className="rdoc-inline"><input type="checkbox" checked={form.sameAsMobile} onChange={(e) => set({ sameAsMobile: e.target.checked })} /> Same as mobile</small>
          </label>
          <label><span>Email ID</span><input type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} placeholder="doctor@example.com" /></label>
          <label className="rdoc-wide"><span>Address</span><input value={form.address} onChange={(e) => set({ address: e.target.value })} /></label>
          <div className="rdoc-checks rdoc-wide">
            <label><input type="checkbox" checked={form.sendEmail} onChange={(e) => set({ sendEmail: e.target.checked })} /> Is Email Required <small>(send reports to the doctor by email)</small></label>
            <label><input type="checkbox" checked={form.sendWhatsApp} onChange={(e) => set({ sendWhatsApp: e.target.checked })} /> Is WhatsApp Required <small>(send reports on WhatsApp)</small></label>
            <label><input type="checkbox" checked={form.active} onChange={(e) => set({ active: e.target.checked })} /> Active</label>
          </div>
          <div className="rdoc-actions rdoc-wide">
            {editingId && <button type="button" className="secondary" onClick={reset}>Cancel</button>}
            <button type="submit" disabled={busy}>{busy ? 'Saving…' : editingId ? 'Update Doctor' : 'Create Doctor'}</button>
          </div>
        </form>
        {error && <p className="error-text">{error}</p>}
        {message && <p style={{ color: '#115e59', fontWeight: 600 }}>{message}</p>}
      </div>

      <div className="card">
        <div className="masters-row" style={{ marginBottom: 8 }}>
          <strong style={{ alignSelf: 'center' }}>Ref Doctors ({doctors ? doctors.length : '…'})</strong>
          <input className="masters-search" placeholder="Search name, code, mobile, email…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="masters-table-wrap">
          <table className="orders-table">
            <thead><tr><th>Code</th><th>Doctor</th><th>Mobile</th><th>WhatsApp</th><th>Email</th><th>Reports by</th><th>Status</th><th /></tr></thead>
            <tbody>
              {shown.map((d) => (
                <tr key={d.id} style={d.active === false ? { opacity: 0.6 } : undefined}>
                  <td><b>{d.doctorCode || '—'}</b></td>
                  <td>{d.name}{(d.qualification || d.hospital) && <div className="cell-sub">{[d.qualification, d.hospital].filter(Boolean).join(' · ')}</div>}</td>
                  <td>{d.mobile || '—'}</td>
                  <td>{d.whatsapp || '—'}</td>
                  <td>{d.email || '—'}</td>
                  <td>{[d.sendEmail && 'Email', d.sendWhatsApp && 'WhatsApp'].filter(Boolean).join(' + ') || '—'}</td>
                  <td><span className={`badge ${d.active === false ? 'EXPIRED' : 'PAID'}`}>{d.active === false ? 'Inactive' : 'Active'}</span></td>
                  <td><button type="button" className="secondary" onClick={() => edit(d)}>Edit</button></td>
                </tr>
              ))}
              {doctors && shown.length === 0 && <tr><td colSpan={8} className="cell-sub">{doctors.length ? 'No doctor matches.' : 'No ref doctors yet.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
