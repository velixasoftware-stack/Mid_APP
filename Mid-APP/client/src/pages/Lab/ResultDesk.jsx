import { useEffect, useMemo, useState } from 'react';
import api from '../../api/client';
import ReviewResults from './ReviewResults';
import LabReport from './LabReport';

/**
 * Result Entry / Quality Review / Doctor Approval in three columns:
 *   1. pending patients (orders), with department, date and search filters
 *   2. the selected patient's tests at this step (tick the ones to work on)
 *   3. the ticked tests' parameters: result, unit, normal range, method, flag,
 *      the patient's previous result and the change (delta) - plus Previous
 *      Results (date-wise history) and Preview (report-style) windows.
 * Result Entry edits and submits results; the review steps approve or send back.
 */
const MODE = {
  RESULT_ENTRY: { title: 'Result Entry', listTitle: 'Pending Patients', pill: 'Pending', allLabel: 'Save' },
  QUALITY_REVIEW: { title: 'Quality Review', listTitle: 'Awaiting Review', pill: 'To review', allLabel: 'Approve' },
  DOCTOR_APPROVAL: { title: 'Doctor Approval', listTitle: 'Awaiting Approval', pill: 'To approve', allLabel: 'Approve & Release' },
};
const PAGE = 10;

const istDay = (iso) => (iso ? new Date(new Date(iso).getTime() + 330 * 60000).toISOString().slice(0, 10) : '');
const fmtDT = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
const fmtD = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' }) : '—');
const testOf = (s) => s.BillItem?.TestMaster || {};
const paramsOf = (s) => testOf(s).ParameterMasters || [];
const hasValue = (v) => v != null && String(v).trim() !== '';
const nameOf = (p) => `${p?.title ? `${p.title} ` : ''}${p?.name || ''}`;
const ageGender = (p) => `${p?.age ?? '—'}${p?.age != null ? ` ${p?.ageUnit === 'Months' ? 'M' : p?.ageUnit === 'Days' ? 'D' : 'Y'}` : ''} / ${(p?.gender || '—').charAt(0)}`;

function rangeText(p) {
  if (p.normalRangeText) return p.normalRangeText;
  const lo = p.normalRangeLow;
  const hi = p.normalRangeHigh;
  if (hasValue(lo) && hasValue(hi)) return `${lo} – ${hi}`;
  if (hasValue(hi)) return `< ${hi}`;
  if (hasValue(lo)) return `> ${lo}`;
  return '—';
}
function flagOf(value, p) {
  const v = Number(value);
  if (!hasValue(value) || Number.isNaN(v)) return null;
  const lo = Number(p.normalRangeLow);
  const hi = Number(p.normalRangeHigh);
  if (hasValue(p.normalRangeHigh) && !Number.isNaN(hi) && v > hi) return 'H';
  if (hasValue(p.normalRangeLow) && !Number.isNaN(lo) && v < lo) return 'L';
  return null;
}
/** Change from the previous result: "+1.2 (+8%)". */
function deltaOf(current, previous) {
  const c = Number(current);
  const p = Number(previous);
  if (!hasValue(current) || !hasValue(previous) || Number.isNaN(c) || Number.isNaN(p)) return null;
  const diff = c - p;
  const pct = p !== 0 ? Math.round((diff / Math.abs(p)) * 100) : null;
  const n = Number.isInteger(diff) ? String(diff) : diff.toFixed(2).replace(/\.?0+$/, '');
  return { up: diff > 0, down: diff < 0, text: `${diff > 0 ? '+' : ''}${n}`, pct: pct !== null ? `${pct > 0 ? '+' : ''}${pct}%` : '' };
}

