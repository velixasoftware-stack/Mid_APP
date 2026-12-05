import { useEffect, useMemo, useState } from 'react';
import api from '../api/client';

/**
 * Picks tests from the central (Chief Admin) master and copies them, with
 * their parameters and ranges, into a lab's own Test Master. `base` is the
 * lab's masters path (/masters, or /admin/masters/labs/:id for Chief Admin).
 */
export default function CopyFromCentral({ base, onClose, onCopied }) {
  const [tests, setTests] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function load() {
    const { data } = await api.get(`${base}/central-tests`);
    setTests(data);
  }
  useEffect(() => { load().catch((e) => setError(e.response?.data?.message || 'Could not load the central master')); }, [base]);

  const q = search.trim().toLowerCase();
  const shown = useMemo(() => (tests || []).filter((t) => !q
    || [t.testCode, t.testName, t.category].some((v) => (v || '').toLowerCase().includes(q))), [tests, q]);
  const selectable = shown.filter((t) => !t.alreadyInLab);
  const allPicked = selectable.length > 0 && selectable.every((t) => picked.has(t.id));

  const toggle = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setPicked((s) => {
    const n = new Set(s);
    if (allPicked) selectable.forEach((t) => n.delete(t.id)); else selectable.forEach((t) => n.add(t.id));
    return n;
  });

  async function copy() {
    if (busy || picked.size === 0) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { data } = await api.post(`${base}/central-tests/copy`, { testIds: [...picked] });
      setMessage(`${data.message}. Set their prices in Masters & Pricing.`);
      setPicked(new Set());
      await load();
      onCopied?.();
    } catch (e) {
      setError(e.response?.data?.message || 'Could not copy the tests');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" style={{ width: 820, maxWidth: 'calc(100vw - 32px)', textAlign: 'left' }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>Copy tests from the Central Master</h2>
        <p className="cell-sub" style={{ marginTop: -6 }}>
          The tests are copied with their parameters, normal ranges and printed range text. The copies belong to this lab -
          change them freely; later changes to the central master don&apos;t affect them.
        </p>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', margin: '10px 0' }}>
          <input placeholder="Search code, name or group…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ flex: 1 }} />
          <span className="cell-sub">{picked.size} selected</span>
        </div>
        <div style={{ maxHeight: 380, overflow: 'auto', border: '1px solid #e2e8f0', borderRadius: 8 }}>
          <table>
            <thead>
              <tr>
                <th style={{ width: 34 }}><input type="checkbox" style={{ width: 'auto' }} checked={allPicked} onChange={toggleAll} disabled={!selectable.length} /></th>
                <th>Code</th><th>Test</th><th>Group</th><th>Parameters</th><th />
              </tr>
            </thead>
            <tbody>
              {tests === null && !error && <tr><td colSpan={6} className="cell-sub">Loading…</td></tr>}
              {shown.map((t) => (
                <tr key={t.id} style={t.alreadyInLab ? { opacity: 0.55 } : undefined}>
                  <td><input type="checkbox" style={{ width: 'auto' }} checked={picked.has(t.id)} disabled={t.alreadyInLab} onChange={() => toggle(t.id)} /></td>
                  <td>{t.testCode}</td>
                  <td><strong>{t.testName}</strong><div className="cell-sub">{t.sampleType}</div></td>
                  <td>{t.category || 'Uncategorized'}</td>
                  <td>{t.parameterCount}</td>
                  <td className="cell-sub">{t.alreadyInLab ? 'Already in lab' : ''}</td>
                </tr>
              ))}
              {tests && shown.length === 0 && (
                <tr><td colSpan={6} className="cell-sub">{tests.length ? 'No match.' : 'The central master has no tests yet.'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {error && <p className="error-text">{error}</p>}
        {message && <p style={{ color: '#166534' }}>{message}</p>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
          <button type="button" className="secondary" onClick={onClose}>Close</button>
          <button type="button" onClick={copy} disabled={busy || picked.size === 0}>{busy ? 'Copying…' : `Copy ${picked.size || ''} test${picked.size === 1 ? '' : 's'}`}</button>
        </div>
      </div>
    </div>
  );
}
