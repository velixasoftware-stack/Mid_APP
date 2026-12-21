import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../api/client';
import { useAuth } from '../../context/AuthContext';

// The culture workflow's steps, in order (see server utils/culture.js).
export const STAGES = [
  { key: 'RECEIVING', label: 'Sample Receiving', short: 'Receiving', icon: '🧪', sub: 'Awaiting receipt' },
  { key: 'PROCESSING', label: 'Culture Processing', short: 'Processing', icon: '🧫', sub: 'To inoculate' },
  { key: 'INCUBATION', label: 'Incubation', short: 'Incubation', icon: '🌡️', sub: 'Incubating' },
  { key: 'IDENTIFICATION', label: 'Organism Identification', short: 'Identification', icon: '🔬', sub: 'Pending' },
  { key: 'AST', label: 'AST (Antibiotic Sensitivity)', short: 'AST', icon: '💊', sub: 'Pending' },
  { key: 'VERIFICATION', label: 'Verification', short: 'Verification', icon: '✅', sub: 'To verify' },
  { key: 'AUTHENTICATION', label: 'Authentication', short: 'Authentication', icon: '🛡️', sub: 'To authenticate' },
  { key: 'DONE', label: 'Report Released', short: 'Released', icon: '📄', sub: 'Released (today)' },
];
export const STAGE = Object.fromEntries(STAGES.map((s) => [s.key, s]));
export const GROWTH = { NO_GROWTH: 'No Growth', SIGNIFICANT: 'Significant Growth', MIXED: 'Mixed Growth' };
export const SIR = { S: 'S - Susceptible', I: 'I - Intermediate', R: 'R - Resistant' };

