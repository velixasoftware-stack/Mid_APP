import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';
import ReviewResults from './ReviewResults';

/**
 * One workflow step's own screen (Workflow menu): the tests waiting at that
 * step, grouped by order, with the step's action. Sample Collection,
 * Accession, Grossing, Result Entry, Quality Review and Doctor Approval use
 * this screen; Barcode Receive has its own scanner screen.
 */
export const STAGES = {
  COLLECTION: { title: 'Sample Collection', hint: 'Collect the samples of each order. Collected tests move to their next step.' },
  ACCESSION: { title: 'Accession', hint: 'Receive the specimen and give it an accession number. Containers, condition and notes are kept with it.' },
  GROSSING: { title: 'Grossing', hint: 'Record the gross (macroscopic) description, pieces, cassettes and size/weight. It prints on the report.' },
  RESULT_ENTRY: { title: 'Result Entry', hint: 'Enter results. Submitted results go to Quality Review or Doctor Approval, as the test group\'s workflow says.' },
  QUALITY_REVIEW: { title: 'Quality Review', hint: 'Check the entered results. Approve to send them to Doctor Approval, or send back to Result Entry with a reason.' },
  DOCTOR_APPROVAL: { title: 'Doctor Approval', hint: 'Approve to release the report, or send back to Result Entry with a reason.' },
};

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');
const testOf = (s) => s.BillItem?.TestMaster;

function groupByBill(samples) {
  const map = new Map();
  for (const s of samples) {
    const bill = s.BillItem?.Bill;
    if (!bill) continue;
    if (!map.has(bill.id)) map.set(bill.id, { billId: bill.id, billNo: bill.billNo, bill, patient: bill.Patient, samples: [] });
    map.get(bill.id).samples.push(s);
  }
  return [...map.values()].sort((a, b) => b.billId - a.billId);
}

