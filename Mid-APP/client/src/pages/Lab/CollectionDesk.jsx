import { useEffect, useMemo, useState } from 'react';
import api from '../../api/client';
import WorklistFilters, { EMPTY_FILTERS, passesFilters } from './WorklistFilters';
import { TEST_TYPE_LABEL } from '../../utils/testType';

/**
 * Sample Collection in two columns: patients waiting for collection on the
 * left; the selected patient's tests on the right with their specimen, test
 * type (Regular / Fasting / Post Lunch) and barcode. Tick the tests drawn now
 * and Collect - the next patient opens by itself.
 */
const PAGE = 12;
const fmtDT = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
const testOf = (s) => s.BillItem?.TestMaster || {};
const nameOf = (p) => `${p?.title ? `${p.title} ` : ''}${p?.name || ''}`;
const ageGender = (p) => `${p?.age ?? '—'}${p?.age != null ? ` ${p?.ageUnit === 'Months' ? 'M' : p?.ageUnit === 'Days' ? 'D' : 'Y'}` : ''} / ${(p?.gender || '—').charAt(0)}`;

export default function CollectionDesk() {
  const [samples, setSamples] = useState(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(0);
  const [billId, setBillId] = useState(null);
  const [checked, setChecked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [goTo, setGoTo] = useState(null);

  async function load() {
    const { data } = await api.get('/lab/samples', { params: { stage: 'COLLECTION' } });
    setSamples(data);
  }
  useEffect(() => { load().catch((e) => setError(e.response?.data?.message || 'Could not load')); }, []);

  const orders = useMemo(() => {
    const map = new Map();
    for (const s of samples || []) {
      if (!passesFilters(s, filters)) continue;
      const bill = s.BillItem.Bill;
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
  function pick(o, { keepMessage = false } = {}) {
    setBillId(o.billId);
    // Fasting and Post Lunch samples are drawn at different times - start with the non-Post-Lunch ones ticked.
    const first = o.samples.filter((s) => testOf(s).testType !== 'POST_LUNCH');
    setChecked(new Set((first.length ? first : o.samples).map((s) => s.id)));
    if (!keepMessage) { setError(''); setMessage(''); }
  }
  useEffect(() => {
    if (goTo === null) return;
    const next = orders.find((o) => o.billId === goTo) || (orders.some((o) => o.billId === billId) ? null : orders[0]);
    setGoTo(null);
    if (next) pick(next, { keepMessage: true }); else if (!orders.some((o) => o.billId === billId)) setBillId(null);
  }, [orders, goTo]); // eslint-disable-line react-hooks/exhaustive-deps

  async function collect() {
    if (!order || picked.length === 0) return;
    setBusy(true); setError(''); setMessage('');
    const at = orders.findIndex((o) => o.billId === billId);
    const nextId = (orders[at + 1] || orders[at - 1] || null)?.billId ?? null;
    try {
      await api.post(`/lab/bills/${order.billId}/collect`, { sampleIds: picked.map((s) => s.id) });
      const left = order.samples.length - picked.length;
      setMessage(`${picked.length} sample${picked.length === 1 ? '' : 's'} collected - ${nameOf(order.patient)}${left ? ` · ${left} still to collect` : ''}`);
      await load();
      setGoTo(left ? order.billId : (nextId ?? 'none'));
    } catch (e) {
      setError(e.response?.data?.message || 'Could not collect');
    } finally {
      setBusy(false);
    }
  }
  const toggle = (id) => setChecked((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="rd">
      <WorklistFilters samples={samples} filters={filters} status={"To collect"} onChange={(f) => { setFilters(f); setPage(0); }} />
      {error && <p className="error-text">{error}</p>}
      {message && <p className="rd-msg">{message}</p>}

      <div className="rd-grid cd-grid">
        <section className="card rd-col">
          <div className="rd-head"><h3>Patients to Collect</h3><span className="rd-count">{orders.length}</span></div>
          <input className="rd-search" placeholder="Search name / UMR / order / barcode" value={filters.q}
            onChange={(e) => { setFilters((f) => ({ ...f, q: e.target.value })); setPage(0); }} />
          <div className="rd-list">
            {samples === null && <p className="cell-sub">Loading…</p>}
            {samples && orders.length === 0 && <p className="cell-sub">No samples waiting for collection.</p>}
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

        <section className="card rd-col rd-detail">
          <div className="rd-head">
            <h3>Tests to Collect</h3>
            {order && (
              <span className="rd-head-tools">
                <button type="button" className="rd-main-btn" disabled={busy || picked.length === 0} onClick={collect}>
                  🧪 Collect{picked.length ? ` (${picked.length})` : ''}
                </button>
              </span>
            )}
          </div>
          {!order ? <p className="cell-sub">Select a patient on the left.</p> : (
            <>
              <div className="rd-patient-line">
                <strong>{nameOf(order.patient)}</strong>
                <span>UMR <b>{order.patient?.umr}</b></span>
                <span className="rd-refdr">Ref. Dr <b>{order.bill.ReferralDoctor?.name || 'Self'}</b>{order.bill.ReferralDoctor?.mobile ? <> · <b>{order.bill.ReferralDoctor.mobile}</b></> : null}</span>
                <span><b>{ageGender(order.patient)}</b></span>
                <span>Order <b>{order.billNo}</b></span>
                {order.patient?.mobile && <span>Mobile <b>{order.patient.mobile}</b></span>}
                <span>Billed <b>{fmtDT(order.bill.createdAt)}</b></span>
              </div>
              <div className="rd-scroll">
                <table className="rd-table cd-table">
                  <thead>
                    <tr>
                      <th style={{ width: 34 }}>
                        <input type="checkbox" checked={picked.length === order.samples.length} aria-label="Select all"
                          onChange={() => setChecked(picked.length === order.samples.length ? new Set() : new Set(order.samples.map((s) => s.id)))} />
                      </th>
                      <th>Test</th><th>Department</th><th>Specimen</th><th>Test Type</th><th>Barcode</th><th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {order.samples.map((s) => {
                      const type = testOf(s).testType || 'REGULAR';
                      return (
                        <tr key={s.id} className={checked.has(s.id) ? 'cd-on' : ''} onClick={() => toggle(s.id)}>
                          <td><input type="checkbox" checked={checked.has(s.id)} onChange={() => toggle(s.id)} onClick={(e) => e.stopPropagation()} aria-label={`Collect ${testOf(s).testName}`} /></td>
                          <td><b>{testOf(s).testName}</b><small className="cell-sub"> {testOf(s).testCode}</small></td>
                          <td>{testOf(s).category || '—'}</td>
                          <td><span className="cd-specimen">{testOf(s).sampleType || '—'}</span></td>
                          <td><span className={`cd-type t-${type}`}>{TEST_TYPE_LABEL[type] || 'Regular'}</span></td>
                          <td className="cd-barcode">{s.barcode}</td>
                          <td><span className="rd-pill pending">Pending</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="cell-sub" style={{ marginTop: 8 }}>
                  Fasting and Post Lunch samples are drawn at different times - collect one now and the other later; Regular tests go with either.
                </p>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