export const who = (by) => String(by || '').replace(/\s*\([^)]*\)\s*$/, '') || '—';
export const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
export const shortWhen = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');
export const ageGender = (r) => [r.age != null ? `${r.age} ${String(r.ageUnit || 'Years').charAt(0)}` : null, r.gender ? r.gender.charAt(0) : null].filter(Boolean).join(' / ');
export const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
/** Hours since a time, e.g. "18:24 Hrs". */
export function elapsed(iso) {
  if (!iso) return '';
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} Hrs`;
}
/** A Date as the value of a datetime-local input (this computer's time). */
export function localInput(d = new Date()) {
  const x = new Date(d);
  return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

/** Does this user have the screen (Admin has all)? */
export function useCan() {
  const { auth } = useAuth();
  const isAdmin = !!auth?.user?.isAdmin;
  const mine = useMemo(() => new Set(auth?.user?.screens || []), [auth]);
  return useCallback((key) => isAdmin || mine.has(key), [isAdmin, mine]);
}

export function StagePill({ stage, revoked = false }) {
  const s = STAGE[stage] || { short: stage };
  return <span className={`mb-pill mb-st-${String(stage).toLowerCase()}`}>{revoked && stage === 'AUTHENTICATION' ? 'Revoked' : s.short}</span>;
}
export function PriorityPill({ p }) {
  return <span className={`mb-prio${p === 'URGENT' ? ' high' : ''}`}>{p === 'URGENT' ? 'Urgent' : 'Routine'}</span>;
}
export function SirPill({ v }) {
  if (!v) return <span className="cell-sub">—</span>;
  return <span className={`mb-sir mb-sir-${v}`}>{SIR[v]}</span>;
}

/** Counts per step (the top cards). */
export function useSummary() {
  const [counts, setCounts] = useState(null);
  const load = useCallback(() => api.get('/culture/summary').then((r) => setCounts(r.data)).catch(() => setCounts(null)), []);
  useEffect(() => { load(); }, [load]);
  return { counts, load };
}

/** A culture worklist: stage (or PENDING / ALL / DONE), dates for released ones, search. */
export function useCultureList(initialStage) {
  const [stage, setStage] = useState(initialStage);
  const [from, setFrom] = useState(istToday());
  const [to, setTo] = useState(istToday());
  const [search, setSearch] = useState('');
  const [specimen, setSpecimen] = useState('');
  const [priority, setPriority] = useState('');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const { data } = await api.get('/culture/samples', { params: { stage, from, to } });
      setRows(data);
    } catch (err) { setRows([]); setError(err.response?.data?.message || 'Could not load the worklist'); } finally { setLoading(false); }
  }, [stage, from, to]);
  useEffect(() => { load(); }, [load]);
  const specimens = useMemo(() => [...new Set(rows.map((r) => r.specimen).filter(Boolean))].sort(), [rows]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (!specimen || r.specimen === specimen) && (!priority || r.priority === priority)
      && (!q || `${r.sid} ${r.patient} ${r.umr} ${r.billNo} ${r.testName}`.toLowerCase().includes(q)));
  }, [rows, search, specimen, priority]);
  return { stage, setStage, from, setFrom, to, setTo, search, setSearch, specimen, setSpecimen, priority, setPriority, specimens, rows, shown, loading, error, load };
}

/** Filters above a culture list. Dates only matter for released reports. */
export function ListFilters({ list, showDates }) {
  return (
    <div className="mb-filters">
      {showDates && (
        <>
          <label><span>From</span><input type="date" value={list.from} onChange={(e) => list.setFrom(e.target.value)} /></label>
          <label><span>To</span><input type="date" value={list.to} onChange={(e) => list.setTo(e.target.value)} /></label>
        </>
      )}
      <label><span>Specimen Type</span>
        <select value={list.specimen} onChange={(e) => list.setSpecimen(e.target.value)}>
          <option value="">All</option>
          {list.specimens.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>
      <label><span>Priority</span>
        <select value={list.priority} onChange={(e) => list.setPriority(e.target.value)}>
          <option value="">All</option>
          <option value="URGENT">Urgent</option>
          <option value="ROUTINE">Routine</option>
        </select>
      </label>
      <label className="mb-grow"><span>Search</span>
        <input placeholder="SID / UMR / patient / order no…" value={list.search} onChange={(e) => list.setSearch(e.target.value)} />
      </label>
      <button type="button" className="secondary mb-refresh" title="Refresh" onClick={list.load}>⟳</button>
    </div>
  );
}

/** The worklist table (left side). */
export function CultureTable({ list, selectedId, onSelect, columns = 'full', empty = 'Nothing here.' }) {
  const full = columns === 'full';
  return (
    <div className="mb-table-wrap">
      <table className="mb-table">
        <thead>
          <tr>
            <th>SID</th><th>Patient Name</th>{full && <th>Age / Gender</th>}<th>Specimen</th>{full && <th>Collection Time</th>}<th>Priority</th><th>Status</th>
          </tr>
        </thead>
        <tbody>
          {list.shown.map((r) => (
            <tr key={r.id} className={r.id === selectedId ? 'sel' : undefined} onClick={() => onSelect(r)}>
              <td><strong>{r.sid}</strong><div className="cell-sub">{r.billNo}</div></td>
              <td><strong>{r.patient}</strong><div className="cell-sub">{r.umr}</div></td>
              {full && <td>{ageGender(r)}</td>}
              <td>{r.specimen || '—'}<div className="cell-sub">{r.testName}</div></td>
              {full && <td className="cell-sub">{shortWhen(r.collectedAt)}</td>}
              <td><PriorityPill p={r.priority} /></td>
              <td>
                <StagePill stage={r.stage} revoked={!!r.revoked} />
                {r.critical && <div className="mb-crit-mini" title={r.critical}>⚠ Critical</div>}
                {r.waiting && <div className="cell-sub">{r.waiting}</div>}
              </td>
            </tr>
          ))}
          {list.shown.length === 0 && <tr><td colSpan={7} className="cell-sub">{list.loading ? 'Loading…' : (list.error || empty)}</td></tr>}
        </tbody>
      </table>
      <div className="mb-count">Showing {list.shown.length}{list.shown.length !== list.rows.length ? ` of ${list.rows.length}` : ''}</div>
    </div>
  );
}

/** Patient + specimen box at the top of a selected culture. */
export function SpecimenHead({ d, right = null }) {
  return (
    <div className="mb-head">
      <div className="mb-avatar">👤</div>
      <div className="mb-head-main">
        <strong>{d.patient}</strong>
        <div className="cell-sub">UMR: {d.umr} · {ageGender(d)}{d.refDoctor ? ` · Referred by: ${d.refDoctor}` : ''}</div>
        <div className="mb-head-grid">
          <span>SID <b>{d.sid}</b></span>
          <span>Order <b>{d.billNo}</b></span>
          <span>Specimen <b>{d.specimen || '—'}</b></span>
          <span>Test <b>{d.testName}</b></span>
          <span>Collected <b>{shortWhen(d.collectedAt)}</b></span>
          {d.receivedAt && <span>Received <b>{shortWhen(d.receivedAt)}</b></span>}
          <span>Priority <PriorityPill p={d.priority} /></span>
          {d.location && <span>Location <b>{d.location}</b></span>}
        </div>
        {d.clinicalNotes && <div className="mb-notes">Clinical details: {d.clinicalNotes}</div>}
      </div>
      {right}
    </div>
  );
}

/** Culture Workflow Progress: the steps with when each was done. */
export function Progress({ d }) {
  const c = d.culture || {};
  const hist = c.history || [];
  const lastAt = (re) => [...hist].reverse().find((h) => re.test(h.action))?.at;
  const done = {
    RECEIVING: d.receivedAt || d.collectedAt,
    PROCESSING: c.processing?.at,
    INCUBATION: c.incubation?.completedAt || (['IDENTIFICATION', 'AST', 'VERIFICATION', 'AUTHENTICATION', 'DONE'].includes(d.stage) ? lastAt(/Incubation completed|draft|Result entered/) : null),
    IDENTIFICATION: ['AST', 'VERIFICATION', 'AUTHENTICATION', 'DONE'].includes(d.stage) && c.growth !== 'NO_GROWTH' ? lastAt(/draft|Result entered/) : null,
    AST: ['VERIFICATION', 'AUTHENTICATION', 'DONE'].includes(d.stage) ? c.enteredAt : null,
    VERIFICATION: ['AUTHENTICATION', 'DONE'].includes(d.stage) ? c.verifiedAt : null,
    DONE: d.stage === 'DONE' ? (c.authenticatedAt || d.releasedAt) : null,
  };
  const steps = [
    ['RECEIVING', 'Receiving'], ['PROCESSING', 'Processing'], ['INCUBATION', 'Incubation'], ['IDENTIFICATION', 'Identification'],
    ['AST', 'AST'], ['VERIFICATION', 'Verification'], ['DONE', 'Release'],
  ];
  const at = d.stage === 'AUTHENTICATION' ? 'DONE' : d.stage;
  const idx = steps.findIndex(([k]) => k === at);
  const skipped = (k) => c.growth === 'NO_GROWTH' && (k === 'IDENTIFICATION' || k === 'AST') && idx > steps.findIndex(([x]) => x === k);
  return (
    <div className="mb-progress">
      {steps.map(([k, label], i) => {
        const state = i < idx || (d.stage === 'DONE' && k === 'DONE') ? 'done' : i === idx ? 'now' : 'todo';
        return (
          <div key={k} className={`mb-step ${state}${skipped(k) ? ' skip' : ''}`}>
            <div className="mb-dot">{state === 'done' ? (skipped(k) ? '–' : '✓') : STAGE[k].icon}</div>
            <div className="mb-step-label">{k === 'DONE' && d.stage === 'AUTHENTICATION' ? 'Authentication' : label}</div>
            <div className="mb-step-sub">
              {skipped(k) ? 'Not needed' : state === 'done' && done[k] ? shortWhen(done[k]) : state === 'now' ? (k === 'INCUBATION' && c.incubation?.startedAt ? `In progress · ${elapsed(c.incubation.startedAt)}` : 'In progress') : ''}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The step history (View History / audit trail). */
export function HistoryTable({ history }) {
  if (!history?.length) return <p className="cell-sub">No history yet.</p>;
  return (
    <table className="mb-mini-table">
      <thead><tr><th>Date &amp; Time</th><th>Action</th><th>User</th><th>Remarks</th></tr></thead>
      <tbody>
        {[...history].reverse().map((h, i) => (
          <tr key={i}><td>{when(h.at)}</td><td>{h.action}</td><td>{who(h.by)}</td><td>{h.remarks || '—'}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

export function Modal({ title, onClose, children, wide = false }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className={`modal-card mb-modal${wide ? ' wide' : ''}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">×</button>
        <h3 className="mb-modal-title">{title}</h3>
        {children}
      </div>
    </div>
  );
}

