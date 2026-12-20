import { useEffect, useMemo, useRef, useState } from 'react';
import api from '../../api/client';
import { isMobileApp, scanBarcodeInApp } from '../../utils/nativeApp';

/**
 * Sample Receiving (clients using the receive step): scan each collected
 * sample's barcode as it arrives at the lab - or a Send No (the whole bunch a
 * collection center sent) or an order number. A scanner types the code and
 * presses Enter, so the box stays focused for the next one. Received samples
 * move on to Result Entry.
 */
export default function BarcodeReceive() {
  const [enabled, setEnabled] = useState(null);
  const [pending, setPending] = useState([]); // collected, not yet received
  const [scan, setScan] = useState('');
  const [log, setLog] = useState([]); // this session's scans, newest first
  const [selected, setSelected] = useState(() => new Set());
  const [search, setSearch] = useState('');
  const [atLocation, setAtLocation] = useState(''); // processing location filter (multi-location labs)
  const [busy, setBusy] = useState(false);
  const [incoming, setIncoming] = useState([]); // Sample Send bunches coming here, not fully received
  const inputRef = useRef(null);

  async function load() {
    // Everything waiting at Barcode Receive: the standard flow's collected samples and workflow tests at this step.
    const { data } = await api.get('/lab/samples', { params: { stage: 'BARCODE_RECEIVE' } });
    setPending(data.filter((s) => s.BillItem?.status !== 'CANCELLED'));
    // Bunches sent from collection centers in the last 30 days still to be received here.
    const since = new Date(Date.now() + 330 * 60000 - 30 * 86400000).toISOString().slice(0, 10);
    api.get('/lab/send/batches', { params: { from: since } })
      .then((r) => setIncoming(r.data.filter((b) => b.status !== 'RECEIVED' && b.incoming !== false)))
      .catch(() => setIncoming([]));
  }
  useEffect(() => {
    api.get('/billing-settings').then((r) => setEnabled(!!(r.data.barcodeReceiveActive ?? r.data.requireBarcodeReceive) || (r.data.workflowStepsInUse || []).includes('BARCODE_RECEIVE'))).catch(() => setEnabled(false));
    load();
  }, []);

  async function receive(body) {
    setBusy(true);
    try {
      const { data } = await api.post('/lab/receive', body);
      setLog((prev) => [...data.results.map((r) => ({ ...r, at: new Date() })), ...prev].slice(0, 200));
      setSelected(new Set());
      await load();
    } catch (err) {
      setLog((prev) => [{ barcode: body.barcodes?.[0] || '', ok: false, message: err.response?.data?.message || 'Could not receive', at: new Date() }, ...prev]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  function onScan(e) {
    e.preventDefault();
    const code = scan.trim();
    if (!code) return;
    setScan('');
    receive({ barcodes: [code] });
  }

  // Multi-location labs: each sample shows where it was collected and where it is processed.
  const multiLocation = pending.some((s) => s.processingLocationName);
  const processingNames = useMemo(() => [...new Set(pending.map((s) => s.processingLocationName).filter(Boolean))].sort(), [pending]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pending.filter((s) => {
      const bill = s.BillItem?.Bill;
      if (atLocation && s.processingLocationName !== atLocation) return false;
      return !q || `${s.barcode} ${bill?.billNo} ${s.sendNo || ''} ${bill?.Patient?.name} ${bill?.Patient?.umr} ${s.BillItem?.TestMaster?.testName} ${s.collectionLocationName || ''}`.toLowerCase().includes(q);
    });
  }, [pending, search, atLocation]);
  const allShown = shown.length > 0 && shown.every((s) => selected.has(s.id));
  const toggle = (id) => setSelected((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const okCount = log.filter((l) => l.ok).length;

  if (enabled === false) {
    return (
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Sample Receiving</h3>
        <p className="cell-sub">
          This step is switched off for your lab - samples go straight from collection to result entry. Your Admin/Manager can
          switch it on under Orders → Settings (&quot;Sample Receiving step&quot;).
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className="card">
        <h3 style={{ margin: 0 }}>Sample Receiving</h3>
        <p className="cell-sub" style={{ margin: '2px 0 12px' }}>
          Scan a sample&apos;s barcode as it reaches the lab - or a <strong>Send No</strong> to receive a whole bunch from a
          collection center, or an <strong>order number</strong> for all of that order&apos;s samples. Received samples move to Result Entry.
        </p>
        <form onSubmit={onScan} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', maxWidth: 560 }}>
          <input
            ref={inputRef}
            autoFocus
            value={scan}
            onChange={(e) => setScan(e.target.value)}
            placeholder="Scan barcode / Send No / order no, then Enter"
            style={{ flex: '1 1 280px', fontSize: 18, padding: '10px 12px', letterSpacing: 1 }}
            disabled={busy && !scan}
          />
          <button type="submit" disabled={busy || !scan.trim()}>Receive</button>
          {/* Mobile app: scan the tube with the phone camera. */}
          {isMobileApp() && (
            <button type="button" className="secondary" disabled={busy} onClick={async () => {
              const code = (await scanBarcodeInApp().catch(() => '')).trim();
              if (code) receive({ barcodes: [code] });
            }}>📷 Scan</button>
          )}
        </form>
        {log.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <div className="cell-sub" style={{ marginBottom: 4 }}>This session: <strong>{okCount}</strong> received</div>
            <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: 8 }}>
              {log.map((l, i) => (
                <div key={`${l.barcode}-${i}`} style={{ display: 'flex', gap: 10, padding: '6px 10px', borderBottom: '1px solid #f1f5f9', background: l.ok ? '#f0fdfa' : (l.already ? '#f8fafc' : '#fdf4ff'), fontSize: 13 }}>
                  <strong style={{ minWidth: 110 }}>{l.barcode}</strong>
                  <span style={{ flex: 1 }}>{[l.patientName, l.testName, l.billNo && `Bill ${l.billNo}`].filter(Boolean).join(' · ')}</span>
                  <span style={{ color: l.ok ? '#115e59' : (l.already ? '#64748b' : '#a21caf'), fontWeight: 600 }}>{l.ok ? '✓ ' : ''}{l.message}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {incoming.length > 0 && (
        <div className="card">
          <strong>Incoming sends ({incoming.length})</strong>
          <div className="masters-table-wrap" style={{ marginTop: 8 }}>
            <table className="orders-table">
              <thead><tr><th>Send No</th><th>From</th><th>Sent</th><th>Samples</th><th>Received</th><th>Remarks</th><th /></tr></thead>
              <tbody>
                {incoming.map((b) => (
                  <tr key={b.id}>
                    <td data-label="Send No"><strong>{b.sendNo}</strong></td>
                    <td data-label="From">{b.from || '—'}</td>
                    <td data-label="Sent" className="cell-sub">{new Date(b.sentAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' })}<div>by {String(b.sentBy || '').replace(/\s*\([^)]*\)\s*$/, '')}</div></td>
                    <td data-label="Samples">{b.count}</td>
                    <td data-label="Received">{b.received} / {b.count}</td>
                    <td data-label="Remarks" className="cell-sub">{b.remarks || '—'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className="secondary" onClick={() => setSearch(b.sendNo)}>Show</button>{' '}
                      <button type="button" disabled={busy} onClick={() => receive({ barcodes: [b.sendNo] })}>Receive all</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card">
        <div className="masters-row" style={{ marginBottom: 8 }}>
          <strong style={{ alignSelf: 'center' }}>Waiting to be received ({pending.length})</strong>
          <input className="masters-search" placeholder="Search Send No, order no, barcode, patient, test…" value={search} onChange={(e) => setSearch(e.target.value)} />
          {processingNames.length > 1 && (
            <select value={atLocation} onChange={(e) => setAtLocation(e.target.value)} style={{ width: 'auto' }} aria-label="Processing location">
              <option value="">All processing locations</option>
              {processingNames.map((n) => <option key={n} value={n}>Processed at {n}</option>)}
            </select>
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, fontWeight: 'normal', whiteSpace: 'nowrap' }}>
            <input type="checkbox" style={{ width: 16, height: 16 }} checked={allShown} disabled={shown.length === 0}
              onChange={() => setSelected((p) => { const n = new Set(p); shown.forEach((s) => (allShown ? n.delete(s.id) : n.add(s.id))); return n; })} />
            Select all shown
          </label>
          <button type="button" disabled={busy || selected.size === 0} onClick={() => receive({ sampleIds: [...selected] })}>
            Mark {selected.size || ''} received
          </button>
        </div>
        <div className="masters-table-wrap">
          <table className="orders-table">
            <thead><tr><th style={{ width: 30 }} /><th>Barcode</th><th>Patient</th><th>Test</th><th>Bill</th>{multiLocation && <><th>Send No</th><th>From</th><th>Processing at</th></>}<th>Collected</th></tr></thead>
            <tbody>
              {shown.map((s) => {
                const bill = s.BillItem?.Bill;
                return (
                  <tr key={s.id}>
                    <td><input type="checkbox" style={{ width: 16, height: 16 }} checked={selected.has(s.id)} onChange={() => toggle(s.id)} /></td>
                    <td data-label="Barcode"><strong>{s.barcode}</strong></td>
                    <td data-label="Patient">{bill?.Patient?.name}<div className="cell-sub">{bill?.Patient?.umr}</div></td>
                    <td data-label="Test">{s.BillItem?.TestMaster?.testName}</td>
                    <td data-label="Bill">{bill?.billNo}</td>
                    {multiLocation && (
                      <>
                        <td data-label="Send No">{s.sendNo || '—'}</td>
                        <td data-label="From">{s.collectionLocationName || '—'}</td>
                        <td data-label="Processing at"><span className="badge">{s.processingLocationName || '—'}</span></td>
                      </>
                    )}
                    <td data-label="Collected" className="cell-sub">
                      {s.collectedAt ? new Date(s.collectedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—'}
                      {s.collectedBy && <div>by {s.collectedBy}</div>}
                    </td>
                  </tr>
                );
              })}
              {shown.length === 0 && <tr><td colSpan={multiLocation ? 9 : 6}>{pending.length ? 'No samples match.' : 'Nothing waiting - every collected sample has been received.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
