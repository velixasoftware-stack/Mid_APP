import { useEffect, useMemo, useState } from 'react';
import api from '../../api/client';
import ReviewResults from './ReviewResults';

/**
 * Result Entry / Quality Review / Doctor Approval in three panels:
 *   1. pending patients (orders), with department, date and search filters
 *   2. the selected patient and their tests at this step
 *   3. one test's results (Prev / Next), remarks and the step's actions.
 * Result Entry edits and submits results; the review steps approve or send back.
 */
const MODE = {
  RESULT_ENTRY: { title: 'Result Entry', listTitle: 'Pending Patients', pill: 'Pending', allLabel: 'Submit All' },
  QUALITY_REVIEW: { title: 'Quality Review', listTitle: 'Awaiting Review', pill: 'To review', allLabel: 'Approve All' },
  DOCTOR_APPROVAL: { title: 'Doctor Approval', listTitle: 'Awaiting Approval', pill: 'To approve', allLabel: 'Approve & Release All' },
};
const PAGE = 8;

const istDay = (iso) => (iso ? new Date(new Date(iso).getTime() + 330 * 60000).toISOString().slice(0, 10) : '');
const fmtDT = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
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

export default function ResultDesk({ stage }) {
  const mode = MODE[stage];
  const editing = stage === 'RESULT_ENTRY';
  const [samples, setSamples] = useState(null);
  const [filters, setFilters] = useState({ dept: '', from: '', to: '', q: '' });
  const [page, setPage] = useState(0);
  const [billId, setBillId] = useState(null);
  const [testIdx, setTestIdx] = useState(0);
  const [checked, setChecked] = useState(() => new Set());
  const [values, setValues] = useState({}); // sampleId -> { parameterId: value }
  const [remarks, setRemarks] = useState({}); // sampleId -> text
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [fullEditor, setFullEditor] = useState(null);

  async function load(keepBill = true) {
    const { data } = await api.get('/lab/samples', { params: { stage } });
    setSamples(data);
    const v = {};
    const r = {};
    for (const s of data) {
      v[s.id] = Object.fromEntries((s.Results || []).map((x) => [x.parameterId, x.value ?? '']));
      r[s.id] = s.remarks || '';
    }
    setValues(v);
    setRemarks(r);
    if (!keepBill) setBillId(null);
  }
  useEffect(() => { load(false).catch((e) => setError(e.response?.data?.message || 'Could not load')); }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps

  const departments = useMemo(() => [...new Set((samples || []).map((s) => testOf(s).category?.trim() || 'Other'))].sort(), [samples]);

  // Orders (one per patient visit) after the filters.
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
  const test = order ? order.samples[Math.min(testIdx, order.samples.length - 1)] : null;

  useEffect(() => { if (page >= pages) setPage(pages - 1); }, [pages, page]);
  function pick(o) { setBillId(o.billId); setTestIdx(0); setChecked(new Set(o.samples.map((s) => s.id))); setError(''); setMessage(''); }

  const missing = (s) => paramsOf(s).filter((p) => !p.isInterpretation && !hasValue(values[s.id]?.[p.id]));
  const enteredPill = (s) => (missing(s).length === 0 && paramsOf(s).length ? 'Entered' : mode.pill);

  async function run(fn) {
    setBusy(true); setError(''); setMessage('');
    try { const msg = await fn(); setMessage(msg || 'Done'); await load(); } catch (e) { setError(e.response?.data?.message || 'Could not save'); } finally { setBusy(false); }
  }
  const saveOne = (s) => api.post(`/lab/samples/${s.id}/results`, {
    results: paramsOf(s).map((p) => ({ parameterId: p.id, value: String(values[s.id]?.[p.id] ?? '') })),
    ...(s.remarksBig ? {} : { remarks: remarks[s.id] || '' }),
  });
  async function submit(list) {
    const incomplete = list.filter((s) => missing(s).length);
    if (incomplete.length) throw { response: { data: { message: `Enter every result first: ${incomplete.map((s) => testOf(s).testName).join(', ')}` } } };
    for (const s of list) { await saveOne(s); } // eslint-disable-line no-await-in-loop
    const res = await Promise.all(list.map((s) => api.post(`/lab/samples/${s.id}/verify`)));
    return res.length === 1 ? res[0].data.message : `${res.length} tests submitted`;
  }
  async function approve(list) {
    const res = await Promise.all(list.map((s) => api.post(`/lab/samples/${s.id}/${stage === 'DOCTOR_APPROVAL' ? 'release' : 'verify'}`)));
    return res.length === 1 ? res[0].data.message : `${res.length} tests approved`;
  }
  function reject(s) {
    const reason = window.prompt(`Reject "${testOf(s).testName}" and send it back to Result Entry - reason?`);
    if (!reason?.trim()) return;
    run(async () => (await api.post(`/lab/samples/${s.id}/send-back`, { reason })).data.message);
  }
  const checkedList = order ? order.samples.filter((s) => checked.has(s.id)) : [];

  return (
    <div className="rd">
      <div className="rd-filters card">
        <label><span>Department</span>
          <select value={filters.dept} onChange={(e) => { setFilters((f) => ({ ...f, dept: e.target.value })); setPage(0); }}>
            <option value="">All departments</option>
            {departments.map((d) => <option key={d}>{d}</option>)}
          </select>
        </label>
        <label><span>From Date</span><input type="date" value={filters.from} onChange={(e) => { setFilters((f) => ({ ...f, from: e.target.value })); setPage(0); }} /></label>
        <label><span>To Date</span><input type="date" value={filters.to} onChange={(e) => { setFilters((f) => ({ ...f, to: e.target.value })); setPage(0); }} /></label>
        <label><span>Status</span><select value="pending" disabled><option value="pending">{mode.pill}</option></select></label>
        <div className="rd-filter-actions">
          <button type="button" className="secondary" onClick={() => { setFilters({ dept: '', from: '', to: '', q: '' }); setPage(0); }}>Clear</button>
          <button type="button" onClick={() => load()} disabled={busy}>⟳ Refresh</button>
        </div>
      </div>
      {error && <p className="error-text">{error}</p>}
      {message && <p className="rd-msg">{message}</p>}

      <div className="rd-grid">
        {/* 1. Pending patients */}
        <section className="card rd-col">
          <div className="rd-head"><h3>{mode.listTitle}</h3><span className="rd-count">{orders.length}</span></div>
          <input className="rd-search" placeholder="Search by name / UMR / order / barcode" value={filters.q}
            onChange={(e) => { setFilters((f) => ({ ...f, q: e.target.value })); setPage(0); }} />
          <div className="rd-list">
            {samples === null && <p className="cell-sub">Loading…</p>}
            {samples && orders.length === 0 && <p className="cell-sub">Nothing waiting at {mode.title}.</p>}
            {shown.map((o) => (
              <button key={o.billId} type="button" className={`rd-patient${o.billId === billId ? ' active' : ''}`} onClick={() => pick(o)}>
                <span className="rd-avatar">{(o.patient?.name || '?').charAt(0).toUpperCase()}</span>
                <span className="rd-patient-text">
                  <strong>{nameOf(o.patient)}</strong>
                  <small>UMR: {o.patient?.umr} | Order: {o.billNo}</small>
                  <small>Age / Gender: {ageGender(o.patient)}</small>
                </span>
                <span className="rd-tests-chip">{o.samples.length} Test{o.samples.length === 1 ? '' : 's'}</span>
              </button>
            ))}
          </div>
          {orders.length > PAGE && (
            <div className="rd-pager">
              <button type="button" className="secondary" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>‹</button>
              <span>Page {page + 1} of {pages}</span>
              <button type="button" className="secondary" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>›</button>
            </div>
          )}
        </section>

        {/* 2. Selected patient + tests */}
        <section className="rd-col rd-mid">
          <div className="card">
            <div className="rd-head"><h3>Selected Patient</h3></div>
            {!order ? <p className="cell-sub">Choose a patient on the left.</p> : (
              <div className="rd-selected">
                <div className="rd-sel-top">
                  <span className="rd-avatar lg">{(order.patient?.name || '?').charAt(0).toUpperCase()}</span>
                  <strong>{nameOf(order.patient)}</strong>
                  <span className="rd-pill pending">{mode.pill}</span>
                </div>
                <dl>
                  <dt>UMR</dt><dd>{order.patient?.umr}</dd>
                  <dt>Age / Gender</dt><dd>{ageGender(order.patient)}</dd>
                  <dt>Order No</dt><dd>{order.billNo}</dd>
                  <dt>Mobile</dt><dd>{order.patient?.mobile || '—'}</dd>
                  <dt>Reg. Date</dt><dd>{fmtDT(order.bill.createdAt)}</dd>
                </dl>
              </div>
            )}
          </div>
          <div className="card rd-tests">
            <div className="rd-head"><h3>Tests – {mode.pill} ({order ? order.samples.length : 0})</h3></div>
            {order?.samples.map((s, i) => (
              <div key={s.id} className={`rd-test${test?.id === s.id ? ' active' : ''}`}>
                <input type="checkbox" checked={checked.has(s.id)} aria-label={`Select ${testOf(s).testName}`}
                  onChange={() => setChecked((c) => { const n = new Set(c); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n; })} />
                <button type="button" onClick={() => setTestIdx(i)}>{testOf(s).testName}</button>
                <span className={`rd-pill ${editing && enteredPill(s) === 'Entered' ? 'done' : 'pending'}`}>{editing ? enteredPill(s) : mode.pill}</span>
              </div>
            ))}
            {order && (
              <button type="button" className="rd-all" disabled={busy || checkedList.length === 0}
                onClick={() => run(() => (editing ? submit(checkedList) : approve(checkedList)))}>
                ✓ {mode.allLabel} ({checkedList.length} Test{checkedList.length === 1 ? '' : 's'})
              </button>
            )}
          </div>
        </section>

        {/* 3. Test details & results */}
        <section className="card rd-col rd-detail">
          <div className="rd-head">
            <h3>Test Details &amp; Results</h3>
            {order && (
              <div className="rd-nav">
                <button type="button" className="secondary" disabled={testIdx === 0} onClick={() => setTestIdx((i) => i - 1)} aria-label="Previous test">‹</button>
                <span>{Math.min(testIdx, order.samples.length - 1) + 1} of {order.samples.length}</span>
                <button type="button" className="secondary" disabled={testIdx >= order.samples.length - 1} onClick={() => setTestIdx((i) => i + 1)} aria-label="Next test">›</button>
              </div>
            )}
          </div>
          {!test ? <p className="cell-sub">Select a patient to see their test results.</p> : (
            <>
              <div className="rd-test-title">
                <strong>{testOf(test).testName}</strong>
                <span>Department: <b>{testOf(test).category || '—'}</b></span>
                <span>Specimen: <b>{testOf(test).sampleType || '—'}</b></span>
                <span>Barcode: <b>{test.barcode}</b>{test.accessionNo ? <> · Accession <b>{test.accessionNo}</b></> : null}</span>
              </div>
              {test.grossing?.description && <p className="rd-gross"><b>Gross:</b> {test.grossing.description}</p>}
              <div className="rd-table-wrap">
                <table className="rd-table">
                  <thead><tr><th>S.No.</th><th>Parameter</th><th>Result</th><th>Unit</th><th>Biological Reference Range</th><th>Flag</th></tr></thead>
                  <tbody>
                    {paramsOf(test).map((p, i) => {
                      const v = values[test.id]?.[p.id] ?? '';
                      const flag = flagOf(v, p);
                      return (
                        <tr key={p.id} className={flag ? 'abn' : ''}>
                          <td>{i + 1}.</td>
                          <td><b>{p.parameterName}</b>{p.method ? <small className="cell-sub"> · {p.method}</small> : null}</td>
                          <td>
                            {editing ? (
                              p.isInterpretation
                                ? <textarea rows={2} value={v} onChange={(e) => setValues((x) => ({ ...x, [test.id]: { ...x[test.id], [p.id]: e.target.value } }))} />
                                : <input value={v} inputMode="decimal" onChange={(e) => setValues((x) => ({ ...x, [test.id]: { ...x[test.id], [p.id]: e.target.value } }))} />
                            ) : <b className={flag ? 'rd-abn' : ''}>{hasValue(v) ? v : '—'}</b>}
                          </td>
                          <td>{p.unit || ''}</td>
                          <td>{rangeText(p)}</td>
                          <td>{flag && <span className={`rd-flag ${flag}`}>{flag}</span>}</td>
                        </tr>
                      );
                    })}
                    {paramsOf(test).length === 0 && <tr><td colSpan={6} className="cell-sub">This test has no parameters.</td></tr>}
                  </tbody>
                </table>
              </div>
              <label className="rd-remarks"><span>Remarks</span>
                {test.remarksBig
                  ? <p className="cell-sub">This test has table-style remarks - open the Full editor to change them.</p>
                  : <textarea rows={3} placeholder="Enter remarks (if any)…" value={remarks[test.id] || ''} readOnly={!editing}
                      onChange={(e) => setRemarks((r) => ({ ...r, [test.id]: e.target.value }))} />}
              </label>
              <div className="rd-actions">
                <button type="button" className="secondary" disabled={testIdx === 0} onClick={() => setTestIdx((i) => i - 1)}>‹ Previous Test</button>
                <button type="button" className="secondary" disabled={testIdx >= order.samples.length - 1} onClick={() => setTestIdx((i) => i + 1)}>Next Test ›</button>
                <span style={{ flex: 1 }} />
                {editing ? (
                  <>
                    <button type="button" className="secondary" onClick={() => setFullEditor(order)}>Full editor</button>
                    <button type="button" className="rd-save" disabled={busy} onClick={() => run(async () => { await saveOne(test); return 'Results saved'; })}>💾 Save</button>
                    <button type="button" className="rd-verify" disabled={busy} onClick={() => run(() => submit([test]))}>✓ Submit</button>
                  </>
                ) : (
                  <>
                    {test.workflowSteps?.length > 0 && <button type="button" className="rd-reject" disabled={busy} onClick={() => reject(test)}>✕ Reject</button>}
                    <button type="button" className="rd-verify" disabled={busy} onClick={() => run(() => approve([test]))}>
                      ✓ {stage === 'DOCTOR_APPROVAL' ? 'Approve & Release' : 'Verify'}
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </section>
      </div>
      {fullEditor && (
        <ReviewResults group={fullEditor} onClose={() => setFullEditor(null)}
          onSaved={(info) => { setFullEditor(null); setMessage(info?.notice || 'Results saved'); load(); }} />
      )}
    </div>
  );
}