/** Culture plate pictures: shown, added, removed. */
export function CultureImages({ d, onChange, editable = true }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const images = d.culture?.images || [];
  async function add(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true); setErr(null);
    try {
      const fd = new FormData(); fd.append('image', f);
      await api.post(`/culture/samples/${d.id}/images`, fd);
      onChange?.();
    } catch (er) { setErr(er.response?.data?.message || 'Could not add the picture'); } finally { setBusy(false); }
  }
  async function remove(url) {
    if (!window.confirm('Remove this picture?')) return;
    try { await api.delete(`/culture/samples/${d.id}/images`, { data: { url } }); onChange?.(); } catch (er) { setErr(er.response?.data?.message || 'Could not remove it'); }
  }
  return (
    <div className="mb-images">
      {images.map((u) => (
        <div key={u} className="mb-img">
          <a href={u} target="_blank" rel="noreferrer"><img src={u} alt="Culture plate" /></a>
          {editable && <button type="button" className="mb-img-x" title="Remove" onClick={() => remove(u)}>×</button>}
        </div>
      ))}
      {editable && images.length < 6 && (
        <label className="mb-img-add">{busy ? 'Uploading…' : '＋ Plate photo'}<input type="file" accept="image/*" onChange={add} disabled={busy} hidden /></label>
      )}
      {!editable && images.length === 0 && <span className="cell-sub">No pictures.</span>}
      {err && <span className="error-text">{err}</span>}
    </div>
  );
}

