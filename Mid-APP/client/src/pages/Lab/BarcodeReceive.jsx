import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import api from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { isMobileApp, scanBarcodeInApp } from '../../utils/nativeApp';

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');
const who = (by) => String(by || '').replace(/\s*\([^)]*\)\s*$/, '');
const LOCAL = '__local__'; // samples collected at this center (no Sample Send)

/**
 * Sample Receiving: samples reach the center that processes them and are
 * received here - one scan of a barcode, a Send No (the whole bunch a
 * collection center sent) or an order number. Only what this center (the one
 * logged in at) processes is listed, grouped by the bunch it came in.
 * Received samples move on to Result Entry.
 */
export default function BarcodeReceive() {
  const { auth } = useAuth();
  const here = auth?.client?.multiLocation ? auth.client.locationName : '';
  const [enabled, setEnabled] = useState(null);
  const [pending, setPending] = useState([]); // collected/sent, not yet received here
  const [batches, setBatches] = useState(new Map()); // sendNo -> bunch details
  const [scan, setScan] = useState('');
  const [log, setLog] = useState([]); // this session's scans, newest first
  const [selected, setSelected] = useState(() => new Set());
  const [search, setSearch] = useState('');
  const [atLocation, setAtLocation] = useState(''); // no center picked at login: filter by processing center
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  async function load() {
    const { data } = await api.get('/lab/samples', { params: { stage: 'BARCODE_RECEIVE' } });
    setPending(data.filter((s) => s.BillItem?.status !== 'CANCELLED'));
    const since = new Date(Date.now() + 330 * 60000 - 60 * 86400000).toISOString().slice(0, 10);
    api.get('/lab/send/batches', { params: { from: since } })
      .then((r) => setBatches(new Map(r.data.map((b) => [b.sendNo, b]))))
      .catch(() => setBatches(new Map()));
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

  const processingNames = useMemo(() => [...new Set(pending.map((s) => s.processingLocationName).filter(Boolean))].sort(), [pending]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pending.filter((s) => {
      const bill = s.BillItem?.Bill;
      if (atLocation && s.processingLocationName !== atLocation) return false;
      return !q || `${s.barcode} ${bill?.billNo} ${s.sendNo || ''} ${bill?.Patient?.name} ${bill?.Patient?.umr} ${s.BillItem?.TestMaster?.testName} ${s.collectionLocationName || ''}`.toLowerCase().includes(q);
    });
  }, [pending, search, atLocation]);
  // One group per send bunch (newest first), then the samples collected here.
  const groups = useMemo(() => {
    const map = new Map();
    for (const s of shown) {
      const key = s.sendNo || LOCAL;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(s);
    }
    return [...map.entries()].sort(([a], [b]) => (a === LOCAL) - (b === LOCAL) || b.localeCompare(a));
  }, [shown]);
  const allShown = shown.length > 0 && shown.every((s) => selected.has(s.id));
  const toggle = (id) => setSelected((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleGroup = (list) => setSelected((p) => {
    const n = new Set(p); const all = list.every((s) => n.has(s.id));
    list.forEach((s) => (all ? n.delete(s.id) : n.add(s.id))); return n;
  });
  const okCount = log.filter((l) => l.ok).length;
  const sendCount = groups.filter(([k]) => k !== LOCAL).length;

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
      <div className="card sr-top">
        <div className="sr-head">
          <div>
            <h3 style={{ margin: 0 }}>Sample Receiving{here && <span className="sr-here"> · at {here}</span>}</h3>
            <div className="cell-sub">Scan a barcode, a Send No (whole bunch) or an order number.</div>
          </div>
          <form onSubmit={onScan} className="sr-scan">
            <input ref={inputRef} autoFocus value={scan} onChange={(e) => setScan(e.target.value)}
              placeholder="Barcode / Send No / Order No" disabled={busy && !scan} />
            <button type="submit" disabled={busy || !scan.trim()}>Receive</button>
            {/* Mobile app: scan the tube with the phone camera. */}
            {isMobileApp() && (
              <button type="button" className="secondary" disabled={busy} onClick={async () => {
                const code = (await scanBarcodeInApp().catch(() => '')).trim();
                if (code) receive({ barcodes: [code] });
              }}>📷</button>
            )}
          </form>
        </div>
        {log.length > 0 && (
          <div className="sr-log">
            <div className="cell-sub">This session: <strong>{okCount}</strong> received</div>
            <div className="sr-log-list">
              {log.map((l, i) => (
                <div key={`${l.barcode}-${i}`} className={l.ok ? 'ok' : (l.already ? 'already' : 'bad')}>
                  <strong>{l.barcode}</strong>
                  <span>{[l.patientName, l.testName, l.billNo && `Order ${l.billNo}`].filter(Boolean).join(' · ')}</span>
                  <em>{l.ok ? '✓ ' : ''}{l.message}</em>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <div className="masters-row" style={{ marginBottom: 8 }}>
          <strong style={{ alignSelf: 'center' }}>
            To receive{here ? ` at ${here}` : ''}: {pending.length} sample{pending.length === 1 ? '' : 's'}
            {sendCount > 0 && <span className="cell-sub"> · {sendCount} send{sendCount === 1 ? '' : 's'} incoming</span>}
          </strong>
          <input className="masters-search" placeholder="Search Send No, order no, barcode, patient…" value={search} onChange={(e) => setSearch(e.target.value)} />
          {processingNames.length > 1 && (
            <select value={atLocation} onChange={(e) => setAtLocation(e.target.value)} style={{ width: 'auto' }} aria-label="Processing center">
              <option value="">All processing centers</option>
              {processingNames.map((n) => <option key={n} value={n}>Processed at {n}</option>)}
            </select>
          )}
          <label className="ss-all">
            <input type="checkbox" checked={allShown} disabled={shown.length === 0}
              onChange={() => toggleGroup(shown)} />
            Select all
          </label>
          <button type="button" disabled={busy || selected.size === 0} onClick={() => receive({ sampleIds: [...selected] })}>
            Receive {selected.size || ''} selected
          </button>
        </div>
        <div className="masters-table-wrap">
          <table className="orders-table sr-table">
            <thead><tr><th style={{ width: 30 }} /><th>Barcode</th><th>Patient</th><th>Test</th><th>Order No</th><th>Collected</th></tr></thead>
            <tbody>
              {groups.map(([key, list]) => {
                const b = key === LOCAL ? null : batches.get(key);
                const groupAll = list.every((s) => selected.has(s.id));
                return (
                  <Fragment key={key}>
                    <tr className={`sr-group${key === LOCAL ? ' local' : ''}`}>
                      <td><input type="checkbox" checked={groupAll} onChange={() => toggleGroup(list)} aria-label="Select this group" /></td>
                      <td colSpan={5}>
                        {key === LOCAL ? (
                          <span className="sr-group-line"><strong>Collected at this center</strong><span className="cell-sub">no Sample Send needed · {list.length} sample{list.length === 1 ? '' : 's'}</span></span>
                        ) : (
                          <span className="sr-group-line">
                            <strong>📦 {key}</strong>
                            <span>from <b>{b?.from || list[0].collectionLocationName || '—'}</b></span>
                            <span className="cell-sub">sent {when(b?.sentAt)}{b?.sentBy ? ` by ${who(b.sentBy)}` : ''}</span>
                            <span className="cell-sub">{list.length} to receive{b ? ` of ${b.count}` : ''}</span>
                            {b?.remarks && <span className="cell-sub">· {b.remarks}</span>}
                            <button type="button" className="sr-all" disabled={busy} onClick={() => receive({ barcodes: [key] })}>Receive all {list.length}</button>
                          </span>
                        )}
                      </td>
                    </tr>
                    {list.map((s) => {
                      const bill = s.BillItem?.Bill;
                      return (
                        <tr key={s.id} className={selected.has(s.id) ? 'ss-picked' : undefined}>
                          <td><input type="checkbox" style={{ width: 16, height: 16 }} checked={selected.has(s.id)} onChange={() => toggle(s.id)} /></td>
                          <td data-label="Barcode"><strong>{s.barcode}</strong></td>
                          <td data-label="Patient">{bill?.Patient?.name}<div className="cell-sub">{bill?.Patient?.umr}</div></td>
                          <td data-label="Test">{s.BillItem?.TestMaster?.testName}</td>
                          <td data-label="Order No">{bill?.billNo}</td>
                          <td data-label="Collected" className="cell-sub">{when(s.collectedAt)}{s.collectedBy && <div>by {who(s.collectedBy)}</div>}</td>
                        </tr>
                      );
                    })}
                  </Fragment>
                );
              })}
              {shown.length === 0 && <tr><td colSpan={6}>{pending.length ? 'No samples match.' : 'Nothing waiting - every sample for this center has been received.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