/** The test's entered results, read-only (Quality Review / Doctor Approval). */
function ResultsView({ sample }) {
  const params = new Map((testOf(sample)?.ParameterMasters || []).map((p) => [p.id, p]));
  const rows = (sample.Results || []).filter((r) => r.value != null && String(r.value).trim() !== '');
  if (!rows.length) return <p className="cell-sub" style={{ margin: '4px 0' }}>No results entered.</p>;
  return (
    <table className="wf-results">
      <thead><tr><th>Parameter</th><th>Result</th><th>Unit</th><th>Normal range</th></tr></thead>
      <tbody>
        {rows.map((r) => {
          const p = params.get(r.parameterId) || r.ParameterMaster || {};
          const range = p.normalRangeText || [p.normalRangeLow, p.normalRangeHigh].filter((v) => v != null && v !== '').join(' - ');
          return (
            <tr key={r.id}>
              <td>{p.parameterName || r.ParameterMaster?.parameterName}</td>
              <td className={r.isAbnormal ? 'wf-abnormal' : ''}>{r.value}</td>
              <td>{p.unit || ''}</td>
              <td className="cell-sub">{range || '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function AccessionForm({ sample, onDone, onCancel }) {
  const [form, setForm] = useState({ containers: '1', condition: 'Adequate', notes: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try { const { data } = await api.post(`/lab/samples/${sample.id}/accession`, form); onDone(data.message); } catch (err) { setError(err.response?.data?.message || 'Could not save'); } finally { setBusy(false); }
  }
  return (
    <form className="wf-form" onSubmit={submit}>
      <label><span>Containers</span><input type="number" min={0} max={99} value={form.containers} onChange={(e) => setForm((f) => ({ ...f, containers: e.target.value }))} /></label>
      <label><span>Specimen condition</span>
        <select value={form.condition} onChange={(e) => setForm((f) => ({ ...f, condition: e.target.value }))}>
          {['Adequate', 'Inadequate', 'Leaking', 'Unlabelled / mislabelled', 'Insufficient fixative', 'Other'].map((c) => <option key={c}>{c}</option>)}
        </select>
      </label>
      <label className="wf-wide"><span>Notes</span><input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Site, clinical details, anything to note…" /></label>
      {error && <p className="error-text wf-wide">{error}</p>}
      <div className="wf-form-actions">
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Accession & give number'}</button>
      </div>
    </form>
  );
}

function GrossingForm({ sample, onDone, onCancel }) {
  const [form, setForm] = useState({ description: '', pieces: '', cassettes: '', sizeWeight: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try { const { data } = await api.post(`/lab/samples/${sample.id}/grossing`, form); onDone(data.message); } catch (err) { setError(err.response?.data?.message || 'Could not save'); } finally { setBusy(false); }
  }
  return (
    <form className="wf-form" onSubmit={submit}>
      <label className="wf-wide"><span>Gross description *</span>
        <textarea rows={4} value={form.description} required onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          placeholder="Received in formalin, a single grey-white tissue bit measuring…" />
      </label>
      <label><span>Pieces</span><input type="number" min={0} value={form.pieces} onChange={(e) => setForm((f) => ({ ...f, pieces: e.target.value }))} /></label>
      <label><span>Cassettes</span><input type="number" min={0} value={form.cassettes} onChange={(e) => setForm((f) => ({ ...f, cassettes: e.target.value }))} /></label>
      <label><span>Size / weight</span><input value={form.sizeWeight} onChange={(e) => setForm((f) => ({ ...f, sizeWeight: e.target.value }))} placeholder="2 x 1 x 0.5 cm / 3 g" /></label>
      {error && <p className="error-text wf-wide">{error}</p>}
      <div className="wf-form-actions">
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save grossing'}</button>
      </div>
    </form>
  );
}

export default function StageWorklist({ stage }) {
  const meta = STAGES[stage];
  const [samples, setSamples] = useState(null);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(null); // sample id with its Accession / Grossing form open
  const [review, setReview] = useState(null); // order open in Result Entry
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function load() {
    const { data } = await api.get('/lab/samples', { params: { stage } });
    setSamples(data);
  }
  useEffect(() => { setSamples(null); setOpen(null); load().catch((e) => setError(e.response?.data?.message || 'Could not load')); }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps

  const orders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groupByBill((samples || []).filter((s) => {
      if (!q) return true;
      const bill = s.BillItem?.Bill;
      return [bill?.billNo, bill?.Patient?.name, bill?.Patient?.umr, s.barcode, s.accessionNo, testOf(s)?.testName]
        .filter(Boolean).join(' ').toLowerCase().includes(q);
    }));
  }, [samples, search]);

  async function act(fn, done) {
    setBusy(true); setError(''); setMessage('');
    try { const msg = await fn(); setMessage(msg || done); await load(); } catch (e) { setError(e.response?.data?.message || 'Could not save'); } finally { setBusy(false); }
  }
  const collect = (o) => act(async () => { await api.post(`/lab/bills/${o.billId}/collect`, { sampleIds: o.samples.map((s) => s.id) }); }, `Collected - order ${o.billNo}`);
  const approve = (list) => act(async () => {
    const results = await Promise.all(list.map((s) => api.post(`/lab/samples/${s.id}/${stage === 'DOCTOR_APPROVAL' ? 'release' : 'verify'}`)));
    return results[results.length - 1]?.data?.message;
  }, 'Done');
  function sendBack(s) {
    const reason = window.prompt(`Send "${testOf(s)?.testName}" back to Result Entry - reason?`);
    if (!reason?.trim()) return;
    act(async () => (await api.post(`/lab/samples/${s.id}/send-back`, { reason })).data.message);
  }

  const reviewing = stage === 'QUALITY_REVIEW' || stage === 'DOCTOR_APPROVAL';

  return (
    <div>
      <div className="card">
        <h3 style={{ margin: 0 }}>{meta.title}</h3>
        <p className="cell-sub" style={{ margin: '4px 0 0' }}>{meta.hint}</p>
      </div>
      <div className="card">
        <div className="masters-row" style={{ marginBottom: 8 }}>
          <strong style={{ alignSelf: 'center' }}>Waiting ({samples ? samples.length : '…'} test{samples?.length === 1 ? '' : 's'})</strong>
          <input className="masters-search" placeholder="Search patient, order, barcode, accession no, test…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button type="button" className="secondary" onClick={() => load()} disabled={busy}>Refresh</button>
        </div>
        {error && <p className="error-text">{error}</p>}
        {message && <p style={{ color: '#115e59', margin: '4px 0 8px' }}>{message}</p>}
        {samples === null && <p className="cell-sub">Loading…</p>}
        {samples && orders.length === 0 && (
          <p className="cell-sub">Nothing waiting at {meta.title}. Test groups use this step when it is in their <Link to="/app/workflow-config">workflow</Link>.</p>
        )}
        <div className="wf-orders">
          {orders.map((o) => (
            <div key={o.billId} className="wf-order">
              <div className="wf-order-head">
                <div>
                  <strong>{o.patient?.name}</strong>
                  <span className="cell-sub"> · {o.patient?.umr} · Order {o.billNo} · {o.patient?.age ?? ''}{o.patient?.age != null ? 'y' : ''} {o.patient?.gender || ''}</span>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {stage === 'COLLECTION' && <button type="button" disabled={busy} onClick={() => collect(o)}>Collect {o.samples.length > 1 ? `all ${o.samples.length}` : ''}</button>}
                  {stage === 'RESULT_ENTRY' && <button type="button" disabled={busy} onClick={() => setReview(o)}>Enter Results</button>}
                  {reviewing && o.samples.length > 1 && (
                    <button type="button" disabled={busy} onClick={() => approve(o.samples)}>{stage === 'DOCTOR_APPROVAL' ? 'Approve & release all' : 'Approve all'}</button>
                  )}
                </div>
              </div>
              {o.samples.map((s) => (
                <div key={s.id} className="wf-test">
                  <div className="wf-test-head">
                    <div>
                      <strong>{testOf(s)?.testName}</strong>
                      <span className="cell-sub"> · {testOf(s)?.category || 'No group'} · Barcode {s.barcode}{s.accessionNo ? ` · Accession ${s.accessionNo}` : ''} · Collected {fmt(s.collectedAt)}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {stage === 'ACCESSION' && open !== s.id && <button type="button" disabled={busy} onClick={() => setOpen(s.id)}>Accession</button>}
                      {stage === 'GROSSING' && open !== s.id && <button type="button" disabled={busy} onClick={() => setOpen(s.id)}>Grossing</button>}
                      {reviewing && (
                        <>
                          <button type="button" className="secondary" disabled={busy} onClick={() => sendBack(s)}>Send back</button>
                          <button type="button" disabled={busy} onClick={() => approve([s])}>{stage === 'DOCTOR_APPROVAL' ? 'Approve & release' : 'Approve'}</button>
                        </>
                      )}
                    </div>
                  </div>
                  {s.grossing?.description && (reviewing || stage === 'RESULT_ENTRY') && (
                    <p className="wf-gross"><strong>Gross:</strong> {s.grossing.description}</p>
                  )}
                  {reviewing && <ResultsView sample={s} />}
                  {open === s.id && stage === 'ACCESSION' && (
                    <AccessionForm sample={s} onCancel={() => setOpen(null)} onDone={(msg) => { setOpen(null); setMessage(msg); load(); }} />
                  )}
                  {open === s.id && stage === 'GROSSING' && (
                    <GrossingForm sample={s} onCancel={() => setOpen(null)} onDone={(msg) => { setOpen(null); setMessage(msg); load(); }} />
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      {review && (
        <ReviewResults
          group={review}
          onClose={() => setReview(null)}
          onSaved={(info) => { setReview(null); setMessage(info?.notice || 'Results saved'); load(); }}
        />
      )}
    </div>
  );
}
