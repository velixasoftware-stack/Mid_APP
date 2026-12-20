import { useEffect, useState } from 'react';
import api from '../../api/client';
import RadTemplates from './RadTemplates';

/**
 * Radiology Setup: per modality (the radiology tests' group - CT, MRI, USG,
 * X-Ray ...) its booking slots (hours, slot length, patients per slot), its
 * room on the token queue / TV, and the patient preparation checklist.
 */
export default function RadSetup() {
  const [rows, setRows] = useState(null);
  const [msg, setMsg] = useState({});
  const [newName, setNewName] = useState('');
  const [view, setView] = useState(() => (new URLSearchParams(window.location.search).get('tab') === 'templates' ? 'templates' : 'modalities'));
  const load = () => api.get('/radiology/modalities').then((r) => setRows(r.data.map((m) => ({ ...m, prepText: (m.prepItems || []).join('\n') }))));
  useEffect(() => { load(); }, []);

  const set = (i, k, v) => setRows((p) => p.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  async function save(i) {
    const r = rows[i];
    setMsg((m) => ({ ...m, [r.name]: null }));
    try {
      const { data } = await api.put('/radiology/modalities', { ...r, prepItems: r.prepText.split('\n') });
      setMsg((m) => ({ ...m, [r.name]: { ok: true, text: data.message } }));
      load();
    } catch (err) { setMsg((m) => ({ ...m, [r.name]: { ok: false, text: err.response?.data?.message || 'Could not save' } })); }
  }
  const slotCount = (r) => {
    const t = (s) => { const [h, m] = String(s || '').split(':').map(Number); return h * 60 + m; };
    const n = Math.floor((t(r.endTime) - t(r.startTime)) / (Number(r.slotMinutes) || 15));
    return Number.isFinite(n) && n > 0 ? n * (Number(r.perSlot) || 1) : 0;
  };

  return (
    <div className="rad-page">
      <div className="rad-title"><h2>Radiology Setup</h2><span className="cell-sub">Slots, rooms and preparation per modality - and the report templates</span></div>
      <div className="rad-tabs" style={{ marginBottom: 12 }}>
        <button type="button" className={view === 'modalities' ? 'on' : ''} onClick={() => setView('modalities')}>Modalities &amp; Slots</button>
        <button type="button" className={view === 'templates' ? 'on' : ''} onClick={() => setView('templates')}>Report Templates</button>
      </div>
      {view === 'templates' ? <RadTemplates /> : (<>
      <div className="card cell-sub" style={{ marginBottom: 12 }}>
        A test goes to Radiology when <b>Is Radiology</b> is ticked in Test Master. Its modality is the test&apos;s <b>group</b> (CT, MRI, USG, X-Ray…).
        Token numbers run from 1 each day.
      </div>
      <div className="rad-setup-grid">
        {(rows || []).map((r, i) => (
          <div key={r.name} className="card rad-setup">
            <div className="rad-setup-head">
              <h3>{r.name}</h3>
              {!r.saved && <span className="rad-st st-pending">Not saved - default timings</span>}
              <label className="rad-inline"><input type="checkbox" checked={r.active !== false} onChange={(e) => set(i, 'active', e.target.checked)} /> Active</label>
            </div>
            {r.tests?.length > 0 && <div className="cell-sub" style={{ marginBottom: 8 }}>Tests: {r.tests.join(', ')}</div>}
            <div className="rad-setup-fields">
              <label><span>Room / counter</span><input value={r.room || ''} onChange={(e) => set(i, 'room', e.target.value)} placeholder="e.g. CT Room 1" /></label>
              <label><span>From</span><input type="time" value={r.startTime} onChange={(e) => set(i, 'startTime', e.target.value)} /></label>
              <label><span>To</span><input type="time" value={r.endTime} onChange={(e) => set(i, 'endTime', e.target.value)} /></label>
              <label><span>Slot (minutes)</span><input type="number" min={5} max={240} value={r.slotMinutes} onChange={(e) => set(i, 'slotMinutes', e.target.value)} /></label>
              <label><span>Patients per slot</span><input type="number" min={1} max={50} value={r.perSlot} onChange={(e) => set(i, 'perSlot', e.target.value)} /></label>
            </div>
            <div className="cell-sub" style={{ margin: '2px 0 8px' }}>{slotCount(r)} bookings a day</div>
            <label><span>Preparation checklist (one per line)</span>
              <textarea rows={4} value={r.prepText} onChange={(e) => set(i, 'prepText', e.target.value)} placeholder={'Fasting for 4-6 hours\nSerum Creatinine / eGFR checked\nContrast allergy - No\nIV access'} />
            </label>
            {msg[r.name] && <p className={msg[r.name].ok ? 'rad-ok' : 'error-text'}>{msg[r.name].text}</p>}
            <button type="button" onClick={() => save(i)}>Save {r.name}</button>
          </div>
        ))}
      </div>
      {rows && rows.length === 0 && <div className="card cell-sub">No radiology tests yet - tick <b>Is Radiology</b> on a test in Test Master.</div>}
      <form className="card rad-add" onSubmit={(e) => { e.preventDefault(); const n = newName.trim(); if (!n || (rows || []).some((r) => r.name.toLowerCase() === n.toLowerCase())) return; setRows((p) => [...(p || []), { name: n, startTime: '09:00', endTime: '18:00', slotMinutes: 15, perSlot: 1, prepText: '', active: true, saved: false, tests: [] }]); setNewName(''); }}>
        <input placeholder="Add a modality name (must match the test group, e.g. CT)" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button type="submit" className="secondary">+ Add modality</button>
      </form>
      </>)}
    </div>
  );
}
