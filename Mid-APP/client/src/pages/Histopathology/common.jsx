import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../api/client';
import { code128Svg } from '../../utils/code128';
import { useCan, who, when, shortWhen, ageGender, istToday, localInput, Modal, HistoryTable } from '../Microbiology/common';

export { useCan, who, when, shortWhen, ageGender, istToday, localInput, Modal, HistoryTable };

// The histopathology case life cycle, in order (see server utils/histo.js).
export const STAGES = [
  { key: 'ACCESSION', label: 'Accessioning', icon: '🧾' },
  { key: 'GROSSING', label: 'Grossing', icon: '🔪' },
  { key: 'PROCESSING', label: 'Processing', icon: '⚗️' },
  { key: 'EMBEDDING', label: 'Embedding', icon: '🧊' },
  { key: 'MICROTOMY', label: 'Microtomy', icon: '🔬' },
  { key: 'STAINING', label: 'Staining', icon: '🎨' },
  { key: 'REVIEW', label: 'Slide Review', icon: '🩺' },
  { key: 'VERIFICATION', label: 'Verification', icon: '✅' },
  { key: 'AUTHENTICATION', label: 'Authentication', icon: '🛡️' },
  { key: 'DONE', label: 'Delivery', icon: '📄' },
];
export const STAGE = Object.fromEntries(STAGES.map((s) => [s.key, s]));
export const LABEL = {
  WAITING: 'Awaiting specimen', ACCESSION: 'Accessioning', GROSSING: 'Grossing', PROCESSING: 'Tissue Processing', EMBEDDING: 'Embedding',
  MICROTOMY: 'Microtomy', STAINING: 'Staining', REVIEW: 'Slide Review & Reporting', VERIFICATION: 'Pending Verification',
  AUTHENTICATION: 'Pending Authentication', DONE: 'Report Released',
};
export const BENCH = ['PROCESSING', 'EMBEDDING', 'MICROTOMY', 'STAINING'];
export const SPECIMEN_TYPES = ['Biopsy', 'Core Biopsy', 'Excision Biopsy', 'Incision Biopsy', 'Resection', 'Endoscopic Biopsy', 'FNAC', 'Curettings', 'Cone Biopsy', 'Other'];
export const FIXATIONS = ['10% Neutral Buffered Formalin', '10% Formalin', 'Received fresh', 'Inadequately fixed', 'Other'];
export const STAINS = ['H&E', 'PAS', 'Reticulin', 'Masson Trichrome', 'Ziehl-Neelsen (AFB)', 'GMS', 'Congo Red', 'Giemsa', 'Mucicarmine', 'Perls (Iron)'];

const DAY = 86400000;
/** "Due in 2d" / "Overdue 1d" from the due date. */
export function dueText(iso) {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - Date.now();
  const d = Math.round(Math.abs(ms) / DAY * 10) / 10;
  if (ms < 0) return { text: `Overdue ${d < 1 ? `${Math.ceil(Math.abs(ms) / 3600000)}h` : `${Math.round(d)}d`}`, late: true };
  return { text: d < 1 ? `Due in ${Math.ceil(ms / 3600000)}h` : `Due in ${Math.round(d)}d`, late: false, soon: d < 1 };
}

export function StagePill({ stage, revoked = false }) {
  const label = revoked && stage === 'AUTHENTICATION' ? 'Revoked' : (STAGE[stage]?.label || LABEL[stage] || stage);
  return <span className={`hp-pill hp-st-${String(stage).toLowerCase()}`}>{label}</span>;
}
export function PriorityPill({ p }) {
  return <span className={`mb-prio${p === 'URGENT' ? ' high' : ''}`}>{p === 'URGENT' ? 'Urgent' : 'Routine'}</span>;
}

/** Cases at each step (the top cards). */
export function useSummary() {
  const [counts, setCounts] = useState(null);
  const load = useCallback(() => api.get('/histo/summary').then((r) => setCounts(r.data)).catch(() => setCounts(null)), []);
  useEffect(() => { load(); }, [load]);
  return { counts, load };
}

