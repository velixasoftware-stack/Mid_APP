import { useEffect, useMemo, useState } from 'react';
import api from '../../api/client';

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');
const who = (by) => String(by || '').replace(/\s*\([^)]*\)\s*$/, '');
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Prints a bunch's send slip (Send No, from -> to, its samples) for the courier bag. */
async function printSlip(id) {
  const win = window.open('', '_blank', 'width=900,height=700');
  if (!win) return;
  win.document.write('<p style="font-family:sans-serif">Loading…</p>');
  try {
    const { data: b } = await api.get(`/lab/send/batches/${id}`);
    const rows = b.samples.map((s, i) => `<tr><td>${i + 1}</td><td><b>${esc(s.barcode)}</b></td><td>${esc(s.billNo)}</td><td>${esc(s.patient)}<br><small>${esc(s.umr)} ${esc(s.ageGender)}</small></td><td>${esc(s.testName)}</td><td>${esc(s.sampleType || '')}</td><td></td></tr>`).join('');
    win.document.open();
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(b.sendNo)}</title>
<style>body{font-family:Arial,sans-serif;margin:24px;color:#111}h2{margin:0 0 4px}table{border-collapse:collapse;width:100%;margin-top:14px;font-size:13px}th,td{border:1px solid #999;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f1f5f9}.meta{display:flex;gap:28px;flex-wrap:wrap;font-size:14px}.sign{display:flex;justify-content:space-between;margin-top:48px;font-size:13px}</style>
</head><body>
<h2>Sample Send - ${esc(b.sendNo)}</h2>
<div class="meta"><span><b>From:</b> ${esc(b.from || '-')}</span><span><b>To:</b> ${esc(b.to || '-')}</span><span><b>Samples:</b> ${b.samples.length}</span><span><b>Sent:</b> ${esc(when(b.sentAt))} by ${esc(who(b.sentBy))}</span></div>
${b.remarks ? `<p><b>Remarks:</b> ${esc(b.remarks)}</p>` : ''}
<table><thead><tr><th>#</th><th>Barcode</th><th>Order No</th><th>Patient</th><th>Test</th><th>Sample</th><th>Received ✓</th></tr></thead><tbody>${rows}</tbody></table>
<div class="sign"><span>Sent by: ____________________</span><span>Carried by: ____________________</span><span>Received by: ____________________</span></div>
<script>window.onload=function(){window.print()}</script></body></html>`);
    win.document.close();
  } catch (err) {
    win.document.body.innerHTML = `<p style="font-family:sans-serif">${esc(err.response?.data?.message || 'Could not load the send')}</p>`;
  }
}

/**
 * Sample Send (collection center): collected samples whose tests are processed
 * at another location wait here. Select them - e.g. all 10 going to processing
 * center B - and send them as one bunch under one Send No. The processing
 * center's Sample Receiving receives the whole bunch by that number.
 */
export default function SampleSend() {
  const [pending, setPending] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(() => new Set());
  const [search, setSearch] = useState('');
  const [toLoc, setToLoc] = useState('');
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { ok, text, batches }
  const [batches, setBatches] = useState([]);
  const [from, setFrom] = useState(istToday());
  const [to, setTo] = useState(istToday());
  const [findNo, setFindNo] = useState('');
  const [open, setOpen] = useState(null); // batch detail shown

  async function loadPending() {
    setLoading(true);
    try { setPending((await api.get('/lab/send/pending')).data); } finally { setLoading(false); }
  }
  async function loadBatches() {
    const params = findNo.trim() ? { q: findNo.trim() } : { from, to };
    setBatches((await api.get('/lab/send/batches', { params })).data);
  }
  useEffect(() => { loadPending(); }, []);
  useEffect(() => { loadBatches().catch(() => setBatches([])); }, [from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  const destinations = useMemo(() => [...new Set(pending.map((s) => s.toLocation).filter(Boolean))].sort(), [pending]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pending.filter((s) => (!toLoc || s.toLocation === toLoc)
      && (!q || `${s.barcode} ${s.billNo} ${s.patient} ${s.umr} ${s.testName}`.toLowerCase().includes(q)));
  }, [pending, search, toLoc]);
  const allShown = shown.length > 0 && shown.every((s) => selected.has(s.id));
  const toggle = (id) => setSelected((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const chosen = pending.filter((s) => selected.has(s.id));
  const chosenTo = [...new Set(chosen.map((s) => s.toLocation))];

  async function send() {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post('/lab/send', { sampleIds: [...selected], remarks });
      setMsg({ ok: true, text: data.message, batches: data.batches });
      setSelected(new Set()); setRemarks('');
      await Promise.all([loadPending(), loadBatches()]);
    } catch (err) {
      setMsg({ ok: false, text: err.response?.data?.message || 'Could not send' });
    } finally { setBusy(false); }
  }

  async function showBatch(id) {
    if (open?.id === id) { setOpen(null); return; }
    try { setOpen((await api.get(`/lab/send/batches/${id}`)).data); } catch { setOpen(null); }
  }

  return (
    <div>
      <div className="card">
        <h3 style={{ margin: 0 }}>Sample Send</h3>
        <p className="cell-sub" style={{ margin: '2px 0 10px' }}>
          Collected samples processed at another center. Select the ones going together and send them as one bunch -
          each bunch gets a <strong>Send No</strong>, which the processing center scans or searches in Sample Receiving.
          Samples billed and processed at the same center do not come here; they go straight to Sample Receiving.
        </p>
        {msg && (
          <div className={msg.ok ? 'ss-ok' : 'error'} style={{ marginBottom: 10 }}>
            {msg.text}
            {msg.batches?.map((b) => (
              <button key={b.id} type="button" className="secondary ss-slip" onClick={() => printSlip(b.id)}>Print {b.sendNo} slip</button>
            ))}
          </div>
        )}
        <div className="masters-row" style={{ marginBottom: 8 }}>
          <strong style={{ alignSelf: 'center' }}>Waiting to be sent ({pending.length})</strong>
          <input className="masters-search" placeholder="Search barcode, order no, patient, test…" value={search} onChange={(e) => setSearch(e.target.value)} />
          {destinations.length > 0 && (
            <select value={toLoc} onChange={(e) => setToLoc(e.target.value)} style={{ width: 'auto' }} aria-label="Processing center">
              <option value="">All processing centers</option>
              {destinations.map((n) => <option key={n} value={n}>To {n}</option>)}
            </select>
          )}
          <label className="ss-all">
            <input type="checkbox" checked={allShown} disabled={shown.length === 0}
              onChange={() => setSelected((p) => { const n = new Set(p); shown.forEach((s) => (allShown ? n.delete(s.id) : n.add(s.id))); return n; })} />
            Select all shown
          </label>
        </div>
        <div className="masters-table-wrap">
          <table className="orders-table">
            <thead><tr><th style={{ width: 30 }} /><th>Barcode</th><th>Order No</th><th>Patient</th><th>Test</th><th>Sample</th><th>Send to</th><th>Collected</th></tr></thead>
            <tbody>
              {shown.map((s) => (
                <tr key={s.id} className={selected.has(s.id) ? 'ss-picked' : undefined} onClick={(e) => { if (e.target.tagName !== 'INPUT') toggle(s.id); }}>
                  <td><input type="checkbox" style={{ width: 16, height: 16 }} checked={selected.has(s.id)} onChange={() => toggle(s.id)} /></td>
                  <td data-label="Barcode"><strong>{s.barcode}</strong></td>
                  <td data-label="Order No">{s.billNo}</td>
                  <td data-label="Patient">{s.patient}<div className="cell-sub">{s.umr} {s.ageGender}</div></td>
                  <td data-label="Test">{s.testName}</td>
                  <td data-label="Sample">{s.sampleType || '—'}</td>
                  <td data-label="Send to"><span className="badge">{s.toLocation || '—'}</span></td>
                  <td data-label="Collected" className="cell-sub">{when(s.collectedAt)}{s.collectedBy && <div>by {who(s.collectedBy)}</div>}</td>
                </tr>
              ))}
              {shown.length === 0 && <tr><td colSpan={8}>{loading ? 'Loading…' : pending.length ? 'No samples match.' : 'Nothing waiting - every collected sample for another center has been sent.'}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="ss-bar">
          <input placeholder="Remarks (optional) - courier name, box no…" value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={255} />
          <button type="button" disabled={busy || selected.size === 0} onClick={send}>
            {busy ? 'Sending…' : `Send ${selected.size || ''} sample${selected.size === 1 ? '' : 's'}`}
          </button>
          {chosenTo.length > 1 && <span className="cell-sub">Going to {chosenTo.length} centers - one Send No each ({chosenTo.join(', ')}).</span>}
        </div>
      </div>

      <div className="card">
        <div className="masters-row" style={{ marginBottom: 8 }}>
          <strong style={{ alignSelf: 'center' }}>Sent bunches</strong>
          <label className="ss-date">From <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="ss-date">To <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
          <form onSubmit={(e) => { e.preventDefault(); loadBatches(); }} style={{ display: 'flex', gap: 6 }}>
            <input className="masters-search" placeholder="Find Send No" value={findNo} onChange={(e) => setFindNo(e.target.value)} />
            <button type="submit" className="secondary">Find</button>
          </form>
        </div>
        <div className="masters-table-wrap">
          <table className="orders-table">
            <thead><tr><th>Send No</th><th>Sent</th><th>From</th><th>To</th><th>Samples</th><th>Received</th><th>Status</th><th>Remarks</th><th /></tr></thead>
            <tbody>
              {batches.map((b) => (
                <FragmentRow key={b.id} b={b} open={open} onShow={showBatch} />
              ))}
              {batches.length === 0 && <tr><td colSpan={9}>No sends in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

const STATUS_TEXT = { SENT: 'In transit', PARTIAL: 'Partly received', RECEIVED: 'Received' };

function FragmentRow({ b, open, onShow }) {
  const isOpen = open?.id === b.id;
  return (
    <>
      <tr>
        <td data-label="Send No"><strong>{b.sendNo}</strong></td>
        <td data-label="Sent" className="cell-sub">{when(b.sentAt)}<div>by {who(b.sentBy)}</div></td>
        <td data-label="From">{b.from || '—'}</td>
        <td data-label="To">{b.to || '—'}</td>
        <td data-label="Samples">{b.count}</td>
        <td data-label="Received">{b.received} / {b.count}</td>
        <td data-label="Status"><span className={`ss-status ss-${b.status.toLowerCase()}`}>{STATUS_TEXT[b.status] || b.status}</span></td>
        <td data-label="Remarks" className="cell-sub">{b.remarks || '—'}</td>
        <td style={{ whiteSpace: 'nowrap' }}>
          <button type="button" className="secondary" onClick={() => onShow(b.id)}>{isOpen ? 'Hide' : 'View'}</button>{' '}
          <button type="button" className="secondary" onClick={() => printSlip(b.id)}>Print</button>
        </td>
      </tr>
      {isOpen && (
        <tr className="ss-detail">
          <td colSpan={9}>
            <table>
              <thead><tr><th>Barcode</th><th>Order No</th><th>Patient</th><th>Test</th><th>Received</th></tr></thead>
              <tbody>
                {open.samples.map((s) => (
                  <tr key={s.id}>
                    <td>{s.barcode}</td><td>{s.billNo}</td><td>{s.patient}</td><td>{s.testName}</td>
                    <td>{s.receivedAt ? `✓ ${when(s.receivedAt)} by ${who(s.receivedBy)}` : s.status === 'CANCELLED' ? 'Cancelled' : 'Not yet'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}
