import { useCallback, useEffect, useState } from 'react';
import api from '../../api/client';

const KINDS = [
  { key: 'ORGANISM', list: 'organisms', label: 'Organisms', one: 'organism' },
  { key: 'ANTIBIOTIC', list: 'antibiotics', label: 'Antibiotics', one: 'antibiotic' },
  { key: 'PANEL', list: 'panels', label: 'AST Panels', one: 'panel' },
  { key: 'MEDIA', list: 'media', label: 'Culture Media', one: 'medium' },
];
const blank = (kind) => ({
  ORGANISM: { name: '', gram: 'Gram Negative' },
  ANTIBIOTIC: { name: '', code: '', disc: '', zoneS: '', zoneR: '', micS: '', micR: '' },
  PANEL: { name: '', antibiotics: [] },
  MEDIA: { name: '' },
})[kind];

/**
 * Culture Setup: the lab's organisms, antibiotics (disc content and optional
 * breakpoints, which fill in S / I / R at result entry), AST panels and media.
 * "Load standard list" adds a common starting list.
 */
export default function CultureSetup() {
  const [kind, setKind] = useState('ORGANISM');
  const [data, setData] = useState({ organisms: [], antibiotics: [], panels: [], media: [] });
  const [edit, setEdit] = useState(null); // the row being added / changed
  const [msg, setMsg] = useState(null);
  const [q, setQ] = useState('');
  const load = useCallback(() => api.get('/culture/masters', { params: { all: 1 } }).then((r) => setData(r.data)).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);
  const k = KINDS.find((x) => x.key === kind);
  const rows = data[k.list].filter((r) => !q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase()));

  async function save() {
    setMsg(null);
    try {
      const { data: r } = edit.id ? await api.put(`/culture/masters/${edit.id}`, edit) : await api.post('/culture/masters', { ...edit, kind });
      setMsg({ ok: true, text: `${r.message}: ${r.item.name}` }); setEdit(null); load();
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); }
  }
  async function toggle(r) {
    try { await api.put(`/culture/masters/${r.id}`, { ...r, active: !r.active }); load(); } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not change it' }); }
  }
  async function remove(r) {
    if (!window.confirm(`Delete "${r.name}"? Results already entered keep their text.`)) return;
    try { await api.delete(`/culture/masters/${r.id}`); load(); } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not delete' }); }
  }
  async function loadDefaults() {
    if (!window.confirm(`Add the standard ${k.label.toLowerCase()} that are not in your list yet? Nothing you already have changes.`)) return;
    try { const { data: r } = await api.post('/culture/masters/defaults', { kind }); setMsg({ ok: true, text: r.message }); load(); } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not load the list' }); }
  }
  const togglePanelAb = (name) => setEdit((e) => ({ ...e, antibiotics: e.antibiotics.includes(name) ? e.antibiotics.filter((x) => x !== name) : [...e.antibiotics, name] }));

  return (
    <div className="mb-page">
      <div className="mb-title"><h2>⚙ Culture Setup</h2><span className="cell-sub">Organisms, antibiotics with breakpoints, AST panels and media used in Microbiology</span></div>
      <div className="mb-chips">
        {KINDS.map((x) => <button key={x.key} type="button" className={kind === x.key ? 'on' : ''} onClick={() => { setKind(x.key); setEdit(null); setMsg(null); setQ(''); }}>{x.label} ({data[x.list].length})</button>)}
      </div>
      <div className="card">
        <div className="mb-setup-bar">
          <input placeholder={`Search ${k.label.toLowerCase()}…`} value={q} onChange={(e) => setQ(e.target.value)} />
          <button type="button" className="secondary" onClick={loadDefaults}>⬇ Load standard list</button>
          <button type="button" onClick={() => setEdit(blank(kind))}>＋ Add {k.one}</button>
        </div>
        {msg && <p className={msg.ok ? 'mb-ok' : 'error-text'}>{msg.text}</p>}
        {kind === 'ANTIBIOTIC' && <p className="cell-sub">Breakpoints are optional. With them, S / I / R fills in by itself at result entry: zone ≥ S is Susceptible, zone ≤ R is Resistant, in between Intermediate (MIC: ≤ S Susceptible, ≥ R Resistant). Enter them as per the CLSI / EUCAST table your lab follows.</p>}

        {edit && (
          <div className="mb-form">
            <h4>{edit.id ? `Change ${k.one}` : `New ${k.one}`}</h4>
            <div className="mb-fields">
              <label className="mb-span2"><span>Name *</span><input autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
              {kind === 'ORGANISM' && (
                <label><span>Type</span><select value={edit.gram || ''} onChange={(e) => setEdit({ ...edit, gram: e.target.value })}>{['Gram Negative', 'Gram Positive', 'Fungus', 'Other'].map((x) => <option key={x}>{x}</option>)}</select></label>
              )}
              {kind === 'ANTIBIOTIC' && (
                <>
                  <label><span>Code</span><input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} placeholder="AK" /></label>
                  <label><span>Disc (µg)</span><input value={edit.disc} onChange={(e) => setEdit({ ...edit, disc: e.target.value })} placeholder="30" /></label>
                  <label><span>Zone S ≥ (mm)</span><input inputMode="decimal" value={edit.zoneS} onChange={(e) => setEdit({ ...edit, zoneS: e.target.value })} /></label>
                  <label><span>Zone R ≤ (mm)</span><input inputMode="decimal" value={edit.zoneR} onChange={(e) => setEdit({ ...edit, zoneR: e.target.value })} /></label>
                  <label><span>MIC S ≤</span><input inputMode="decimal" value={edit.micS} onChange={(e) => setEdit({ ...edit, micS: e.target.value })} /></label>
                  <label><span>MIC R ≥</span><input inputMode="decimal" value={edit.micR} onChange={(e) => setEdit({ ...edit, micR: e.target.value })} /></label>
                </>
              )}
            </div>
            {kind === 'PANEL' && (
              <>
                <div className="cell-sub">Tick the antibiotics of this panel ({edit.antibiotics.length} chosen). They load in this order at result entry.</div>
                <div className="mb-media mb-panel-pick">
                  {[...new Set([...data.antibiotics.map((a) => a.name), ...edit.antibiotics])].map((n) => (
                    <label key={n} className={edit.antibiotics.includes(n) ? 'on' : ''}><input type="checkbox" checked={edit.antibiotics.includes(n)} onChange={() => togglePanelAb(n)} />{n}</label>
                  ))}
                  {data.antibiotics.length === 0 && <span className="cell-sub">Add antibiotics first (Antibiotics tab).</span>}
                </div>
              </>
            )}
            <div className="mb-actions">
              <button type="button" className="secondary" onClick={() => setEdit(null)}>Cancel</button>
              <button type="button" disabled={!edit.name.trim()} onClick={save}>Save</button>
            </div>
          </div>
        )}

        <div className="mb-table-wrap">
          <table className="mb-table mb-setup-table">
            <thead>
              <tr>
                <th>Name</th>
                {kind === 'ORGANISM' && <th>Type</th>}
                {kind === 'ANTIBIOTIC' && <><th>Code</th><th>Disc</th><th>Zone S ≥ / R ≤</th><th>MIC S ≤ / R ≥</th></>}
                {kind === 'PANEL' && <th>Antibiotics</th>}
                <th>Status</th><th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.active ? undefined : 'off'}>
                  <td><strong>{kind === 'ORGANISM' ? <i>{r.name}</i> : r.name}</strong></td>
                  {kind === 'ORGANISM' && <td>{r.gram || '—'}</td>}
                  {kind === 'ANTIBIOTIC' && <><td>{r.code || '—'}</td><td>{r.disc || '—'}</td><td>{r.zoneS !== '' && r.zoneS != null ? `${r.zoneS} / ${r.zoneR}` : '—'}</td><td>{r.micS !== '' && r.micS != null ? `${r.micS} / ${r.micR}` : '—'}</td></>}
                  {kind === 'PANEL' && <td className="cell-sub">{(r.antibiotics || []).length} – {(r.antibiotics || []).slice(0, 6).join(', ')}{(r.antibiotics || []).length > 6 ? '…' : ''}</td>}
                  <td><button type="button" className={`mb-toggle${r.active ? ' on' : ''}`} onClick={() => toggle(r)}>{r.active ? 'Active' : 'Inactive'}</button></td>
                  <td className="mb-row-btns">
                    <button type="button" className="secondary" onClick={() => setEdit({ ...blank(kind), ...r, antibiotics: r.antibiotics || [] })}>Edit</button>
                    <button type="button" className="secondary" onClick={() => remove(r)}>Delete</button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={7} className="cell-sub">Nothing yet – add one, or Load standard list.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