/** A case list: stage (PENDING / ALL / DONE / BENCH / a step), dates for released ones, search. */
export function useCaseList(initialStage) {
  const [stage, setStage] = useState(initialStage);
  const [from, setFrom] = useState(istToday());
  const [to, setTo] = useState(istToday());
  const [search, setSearch] = useState('');
  const [priority, setPriority] = useState('');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const { data } = await api.get('/histo/cases', { params: { stage, from, to } });
      setRows(data);
    } catch (err) { setRows([]); setError(err.response?.data?.message || 'Could not load the cases'); } finally { setLoading(false); }
  }, [stage, from, to]);
  useEffect(() => { load(); }, [load]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (!priority || r.priority === priority)
      && (!q || `${r.sid} ${r.accessionNo || ''} ${r.patient} ${r.umr} ${r.billNo} ${r.testName} ${r.specimen || ''}`.toLowerCase().includes(q)));
  }, [rows, search, priority]);
  return { stage, setStage, from, setFrom, to, setTo, search, setSearch, priority, setPriority, rows, shown, loading, error, load };
}

export function ListFilters({ list, showDates }) {
  return (
    <div className="mb-filters">
      {showDates && (
        <>
          <label><span>From</span><input type="date" value={list.from} onChange={(e) => list.setFrom(e.target.value)} /></label>
          <label><span>To</span><input type="date" value={list.to} onChange={(e) => list.setTo(e.target.value)} /></label>
        </>
      )}
      <label><span>Priority</span>
        <select value={list.priority} onChange={(e) => list.setPriority(e.target.value)}>
          <option value="">All</option>
          <option value="URGENT">Urgent</option>
          <option value="ROUTINE">Routine</option>
        </select>
      </label>
      <label className="mb-grow"><span>Search</span>
        <input placeholder="Case / SID / UMR / patient / order no…" value={list.search} onChange={(e) => list.setSearch(e.target.value)} />
      </label>
      <button type="button" className="secondary mb-refresh" title="Refresh" onClick={list.load}>⟳</button>
    </div>
  );
}

