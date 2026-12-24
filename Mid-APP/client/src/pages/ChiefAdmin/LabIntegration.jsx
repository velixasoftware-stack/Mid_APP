import { useEffect, useMemo, useState } from 'react';
import api from '../../api/client';
import SearchSelect from '../../components/SearchSelect';
import { listPrinters, printLabels } from '../../utils/labelPrint';

const TABS = [['interface', 'Analyzer Interface'], ['labels', 'Barcode Labels'], ['log', 'Interface Log']];
const FIELD_LABELS = { patientName: 'Patient name', ageGender: 'Age / Gender', umr: 'UMR', testName: 'Test name', billNo: 'Bill no', date: 'Collection date & time', labName: 'Lab name' };
const LOG_STYLE = { OK: { background: '#ccfbf1', color: '#115e59' }, PARTIAL: { background: '#ffedd5', color: '#9a3412' }, REJECTED: { background: '#fae8ff', color: '#a21caf' }, ERROR: { background: '#fae8ff', color: '#a21caf' } };

/**
 * Chief Admin (Admin) / Marketing Lead: a client's two-way analyzer interface
 * (through the lab's middleware, e.g. Mirth Connect) and its barcode label
 * printer at sample collection.
 */
export default function LabIntegration() {
  const [clients, setClients] = useState([]);
  const [clientId, setClientId] = useState('');
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('interface');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => { api.get('/clients').then((r) => setClients(r.data.clients || [])).catch(() => setError('Failed to load clients')); }, []);

  async function load(id = clientId) {
    setError('');
    if (!id) { setData(null); return; }
    try { setData((await api.get(`/admin/lab-integration/${id}`)).data); } catch (err) { setError(err.response?.data?.message || 'Failed to load'); setData(null); }
  }

  return (
    <div>
      <div className="card">
        <h3 style={{ margin: 0 }}>Lab Integration</h3>
        <p className="cell-sub" style={{ margin: '2px 0 12px' }}>
          Two-way analyzer interface (orders to the analyzer, results back into LIMS for review) and barcode label printing at sample
          collection - set up per client.
        </p>
        <div style={{ maxWidth: 460 }}>
          <span className="reset-field-label">Client</span>
          <SearchSelect
            options={clients.map((c) => ({ value: c.id, label: `${c.clientCode} — ${c.clientName}`, sublabel: [c.mobile, c.email].filter(Boolean).join(' · ') }))}
            value={clientId}
            onChange={(id) => { const v = id ? String(id) : ''; setClientId(v); setMessage(''); load(v); }}
            placeholder="Search by client code, name, mobile…"
          />
        </div>
        {error && <p className="error-text">{error}</p>}
        {message && <p style={{ color: '#115e59' }}>{message}</p>}
      </div>

      {data && (
        <>
          <div className="status-tabs" style={{ marginBottom: 10 }}>
            {TABS.map(([k, l]) => <button key={k} type="button" className={`status-tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
          </div>
          {!data.client?.analyzerEnabled && tab !== 'labels' && (
            <p className="error-text">The Analyser Interface module is <b>off</b> for this client: the analyzer can&apos;t send results and the lab doesn&apos;t see Analyser Setup. Switch it on in the client&apos;s details (Analyser Interface module).</p>
          )}
          {tab === 'interface' && <InterfaceTab base={`/admin/lab-integration/${clientId}`} data={data} reload={load} setMessage={setMessage} setError={setError} />}
          {tab === 'labels' && <LabelsTab base={`/admin/lab-integration/${clientId}`} data={data} reload={load} setMessage={setMessage} setError={setError} />}
          {tab === 'log' && <LogTab base={`/admin/lab-integration/${clientId}`} />}
        </>
      )}
    </div>
  );
}

/* ---------------- Analyzer interface ---------------- */
export function InterfaceTab({ base: apiBase, data, reload, setMessage, setError }) {
  const [newKey, setNewKey] = useState('');
  const [form, setForm] = useState(null); // instrument being added/edited
  const [mapFor, setMapFor] = useState(null); // instrument whose codes are open
  const base = `${String(api.defaults.baseURL || '/api').replace(/\/+$/, '').replace(/^\/api$/, `${window.location.origin}/api`)}/interface/v1`;

  async function toggle(enabled) {
    try { await api.put(apiBase, { interfaceEnabled: enabled }); setMessage(`Analyzer interface ${enabled ? 'switched on' : 'switched off'}.`); reload(); } catch (err) { setError(err.response?.data?.message || 'Failed'); }
  }
  async function genKey() {
    if (data.interface.apiKeyHint && !window.confirm('Generate a new API key? The current key stops working immediately - update the middleware with the new one.')) return;
    try { const { data: d } = await api.post(`${apiBase}/api-key`); setNewKey(d.apiKey); reload(); } catch (err) { setError(err.response?.data?.message || 'Failed'); }
  }
  async function saveInstrument(e) {
    e.preventDefault();
    try {
      if (form.id) await api.put(`${apiBase}/instruments/${form.id}`, form);
      else await api.post(`${apiBase}/instruments`, form);
      setForm(null); setMessage('Instrument saved.'); reload();
    } catch (err) { setError(err.response?.data?.message || 'Failed to save instrument'); }
  }
  async function removeInstrument(i) {
    if (!window.confirm(`Remove ${i.name} and its code map?`)) return;
    try { await api.delete(`${apiBase}/instruments/${i.id}`); setMessage(`${i.name} removed.`); reload(); } catch (err) { setError(err.response?.data?.message || 'Failed'); }
  }

  return (
    <>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <h4 style={{ margin: 0 }}>Middleware connection</h4>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, fontWeight: 600 }}>
            <input type="checkbox" style={{ width: 18, height: 18 }} checked={data.interface.enabled} onChange={(e) => toggle(e.target.checked)} />
            {data.interface.enabled ? 'On' : 'Off'}
          </label>
        </div>
        <p className="cell-sub" style={{ margin: '6px 0 10px' }}>
          The analyzer connects (serial / LAN) to the lab&apos;s middleware (e.g. Mirth Connect); the middleware talks to LIMS over HTTPS with this API key.
          {data.interface.lastContactAt ? ` Last contact: ${new Date(data.interface.lastContactAt).toLocaleString('en-IN')}.` : ' No contact yet.'}
        </p>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>API key: <strong>{data.interface.apiKeyHint ? `••••${data.interface.apiKeyHint}` : 'not generated'}</strong></span>
          <button type="button" className="secondary" onClick={genKey}>{data.interface.apiKeyHint ? 'Generate new key' : 'Generate API key'}</button>
        </div>
        {newKey && (
          <div style={{ marginTop: 10, padding: 10, background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 8 }}>
            <div style={{ fontWeight: 600 }}>Copy this key into the middleware now - it won&apos;t be shown again:</div>
            <code style={{ display: 'block', margin: '6px 0', fontSize: 13, overflowWrap: 'anywhere' }}>{newKey}</code>
            <button type="button" className="secondary" onClick={() => navigator.clipboard?.writeText(newKey).then(() => setMessage('API key copied.'))}>Copy</button>
          </div>
        )}
        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Endpoints for the middleware</summary>
          <div className="cell-sub" style={{ fontSize: 12.5, lineHeight: 1.7, marginTop: 6 }}>
            Header on every call: <code>X-API-Key: &lt;key&gt;</code><br />
            <code>GET {base}/orders?instrument=CODE</code> - pending orders (collected / received samples)<br />
            <code>GET {base}/orders/BARCODE?instrument=CODE</code> - host query when a tube is scanned (add <code>&amp;format=hl7</code> for ORM^O01)<br />
            <code>POST {base}/results</code> - JSON <code>{'{"instrument":"CODE","barcode":"…","results":[{"code":"HGB","value":"13.5"}]}'}</code><br />
            <code>POST {base}/hl7?instrument=CODE</code> - HL7 v2 ORU^R01 (barcode in OBR-3/OBR-2, codes in OBX-3) → returns an HL7 ACK<br />
            Results are saved as &quot;Result entered&quot; for technician review and doctor authentication; verified/released reports are never overwritten.
          </div>
        </details>
      </div>

      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h4 style={{ margin: 0 }}>Instruments</h4>
          <button type="button" onClick={() => setForm({ name: '', code: '', protocol: 'ASTM', connection: '', active: true })}>Add Instrument</button>
        </div>
        {form && (
          <form onSubmit={saveInstrument} className="masters-row" style={{ marginTop: 10, alignItems: 'flex-end', background: '#f8fafc', padding: 10, borderRadius: 8 }}>
            <label><span>Name</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Sysmex XN-350" required /></label>
            <label><span>Code (used by middleware)</span><input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="XN350" required style={{ width: 140 }} /></label>
            <label><span>Analyzer protocol</span><select value={form.protocol} onChange={(e) => setForm({ ...form, protocol: e.target.value })}><option>ASTM</option><option>HL7</option></select></label>
            <label className="grow"><span>Connection (note)</span><input value={form.connection || ''} onChange={(e) => setForm({ ...form, connection: e.target.value })} placeholder="RS-232 COM3 / TCP 192.168.1.20:5000" /></label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 'normal' }}><input type="checkbox" style={{ width: 16, height: 16 }} checked={form.active !== false} onChange={(e) => setForm({ ...form, active: e.target.checked })} />Active</label>
            <button type="submit">Save</button>
            <button type="button" className="secondary" onClick={() => setForm(null)}>Cancel</button>
          </form>
        )}
        <div className="masters-table-wrap" style={{ marginTop: 10 }}>
          <table className="orders-table">
            <thead><tr><th>Instrument</th><th>Code</th><th>Protocol</th><th>Connection</th><th>Mapped codes</th><th /></tr></thead>
            <tbody>
              {data.instruments.map((i) => (
                <tr key={i.id} style={i.active ? undefined : { opacity: 0.55 }}>
                  <td data-label="Instrument"><strong>{i.name}</strong>{!i.active && <span className="cell-sub"> (inactive)</span>}</td>
                  <td data-label="Code"><code>{i.code}</code></td>
                  <td data-label="Protocol">{i.protocol}</td>
                  <td data-label="Connection" className="cell-sub">{i.connection || '—'}</td>
                  <td data-label="Mapped codes">{i.codeCount}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button type="button" style={{ padding: '2px 10px', fontSize: 12 }} onClick={() => setMapFor(i)}>Map codes</button>{' '}
                    <button type="button" className="secondary" style={{ padding: '2px 10px', fontSize: 12 }} onClick={() => setForm(i)}>Edit</button>{' '}
                    <button type="button" className="danger" style={{ padding: '2px 10px', fontSize: 12 }} onClick={() => removeInstrument(i)}>Remove</button>
                  </td>
                </tr>
              ))}
              {data.instruments.length === 0 && <tr><td colSpan={6}>No instruments yet - add each analyzer the middleware connects.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {mapFor && <CodeMap apiBase={apiBase} instrument={mapFor} onClose={() => { setMapFor(null); reload(); }} setMessage={setMessage} setError={setError} />}
    </>
  );
}

function CodeMap({ apiBase, instrument, onClose, setMessage, setError }) {
  const [tests, setTests] = useState(null);
  const [search, setSearch] = useState('');
  const [onlyMapped, setOnlyMapped] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get(`${apiBase}/instruments/${instrument.id}/codes`).then((r) => setTests(r.data.tests)).catch((err) => setError(err.response?.data?.message || 'Failed to load codes'));
  }, [apiBase, instrument.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const setTestCode = (id, v) => setTests((ts) => ts.map((t) => (t.id === id ? { ...t, analyzerCode: v } : t)));
  const setParamCode = (tid, pid, v) => setTests((ts) => ts.map((t) => (t.id === tid ? { ...t, parameters: t.parameters.map((p) => (p.id === pid ? { ...p, analyzerCode: v } : p)) } : t)));

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (tests || []).filter((t) => (!q || `${t.testCode} ${t.testName} ${t.category || ''} ${t.parameters.map((p) => p.parameterName).join(' ')}`.toLowerCase().includes(q))
      && (!onlyMapped || t.analyzerCode || t.parameters.some((p) => p.analyzerCode)));
  }, [tests, search, onlyMapped]);

  async function save() {
    setBusy(true);
    try {
      const { data } = await api.put(`${apiBase}/instruments/${instrument.id}/codes`, {
        tests: tests.map((t) => ({ id: t.id, analyzerCode: t.analyzerCode })),
        parameters: tests.flatMap((t) => t.parameters.map((p) => ({ id: p.id, analyzerCode: p.analyzerCode }))),
      });
      setMessage(data.message);
      onClose();
    } catch (err) { setError(err.response?.data?.message || 'Failed to save codes'); } finally { setBusy(false); }
  }

  return (
    <div className="card">
      <div className="masters-row" style={{ alignItems: 'center' }}>
        <h4 style={{ margin: 0 }}>Code map - {instrument.name} (<code>{instrument.code}</code>)</h4>
        <input className="masters-search" placeholder="Search tests or parameters…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, fontWeight: 'normal', whiteSpace: 'nowrap' }}>
          <input type="checkbox" style={{ width: 16, height: 16 }} checked={onlyMapped} onChange={(e) => setOnlyMapped(e.target.checked)} />Only mapped
        </label>
        <button type="button" onClick={save} disabled={busy || !tests}>{busy ? 'Saving…' : 'Save codes'}</button>
        <button type="button" className="secondary" onClick={onClose}>Close</button>
      </div>
      <p className="cell-sub" style={{ margin: '6px 0 10px' }}>
        Enter the analyzer&apos;s own codes: the <strong>test (order) code</strong> it expects, and each <strong>parameter (result) code</strong> it sends back (e.g. HGB, WBC, PLT).
        Leave empty what this analyzer doesn&apos;t run. Tests listed are the ones this client bills.
      </p>
      {!tests ? <p className="cell-sub">Loading…</p> : (
        <div style={{ maxHeight: 560, overflowY: 'auto' }}>
          {shown.map((t) => (
            <div key={t.id} style={{ borderTop: '1px solid #e2e8f0', padding: '8px 0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <strong style={{ flex: '1 1 260px' }}>{t.testName} <span className="cell-sub">{t.testCode}{t.category ? ` · ${t.category}` : ''}</span></strong>
                <span className="cell-sub">Test code on analyzer</span>
                <input value={t.analyzerCode} onChange={(e) => setTestCode(t.id, e.target.value)} placeholder="e.g. CBC" style={{ width: 120 }} />
              </div>
              {t.parameters.length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '4px 14px', marginTop: 6, paddingLeft: 12 }}>
                  {t.parameters.map((p) => (
                    <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, fontWeight: 'normal', fontSize: 13 }}>
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={p.parameterName}>{p.parameterName}{p.unit ? <span className="cell-sub"> ({p.unit})</span> : null}</span>
                      <input value={p.analyzerCode} onChange={(e) => setParamCode(t.id, p.id, e.target.value)} placeholder="code" style={{ width: 80 }} />
                    </label>
                  ))}
                </div>
              )}
            </div>
          ))}
          {shown.length === 0 && <p className="cell-sub">No tests match.</p>}
        </div>
      )}
    </div>
  );
}

/* ---------------- Barcode labels ---------------- */
export function LabelsTab({ base: apiBase, data, reload, setMessage, setError }) {
  const [l, setL] = useState(data.labels);
  const [printers, setPrinters] = useState(null);
  const [busy, setBusy] = useState('');
  useEffect(() => setL(data.labels), [data.labels]);
  const set = (k, v) => setL((x) => ({ ...x, [k]: v }));

  async function findPrinters() {
    setBusy('printers');
    try { setPrinters(await listPrinters()); } catch (err) { setError(err.message); } finally { setBusy(''); }
  }
  async function save() {
    setBusy('save');
    try { await api.put(apiBase, { labels: l }); setMessage('Label settings saved.'); reload(); } catch (err) { setError(err.response?.data?.message || 'Failed to save'); } finally { setBusy(''); }
  }
  async function testPrint() {
    setBusy('test');
    const sample = {
      barcode: 'S1234567890', collectedAt: new Date().toISOString(),
      BillItem: { TestMaster: { testName: 'Complete Blood Picture (CBP)' }, Bill: { billNo: '00100001', Patient: { name: 'Test Patient', age: 35, ageUnit: 'Years', gender: 'Female', umr: 'UMR000001' } } },
    };
    try { await printLabels([sample], { ...l, enabled: true, labName: data.client.clientName }); setMessage(`Test label sent to ${l.printerName}.`); } catch (err) { setError(err.message); } finally { setBusy(''); }
  }

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <h4 style={{ margin: 0 }}>Barcode label printer (QZ Tray)</h4>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, fontWeight: 600 }}>
          <input type="checkbox" style={{ width: 18, height: 18 }} checked={!!l.enabled} onChange={(e) => set('enabled', e.target.checked)} />{l.enabled ? 'On' : 'Off'}
        </label>
      </div>
      <p className="cell-sub" style={{ margin: '6px 0 12px' }}>
        Labels print straight to the label printer at sample collection. Each collection PC needs <strong>QZ Tray</strong> (free, qz.io) installed and running;
        the first time, QZ Tray asks to allow this website - click Allow.
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
        <label style={{ flex: '1 1 240px' }}><span>Printer name (as on the collection PC)</span>
          <input value={l.printerName} onChange={(e) => set('printerName', e.target.value)} placeholder="ZDesigner GK420t" list="qz-printers" />
          <datalist id="qz-printers">{(printers || []).map((p) => <option key={p} value={p} />)}</datalist>
        </label>
        <button type="button" className="secondary" onClick={findPrinters} disabled={busy === 'printers'}>{busy === 'printers' ? 'Looking…' : 'Find printers on this PC'}</button>
        <label><span>Printer language</span>
          <select value={l.language} onChange={(e) => set('language', e.target.value)}><option value="ZPL">ZPL (Zebra &amp; compatible)</option><option value="TSPL">TSPL (TSC)</option></select>
        </label>
        <label><span>Width (mm)</span><input type="number" min="20" max="120" value={l.widthMm} onChange={(e) => set('widthMm', e.target.value)} style={{ width: 90 }} /></label>
        <label><span>Height (mm)</span><input type="number" min="10" max="100" value={l.heightMm} onChange={(e) => set('heightMm', e.target.value)} style={{ width: 90 }} /></label>
        <label><span>Printer DPI</span><select value={l.dpi} onChange={(e) => set('dpi', Number(e.target.value))}><option value={203}>203</option><option value={300}>300</option><option value={600}>600</option></select></label>
        <label><span>Copies</span><input type="number" min="1" max="5" value={l.copies} onChange={(e) => set('copies', e.target.value)} style={{ width: 70 }} /></label>
      </div>
      {printers && <p className="cell-sub">Printers found: {printers.length ? printers.join(', ') : 'none'}</p>}
      <div style={{ marginTop: 12 }}>
        <span className="field-label">Print on the label (barcode always)</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', marginTop: 4 }}>
          {Object.entries(FIELD_LABELS).map(([k, label]) => (
            <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, fontWeight: 'normal' }}>
              <input type="checkbox" style={{ width: 16, height: 16 }} checked={!!l.fields?.[k]} onChange={(e) => set('fields', { ...l.fields, [k]: e.target.checked })} />{label}
            </label>
          ))}
        </div>
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '12px 0 0', fontWeight: 'normal' }}>
        <input type="checkbox" style={{ width: 16, height: 16 }} checked={l.autoPrint !== false} onChange={(e) => set('autoPrint', e.target.checked)} />
        Print automatically when samples are collected (a &quot;Label&quot; button for reprints is always on the Laboratory screen)
      </label>
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button type="button" onClick={save} disabled={busy === 'save'}>{busy === 'save' ? 'Saving…' : 'Save Label Settings'}</button>
        <button type="button" className="secondary" onClick={testPrint} disabled={!l.printerName || busy === 'test'}>{busy === 'test' ? 'Printing…' : 'Test print (this PC)'}</button>
      </div>
    </div>
  );
}

/* ---------------- Log ---------------- */
export function LogTab({ base: apiBase }) {
  const [rows, setRows] = useState([]);
  const load = () => api.get(`${apiBase}/logs`).then((r) => setRows(r.data)).catch(() => {});
  useEffect(() => { load(); }, [apiBase]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h4 style={{ margin: 0 }}>Interface log (latest 150)</h4>
        <button type="button" className="secondary" style={{ padding: '2px 10px', fontSize: 12 }} onClick={load}>Refresh</button>
      </div>
      <div className="masters-table-wrap" style={{ marginTop: 8 }}>
        <table className="orders-table">
          <thead><tr><th>When</th><th>Direction</th><th>Instrument</th><th>Barcode</th><th>Status</th><th>Detail</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label="When" style={{ whiteSpace: 'nowrap' }}>{new Date(r.createdAt).toLocaleString('en-IN')}</td>
                <td data-label="Direction">{r.direction === 'ORDER_OUT' ? 'Order → analyzer' : 'Result ← analyzer'}</td>
                <td data-label="Instrument">{r.instrumentCode || '—'}</td>
                <td data-label="Barcode">{r.barcode || '—'}</td>
                <td data-label="Status"><span className="badge" style={LOG_STYLE[r.status]}>{r.status}</span></td>
                <td data-label="Detail" className="cell-sub" style={{ maxWidth: 420, overflowWrap: 'anywhere' }}>{r.detail}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6}>Nothing yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