/** Organisms, antibiotics, panels and media of the lab (Culture Setup). */
export function useMasters() {
  const [m, setM] = useState({ organisms: [], antibiotics: [], panels: [], media: [] });
  useEffect(() => { api.get('/culture/masters').then((r) => setM(r.data)).catch(() => {}); }, []);
  return m;
}

const num = (v) => { const x = /-?\d+(\.\d+)?/.exec(String(v ?? '').replace(',', '.')); return x ? Number(x[0]) : null; };
const has = (v) => v !== '' && v != null;
/** S / I / R from the zone or MIC and the antibiotic's breakpoints ('' when it has none). */
export function interpret(ab, zone, mic) {
  const z = num(zone);
  if (z != null && ab && has(ab.zoneS) && has(ab.zoneR)) return z >= Number(ab.zoneS) ? 'S' : z <= Number(ab.zoneR) ? 'R' : 'I';
  const m = num(mic);
  if (m != null && ab && has(ab.micS) && has(ab.micR)) return m <= Number(ab.micS) ? 'S' : m >= Number(ab.micR) ? 'R' : 'I';
  return '';
}

/** Opens the culture in the lab's report format, as it will print (not released yet: provisional). */
export function ReportPreviewButton({ d, onOpen }) {
  return <button type="button" className="secondary" onClick={() => onOpen({ billId: d.billId, ids: String(d.id) })}>👁 Report Preview</button>;
}