/** The case list (left side). check: { ids:Set, toggle(id), all(bool) } adds tick boxes (batch actions). */
export function CaseTable({ list, rows = list.shown, selectedId, onSelect, columns = 'full', empty = 'No cases here.', check = null }) {
  const full = columns === 'full';
  return (
    <div className="mb-table-wrap">
      <table className="mb-table">
        <thead>
          <tr>
            {check && <th><input type="checkbox" aria-label="Tick all" checked={rows.length > 0 && rows.every((r) => check.ids.has(r.id))} onChange={(e) => check.all(e.target.checked)} /></th>}
            <th>Case No.</th><th>Patient</th><th>Specimen</th>{full && <th>Received</th>}{full && <th>Priority</th>}<th>Status</th>{full && <th>TAT</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const due = dueText(r.dueAt);
            return (
              <tr key={r.id} className={r.id === selectedId ? 'sel' : undefined} onClick={() => onSelect(r)}>
                {check && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Tick ${r.accessionNo || r.sid}`} checked={check.ids.has(r.id)} onChange={() => check.toggle(r.id)} /></td>}
                <td className="hp-nowrap"><strong>{r.accessionNo || '—'}</strong><div className="cell-sub">SID {r.sid}</div>{!full && <PriorityPill p={r.priority} />}</td>
                <td><strong>{r.patient}</strong><div className="cell-sub">{r.umr} · {ageGender(r)}</div></td>
                <td>{r.specimen || '—'}{full && <div className="cell-sub">{r.testName}</div>}</td>
                {full && <td className="cell-sub">{shortWhen(r.receivedAt || r.collectedAt)}</td>}
                {full && <td><PriorityPill p={r.priority} /></td>}
                <td>
                  <StagePill stage={r.stage} revoked={!!r.revoked} />
                  {r.waiting && <div className="cell-sub">{r.waiting}</div>}
                  {r.assignedTo && <div className="cell-sub">👤 {r.assignedTo}</div>}
                </td>
                {full && <td>{due ? <span className={`hp-due${due.late ? ' late' : due.soon ? ' soon' : ''}`}>{due.text}</span> : <span className="cell-sub">—</span>}</td>}
              </tr>
            );
          })}
          {rows.length === 0 && <tr><td colSpan={9} className="cell-sub">{list.loading ? 'Loading…' : (list.error || empty)}</td></tr>}
        </tbody>
      </table>
      <div className="mb-count">Showing {rows.length}{rows.length !== list.rows.length ? ` of ${list.rows.length}` : ''}</div>
    </div>
  );
}

/** Patient + case box at the top of a selected case. */
// collapsible: an arrow on the card's bottom edge folds it to one line (remembered).
export function CaseHead({ d, right = null, collapsible = false }) {
  const a = d.histo?.accession || {};
  const [folded, setFolded] = useState(() => collapsible && localStorage.getItem('vl_hp_head_folded') === '1');
  const toggle = () => setFolded((v) => { localStorage.setItem('vl_hp_head_folded', v ? '0' : '1'); return !v; });
  const arrow = collapsible && (
    <button type="button" className="lab-edge-toggle hp-head-toggle" onClick={toggle}
      aria-label={folded ? 'Show patient details' : 'Hide patient details'} title={folded ? 'Show patient details' : 'Hide patient details'}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        {folded ? <path d="M6 6l6 6 6-6M6 12l6 6 6-6" /> : <path d="M6 18l6-6 6 6M6 12l6-6 6 6" />}
      </svg>
    </button>
  );
  if (folded) {
    return (
      <div className="mb-head hp-head-folded">
        <div className="mb-head-main">
          <strong>{d.patient}</strong>
          <span className="cell-sub"> · {ageGender(d)} · Case No. <b>{d.accessionNo || 'Not accessioned'}</b> · SID <b>{d.sid}</b>{d.assignedTo ? <> · Pathologist <b>{d.assignedTo}</b></> : null}</span>
        </div>
        {right}
        {arrow}
      </div>
    );
  }
  return (
    <div className={`mb-head${collapsible ? ' hp-head-collapsible' : ''}`}>
      <div className="mb-avatar">👤</div>
      <div className="mb-head-main">
        <strong>{d.patient}</strong>
        <div className="cell-sub">UMR: {d.umr} · {ageGender(d)}{d.refDoctor ? ` · Referred by: ${d.refDoctor}` : ''}</div>
        <div className="mb-head-grid">
          <span>Case No. <b>{d.accessionNo || 'Not accessioned'}</b></span>
          <span>SID <b>{d.sid}</b></span>
          <span>Order <b>{d.billNo}</b></span>
          <span>Test <b>{d.testName}</b></span>
          <span>Specimen <b>{d.specimen || '—'}</b></span>
          <span>Collected <b>{shortWhen(d.collectedAt)}</b></span>
          {d.receivedAt && <span>Received <b>{shortWhen(d.receivedAt)}</b></span>}
          <span>Priority <PriorityPill p={d.priority} /></span>
          {d.assignedTo && <span>Pathologist <b>{d.assignedTo}</b></span>}
          {d.location && <span>Location <b>{d.location}</b></span>}
        </div>
        {(a.clinicalHistory || d.clinicalNotes) && <div className="mb-notes">Clinical history: {a.clinicalHistory || d.clinicalNotes}</div>}
      </div>
      {right}
      {arrow}
    </div>
  );
}

/** The case life cycle stepper. counts: per-step numbers (worklist) - else the case's own progress. */
export function LifeCycle({ stage, counts = null, onPick = null, active = null }) {
  const at = stage === 'WAITING' ? -1 : STAGES.findIndex((s) => s.key === stage);
  return (
    <div className="hp-cycle">
      {STAGES.map((s, i) => {
        const state = counts ? (active === s.key ? 'now' : 'todo') : (i < at || stage === 'DONE' ? 'done' : i === at ? 'now' : 'todo');
        return (
          <button key={s.key} type="button" className={`hp-cyc ${state}`} disabled={!onPick} onClick={() => onPick?.(s.key)}>
            <span className="hp-cyc-dot">{!counts && state === 'done' ? '✓' : s.icon}</span>
            <span className="hp-cyc-label">{s.label}</span>
            {counts && <span className="hp-cyc-n">{counts[s.key] ?? 0}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Gross / slide pictures and documents of a case. */
export function CaseFiles({ d, kind, onChange, editable = true, label = 'Attachments' }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const files = (d.histo?.images || []).filter((f) => !kind || (kind === 'gross' ? f.kind !== 'slide' : f.kind === kind));
  async function add(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true); setErr(null);
    try {
      const fd = new FormData(); fd.append('file', f); fd.append('kind', kind === 'slide' ? 'slide' : (f.type.startsWith('image/') ? 'gross' : 'document'));
      await api.post(`/histo/cases/${d.id}/files`, fd);
      onChange?.();
    } catch (er) { setErr(er.response?.data?.message || 'Could not add the file'); } finally { setBusy(false); }
  }
  async function remove(url) {
    if (!window.confirm('Remove this file?')) return;
    try { await api.delete(`/histo/cases/${d.id}/files`, { data: { url } }); onChange?.(); } catch (er) { setErr(er.response?.data?.message || 'Could not remove it'); }
  }
  return (
    <div className="mb-images">
      {files.map((f) => (
        <div key={f.url} className="mb-img" title={f.name}>
          <a href={f.url} target="_blank" rel="noreferrer">{f.isImage ? <img src={f.url} alt={f.name} /> : <span className="hp-doc">📄<small>{f.name}</small></span>}</a>
          {editable && <button type="button" className="mb-img-x" title="Remove" onClick={() => remove(f.url)}>×</button>}
        </div>
      ))}
      {editable && <label className="mb-img-add">{busy ? 'Uploading…' : `＋ ${label}`}<input type="file" accept={kind === 'slide' ? 'image/*' : 'image/*,application/pdf'} onChange={add} disabled={busy} hidden /></label>}
      {!editable && files.length === 0 && <span className="cell-sub">None.</span>}
      {err && <span className="error-text">{err}</span>}
    </div>
  );
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** Prints a barcode label per block (cassette) - or one for the case when it has no blocks yet. */
export function printLabels(d, blocks) {
  const no = d.accessionNo || d.sid;
  const list = blocks?.length ? blocks.map((b) => ({ code: `${no}-${b.id}`, line: `Block ${b.id}${b.tissue ? ` · ${b.tissue}` : ''}` })) : [{ code: no, line: d.specimen || '' }];
  const w = window.open('', '_blank', 'width=520,height=640');
  if (!w) return;
  w.document.write(`<!DOCTYPE html><html><head><title>Labels ${esc(no)}</title><style>
    body{font-family:Arial,sans-serif;margin:8px} .l{width:60mm;border:1px dashed #999;padding:4px 6px;margin:0 0 6px;page-break-inside:avoid}
    .l b{font-size:12px} .l div{font-size:10px} svg{width:100%;height:34px} @media print{.l{border:none}}
  </style></head><body>${list.map((x) => `<div class="l"><b>${esc(d.patient)}</b> <span style="font-size:10px">${esc(d.umr || '')}</span>${code128Svg(x.code, { height: 40, module: 1.4 })}<div><b>${esc(x.code)}</b></div><div>${esc(x.line)}</div></div>`).join('')}
  <script>window.onload=function(){window.print()}<\/script></body></html>`);
  w.document.close();
}

/**
 * Pick the pathologist: a dropdown of the lab's users whose department is marked
 * Histopathology on the Departments screen. value = the chosen doctor's name;
 * onChange(name, userId).
 */
export function PathologistPicker({ value, pathologistId = null, onChange, disabled = false, required = false }) {
  const [doctors, setDoctors] = useState(null);
  useEffect(() => { api.get('/histo/pathologists').then(({ data }) => setDoctors(data)).catch(() => setDoctors([])); }, []);

  const list = doctors || [];
  const byId = list.find((x) => x.id === pathologistId && (!value || x.name === value));
  const chosen = byId || list.find((x) => x.name === value);
  const sel = chosen ? String(chosen.id) : (value ? '__old' : '');

  function pick(v) {
    if (!v) { onChange('', null); return; }
    const x = list.find((y) => String(y.id) === v);
    if (x) onChange(x.name, x.id);
  }

  return (
    <div className="hp-picker">
      <select disabled={disabled || doctors === null} required={required} value={sel} onChange={(e) => pick(e.target.value)}>
        <option value="">{doctors === null ? 'Loading…' : '— Select pathologist —'}</option>
        {sel === '__old' && <option value="__old" disabled>{value} (not in list)</option>}
        {list.map((x) => <option key={x.id} value={x.id}>{x.name}{x.qualification ? `, ${x.qualification}` : ''}</option>)}
      </select>
      {doctors !== null && !list.length && (
        <small className="cell-sub">No pathologists yet. Mark a department as Histopathology on the Departments screen and set it as the doctor's department on Users.</small>
      )}
    </div>
  );
}