/** Previous Results window: every parameter of the ticked tests, date-wise (newest first). */
function HistoryWindow({ order, tests, previous, values, onClose }) {
  const params = tests.flatMap((s) => paramsOf(s).filter((p) => !p.isInterpretation).map((p) => ({ s, p })));
  const visits = new Map();
  for (const { p } of params) {
    for (const h of previous[p.id]?.history || []) visits.set(h.billNo, { billNo: h.billNo, date: h.visitedAt || h.date });
  }
  const cols = [...visits.values()].sort((a, b) => new Date(b.date) - new Date(a.date));
  const valueAt = (p, billNo) => (previous[p.id]?.history || []).find((h) => h.billNo === billNo);
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card rd-modal" onClick={(e) => e.stopPropagation()}>
        <div className="rd-modal-head">
          <h3>Previous Results – {nameOf(order.patient)} <span className="cell-sub">UMR {order.patient?.umr}</span></h3>
          <button type="button" className="secondary" onClick={onClose}>Close</button>
        </div>
        {cols.length === 0 ? <p className="cell-sub">No earlier released results for these tests.</p> : (
          <div className="rd-table-wrap">
            <table className="rd-table rd-history">
              <thead>
                <tr>
                  <th>Parameter</th><th>Unit</th><th className="rd-now">Current</th>
                  {cols.map((c) => <th key={c.billNo}>{fmtD(c.date)}<small>Order {c.billNo}</small></th>)}
                </tr>
              </thead>
              <tbody>
                {params.map(({ s, p }) => (
                  <tr key={`${s.id}-${p.id}`}>
                    <td><b>{p.parameterName}</b><small className="cell-sub"> · {testOf(s).testName}</small></td>
                    <td>{p.unit || ''}</td>
                    <td className="rd-now"><b className={flagOf(values[s.id]?.[p.id], p) ? 'rd-abn' : ''}>{hasValue(values[s.id]?.[p.id]) ? values[s.id][p.id] : '—'}</b></td>
                    {cols.map((c) => {
                      const h = valueAt(p, c.billNo);
                      return <td key={c.billNo} className={h?.isAbnormal ? 'rd-abn' : ''}>{h ? h.value : '—'}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ResultDesk({ stage }) {
  const mode = MODE[stage];
  const editing = stage === 'RESULT_ENTRY';
  const [samples, setSamples] = useState(null);
  const [filters, setFilters] = useState({ dept: '', from: '', to: '', q: '' });
  const [page, setPage] = useState(0);
  const [billId, setBillId] = useState(null);
  const [checked, setChecked] = useState(() => new Set());
  const [values, setValues] = useState({}); // sampleId -> { parameterId: value }
  const [saved, setSaved] = useState({}); // what the server has, to spot corrections
  const [remarks, setRemarks] = useState({}); // sampleId -> text
  const [previous, setPrevious] = useState({}); // parameterId -> { value, date, history }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [win, setWin] = useState(null); // 'history' | 'editor' | { preview: { billId, ids } }
  // After a save / approval the next patient in the list opens by itself.
  const [goTo, setGoTo] = useState(null);

  async function load() {
    const { data } = await api.get('/lab/samples', { params: { stage } });
    setSamples(data);
    const v = {};
    const r = {};
    for (const s of data) {
      v[s.id] = Object.fromEntries((s.Results || []).map((x) => [x.parameterId, x.value ?? '']));
      r[s.id] = s.remarks || '';
    }
    setValues(v);
    setSaved({ v: JSON.parse(JSON.stringify(v)), r: { ...r } });
    setRemarks(r);
  }
  useEffect(() => { setBillId(null); load().catch((e) => setError(e.response?.data?.message || 'Could not load')); }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps

  const departments = useMemo(() => [...new Set((samples || []).map((s) => testOf(s).category?.trim() || 'Other'))].sort(), [samples]);
  const orders = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    const map = new Map();
    for (const s of samples || []) {
      const bill = s.BillItem?.Bill;
      if (!bill) continue;
      if (filters.dept && (testOf(s).category?.trim() || 'Other') !== filters.dept) continue;
      const day = bill.walkInDate || istDay(bill.createdAt);
      if (filters.from && day < filters.from) continue;
      if (filters.to && day > filters.to) continue;
      if (q && ![bill.Patient?.name, bill.Patient?.umr, bill.Patient?.mobile, bill.billNo, s.barcode, s.accessionNo].filter(Boolean).join(' ').toLowerCase().includes(q)) continue;
      if (!map.has(bill.id)) map.set(bill.id, { billId: bill.id, billNo: bill.billNo, bill, patient: bill.Patient, samples: [] });
      map.get(bill.id).samples.push(s);
    }
    return [...map.values()].sort((a, b) => b.billId - a.billId);
  }, [samples, filters]);

  const pages = Math.max(1, Math.ceil(orders.length / PAGE));
  const shown = orders.slice(page * PAGE, page * PAGE + PAGE);
  const order = orders.find((o) => o.billId === billId) || null;
  const picked = order ? order.samples.filter((s) => checked.has(s.id)) : [];
  useEffect(() => { if (page >= pages) setPage(pages - 1); }, [pages, page]);
  useEffect(() => {
    if (goTo === null) return;
    const next = orders.find((o) => o.billId === goTo) || (orders.some((o) => o.billId === billId) ? null : orders[0]);
    setGoTo(null);
    if (next) pick(next, { keepMessage: true }); else if (!orders.some((o) => o.billId === billId)) setBillId(null);
  }, [orders, goTo]); // eslint-disable-line react-hooks/exhaustive-deps

  function pick(o, { keepMessage = false } = {}) {
    setBillId(o.billId);
    setChecked(new Set(o.samples.length ? [o.samples[0].id] : []));
    setPrevious({});
    if (!keepMessage) { setError(''); setMessage(''); }
    api.get(`/lab/bills/${o.billId}/previous-results`).then((r) => setPrevious(r.data || {})).catch(() => {});
  }
  // Changed here since loading (a reviewer's correction, or new entries).
  const isDirty = (s) => (remarks[s.id] || '') !== (saved.r?.[s.id] || '')
    || paramsOf(s).some((p) => String(values[s.id]?.[p.id] ?? '') !== String(saved.v?.[s.id]?.[p.id] ?? ''));
  const isWf = (s) => s.workflowSteps?.length > 0;
  const toggle = (id) => setChecked((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const missing = (s) => paramsOf(s).filter((p) => !p.isInterpretation && !hasValue(values[s.id]?.[p.id]));
  const entered = (s) => missing(s).length === 0 && paramsOf(s).length > 0;

  // advance: on success, open the next patient (when the step's work for this one is done).
  async function run(fn, { advance = false } = {}) {
    setBusy(true); setError(''); setMessage('');
    const at = orders.findIndex((o) => o.billId === billId);
    const nextId = at >= 0 ? (orders[at + 1] || orders[at - 1] || null)?.billId ?? null : null;
    try {
      const out = await fn();
      const msg = typeof out === 'object' && out ? out.message : out;
      setMessage(msg || 'Done');
      await load();
      if (advance && (typeof out !== 'object' || out?.done !== false)) setGoTo(nextId ?? 'none');
    } catch (e) { setError(e.response?.data?.message || 'Could not save'); } finally { setBusy(false); }
  }
  const saveOne = (s) => api.post(`/lab/samples/${s.id}/results`, {
    results: paramsOf(s).map((p) => ({ parameterId: p.id, value: String(values[s.id]?.[p.id] ?? '') })),
    ...(s.remarksBig ? {} : { remarks: remarks[s.id] || '' }),
  });
  // Save: every ticked test's results are saved; the complete ones move on to
  // their next step. A test with a result still missing just stays saved here.
  async function saveTests(list) {
    for (const s of list) { await saveOne(s); } // eslint-disable-line no-await-in-loop
    const complete = list.filter((s) => !missing(s).length);
    const res = await Promise.all(complete.map((s) => api.post(`/lab/samples/${s.id}/verify`)));
    const waiting = list.length - complete.length;
    const where = res[0]?.data?.message ? ` (${res[0].data.message.replace(/^Sample verified$/, 'verified')})` : '';
    const message = `${list.length} test${list.length === 1 ? '' : 's'} saved${complete.length ? ` · ${complete.length} sent on${where}` : ''}${waiting ? ` · ${waiting} still need results` : ''}`;
    return { message, done: waiting === 0 };
  }
  // Preview: save what is typed, then open the provisional report (as it will print).
  async function preview() {
    setError('');
    try {
      for (const s of picked) {
        if (isDirty(s) && (editing || isWf(s))) await saveOne(s); // eslint-disable-line no-await-in-loop
      }
      // Same tab: the report opens in a window over Result Entry.
      setWin({ preview: { billId: order.billId, ids: picked.map((s) => s.id).join(',') } });
    } catch (e) { setError(e.response?.data?.message || 'Could not save before preview'); }
  }
  // Review steps: a corrected value is saved first, then the test is approved.
  async function approve(list) {
    const incomplete = list.filter((s) => missing(s).length);
    if (incomplete.length) throw { response: { data: { message: `A result is empty: ${incomplete.map((s) => testOf(s).testName).join(', ')}` } } };
    let corrected = 0;
    for (const s of list) {
      if (!isDirty(s)) continue;
      await saveOne(s); // eslint-disable-line no-await-in-loop
      corrected += 1;
      // A standard-flow test goes back to "entered" when corrected - verify it again before release.
      if (!isWf(s) && stage === 'DOCTOR_APPROVAL') await api.post(`/lab/samples/${s.id}/verify`); // eslint-disable-line no-await-in-loop
    }
    const res = await Promise.all(list.map((s) => api.post(`/lab/samples/${s.id}/${stage === 'DOCTOR_APPROVAL' ? 'release' : 'verify'}`)));
    const done = res.length === 1 ? res[0].data.message : `${res.length} tests approved`;
    return corrected ? `${corrected} corrected · ${done}` : done;
  }
  function reject(s) {
    const reason = window.prompt(`Reject "${testOf(s).testName}" and send it back to Result Entry - reason?`);
    if (!reason?.trim()) return;
    run(async () => (await api.post(`/lab/samples/${s.id}/send-back`, { reason })).data.message);
  }
  const setValue = (sid, pid, v) => setValues((x) => ({ ...x, [sid]: { ...x[sid], [pid]: v } }));

  return (
    <div className="rd">
      <div className="rd-filters">
        <select value={filters.dept} onChange={(e) => { setFilters((f) => ({ ...f, dept: e.target.value })); setPage(0); }} aria-label="Department">
          <option value="">All departments</option>
          {departments.map((d) => <option key={d}>{d}</option>)}
        </select>
        <label><span>From</span><input type="date" value={filters.from} onChange={(e) => { setFilters((f) => ({ ...f, from: e.target.value })); setPage(0); }} /></label>
        <label><span>To</span><input type="date" value={filters.to} onChange={(e) => { setFilters((f) => ({ ...f, to: e.target.value })); setPage(0); }} /></label>
        <span className="rd-status">{mode.pill}</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="secondary" onClick={() => { setFilters({ dept: '', from: '', to: '', q: '' }); setPage(0); }}>Clear</button>
        <button type="button" onClick={() => load()} disabled={busy}>⟳ Refresh</button>
      </div>
      {error && <p className="error-text">{error}</p>}
      {message && <p className="rd-msg">{message}</p>}

      <div className="rd-grid">
        {/* 1. Pending patients */}
        <section className="card rd-col">
          <div className="rd-head"><h3>{mode.listTitle}</h3><span className="rd-count">{orders.length}</span></div>
          <input className="rd-search" placeholder="Search name / UMR / order / barcode" value={filters.q}
            onChange={(e) => { setFilters((f) => ({ ...f, q: e.target.value })); setPage(0); }} />
          <div className="rd-list">
            {samples === null && <p className="cell-sub">Loading…</p>}
            {samples && orders.length === 0 && <p className="cell-sub">Nothing waiting at {mode.title}.</p>}
            {shown.map((o) => (
              <button key={o.billId} type="button" className={`rd-patient${o.billId === billId ? ' active' : ''}`} onClick={() => pick(o)}>
                <span className="rd-avatar">{(o.patient?.name || '?').charAt(0).toUpperCase()}</span>
                <span className="rd-patient-text">
                  <strong>{nameOf(o.patient)}</strong>
                  <small>{o.patient?.umr} · {ageGender(o.patient)}</small>
                  <small>Order {o.billNo}</small>
                </span>
                <span className="rd-tests-chip">{o.samples.length}</span>
              </button>
            ))}
          </div>
          {orders.length > PAGE && (
            <div className="rd-pager">
              <button type="button" className="secondary" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>‹</button>
              <span>{page + 1} / {pages}</span>
              <button type="button" className="secondary" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>›</button>
            </div>
          )}
        </section>

        {/* 2. The selected patient's tests */}
        <section className="card rd-col">
          <div className="rd-head"><h3>Pending Tests</h3><span className="rd-count">{order ? order.samples.length : 0}</span></div>
          {!order ? <p className="cell-sub">Select a patient.</p> : (
            <>
              <p className="rd-test-for">{nameOf(order.patient)}</p>
              <label className="rd-test-all">
                <input type="checkbox" checked={picked.length === order.samples.length}
                  onChange={() => setChecked(picked.length === order.samples.length ? new Set() : new Set(order.samples.map((s) => s.id)))} />
                Select all
              </label>
              <div className="rd-tests">
                {order.samples.map((s) => (
                  <label key={s.id} className={`rd-test${checked.has(s.id) ? ' active' : ''}`}>
                    <input type="checkbox" checked={checked.has(s.id)} onChange={() => toggle(s.id)} />
                    <span>{testOf(s).testName}<small>{testOf(s).category || 'No group'}</small></span>
                    <span className={`rd-pill ${editing && entered(s) ? 'done' : 'pending'}`}>{editing ? (entered(s) ? 'Entered' : 'Pending') : mode.pill}</span>
                  </label>
                ))}
              </div>
            </>
          )}
        </section>

        {/* 3. The ticked tests' parameters and results */}
        <section className="card rd-col rd-detail">
          <div className="rd-head">
            <h3>Results</h3>
            {order && picked.length > 0 && (
              <span className="rd-head-tools">
                <button type="button" className="rd-main-btn" disabled={busy}
                  title={editing ? 'Save the ticked tests\' results; complete tests go to their next step' : 'Approve the ticked tests'}
                  onClick={() => run(() => (editing ? saveTests(picked) : approve(picked)), { advance: true })}>
                  {editing ? '💾 Result Save' : stage === 'QUALITY_REVIEW' ? '✓ Quality Review' : '✓ Approve'}{picked.length > 1 ? ` (${picked.length})` : ''}
                </button>
                <button type="button" className="secondary" onClick={() => setWin('history')}>🕘 Previous Results</button>
                <button type="button" className="secondary" onClick={preview} title="Shows the report as it will print (provisional)">👁 Preview</button>
                {editing && <button type="button" className="secondary" onClick={() => setWin('editor')}>Full editor</button>}
              </span>
            )}
          </div>
          {!order ? <p className="cell-sub">Select a patient, then tick their tests.</p> : picked.length === 0 ? <p className="cell-sub">Tick a test to see its parameters.</p> : (
            <>
              <div className="rd-patient-line">
                <strong>{nameOf(order.patient)}</strong>
                <span>UMR <b>{order.patient?.umr}</b></span>
                <span><b>{ageGender(order.patient)}</b></span>
                <span>Order <b>{order.billNo}</b></span>
                <span>Reg. <b>{fmtDT(order.bill.createdAt)}</b></span>
              </div>
              {/* The column header stays put; only the tests below it scroll. */}
              <div className="rd-head-wrap">
              <table className="rd-table rd-fixed rd-head-table">
                <colgroup>
                        <col style={{ width: '5%' }} /><col style={{ width: '19%' }} /><col style={{ width: '13%' }} /><col style={{ width: '8%' }} />
                        <col style={{ width: '14%' }} /><col style={{ width: '11%' }} /><col style={{ width: '7%' }} /><col style={{ width: '12%' }} /><col style={{ width: '11%' }} />
                      </colgroup>
                <thead>
                  <tr><th>#</th><th>Parameter</th><th>Result</th><th>Unit</th><th>Normal Range</th><th>Method</th><th>Flag</th><th>Previous</th><th>Delta</th></tr>
                </thead>
              </table>
              </div>
              <div className="rd-scroll">
              {picked.map((s) => (
                <div key={s.id} className="rd-test-block">
                  <div className="rd-test-title">
                    <strong>{testOf(s).testName}</strong>
                    <span>{testOf(s).category || '—'}</span>
                    <span>Specimen <b>{testOf(s).sampleType || '—'}</b></span>
                    <span>Barcode <b>{s.barcode}</b>{s.accessionNo ? <> · Accession <b>{s.accessionNo}</b></> : null}</span>
                  </div>
                  {s.grossing?.description && <p className="rd-gross"><b>Gross:</b> {s.grossing.description}</p>}
                  <div className="rd-table-wrap">
                    <table className="rd-table rd-fixed">
                      {/* Same column widths as the header above, so its columns line up. */}
                      <colgroup>
                        <col style={{ width: '5%' }} /><col style={{ width: '19%' }} /><col style={{ width: '13%' }} /><col style={{ width: '8%' }} />
                        <col style={{ width: '14%' }} /><col style={{ width: '11%' }} /><col style={{ width: '7%' }} /><col style={{ width: '12%' }} /><col style={{ width: '11%' }} />
                      </colgroup>
                      <tbody>
                        {paramsOf(s).map((p, i) => {
                          const v = values[s.id]?.[p.id] ?? '';
                          const flag = flagOf(v, p);
                          const prev = previous[p.id];
                          const d = p.isInterpretation ? null : deltaOf(v, prev?.value);
                          return (
                            <tr key={p.id} className={flag ? 'abn' : ''}>
                              <td>{i + 1}</td>
                              <td><b>{p.parameterName}</b></td>
                              <td>
                                {/* Editable at every step until the final approval. */}
                                {p.isInterpretation
                                  ? <textarea rows={2} value={v} onChange={(e) => setValue(s.id, p.id, e.target.value)} />
                                  : <input value={v} inputMode="decimal" className={flag ? 'rd-abn' : ''} onChange={(e) => setValue(s.id, p.id, e.target.value)} />}
                              </td>
                              <td>{p.unit || ''}</td>
                              <td>{p.isInterpretation ? '' : rangeText(p)}</td>
                              <td className="cell-sub">{p.method || '—'}</td>
                              <td>{flag && <span className={`rd-flag ${flag}`}>{flag}</span>}</td>
                              <td>{prev && !p.isInterpretation ? <span className={prev.isAbnormal ? 'rd-abn' : ''}>{prev.value}<small className="cell-sub"> {fmtD(prev.visitedAt || prev.date)}</small></span> : <span className="cell-sub">—</span>}</td>
                              <td>{d ? <span className={`rd-delta${d.up ? ' up' : ''}${d.down ? ' down' : ''}`} title={d.pct ? `${d.pct} from the previous result` : undefined}>{d.up ? '▲' : d.down ? '▼' : '='} {d.text}</span> : <span className="cell-sub">—</span>}</td>
                            </tr>
                          );
                        })}
                        {paramsOf(s).length === 0 && <tr><td colSpan={9} className="cell-sub">This test has no parameters.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <div className="rd-test-foot">
                    {s.remarksBig
                      ? <p className="cell-sub">Table-style remarks - use the Full editor to change them.</p>
                      : <textarea rows={1} placeholder="Remarks (if any)…" value={remarks[s.id] || ''} 
                          onChange={(e) => setRemarks((r) => ({ ...r, [s.id]: e.target.value }))} />}
                    {!editing && s.workflowSteps?.length > 0 && <button type="button" className="rd-reject" disabled={busy} onClick={() => reject(s)}>✕ Reject</button>}
                  </div>
                </div>
              ))}
              </div>
            </>
          )}
        </section>
      </div>
      {win?.preview && (
        <div className="rd-report-window" role="dialog" aria-label="Report preview">
          <button type="button" className="rd-report-window-x no-print" onClick={() => setWin(null)} aria-label="Close preview">×</button>
          <div className="rd-report-window-inner">
            <LabReport embedded={{ ...win.preview, onClose: () => setWin(null) }} />
          </div>
        </div>
      )}
      {win === 'history' && order && <HistoryWindow order={order} tests={picked} previous={previous} values={values} onClose={() => setWin(null)} />}
      {win === 'editor' && order && (
        <ReviewResults group={order} onClose={() => setWin(null)}
          onSaved={(info) => { setWin(null); setMessage(info?.notice || 'Results saved'); load(); }} />
      )}
    </div>
  );
}
