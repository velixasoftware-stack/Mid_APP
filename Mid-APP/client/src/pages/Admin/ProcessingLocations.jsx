import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';

const COLLECTED = ''; // no row: processed where the sample is collected

/**
 * Multi-location labs: which location processes each test. After collection a
 * sample goes to its test's processing location - it waits in that location's
 * Barcode Received screen, then its lab screens.
 */
export default function ProcessingLocations() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all'); // all | unassigned | <locationId>
  const [selected, setSelected] = useState(() => new Set());
  const [bulkTo, setBulkTo] = useState(COLLECTED);
  const [busy, setBusy] = useState(false);

  async function load() {
    const { data: d } = await api.get('/client-admin/processing-locations');
    setData(d);
  }
  useEffect(() => { load().catch((e) => setError(e.response?.data?.message || 'Could not load the tests')); }, []);

  const locName = useMemo(() => new Map((data?.locations || []).map((l) => [l.id, l.name])), [data]);
  const q = search.trim().toLowerCase();
  const shown = useMemo(() => (data?.tests || []).filter((t) => {
    if (filter === 'unassigned' && t.locationId) return false;
    if (filter !== 'all' && filter !== 'unassigned' && String(t.locationId) !== filter) return false;
    return !q || [t.testCode, t.testName, t.category, t.sampleType].some((v) => (v || '').toLowerCase().includes(q));
  }), [data, filter, q]);
  const allShown = shown.length > 0 && shown.every((t) => selected.has(t.id));
  const counts = useMemo(() => {
    const c = new Map();
    for (const t of data?.tests || []) c.set(t.locationId || 0, (c.get(t.locationId || 0) || 0) + 1);
    return c;
  }, [data]);

  async function assign(testIds, locationId) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { data: r } = await api.put('/client-admin/processing-locations', { testIds, locationId: locationId || null });
      const where = locationId ? `processed at ${locName.get(Number(locationId))}` : 'processed where collected';
      setMessage(`${r.message} - ${where}.`);
      setData((d) => ({ ...d, tests: d.tests.map((t) => (testIds.includes(t.id) ? { ...t, locationId: locationId ? Number(locationId) : null } : t)) }));
      setSelected(new Set());
    } catch (e) {
      setError(e.response?.data?.message || 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return <div className="card">{error ? <p className="error-text">{error}</p> : 'Loading…'}</div>;
  }

  const fewLocations = data.locationCount < 2;

  return (
    <div>
      <div className="card">
        <h3 style={{ margin: 0 }}>Test Processing Locations</h3>
        <p className="cell-sub" style={{ margin: '4px 0 0' }}>
          Choose where each test is processed. After a sample is collected at any location, it goes straight to its test&apos;s
          processing location - it appears in that location&apos;s <strong>Barcode Received</strong> screen, and after receiving, in its
          Result Entry. Tests left on <em>Where collected</em> are processed at the location that collected them.
        </p>
        {fewLocations && (
          <p style={{ margin: '10px 0 0', color: '#92400e' }}>
            Your lab has only one location. Add your other locations first in <Link to="/app/locations">Locations</Link>.
          </p>
        )}
        {!fewLocations && data.locations.length === 0 && (
          <p style={{ margin: '10px 0 0', color: '#92400e' }}>
            No location can process tests yet. Set a location&apos;s type to <strong>Processing Location</strong> or <strong>Both</strong> in{' '}
            <Link to="/app/locations">Locations</Link>.
          </p>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
          <button type="button" className={filter === 'all' ? '' : 'secondary'} onClick={() => setFilter('all')}>
            All tests ({data.tests.length})
          </button>
          <button type="button" className={filter === 'unassigned' ? '' : 'secondary'} onClick={() => setFilter('unassigned')}>
            Where collected ({counts.get(0) || 0})
          </button>
          {data.locations.map((l) => (
            <button key={l.id} type="button" className={filter === String(l.id) ? '' : 'secondary'} onClick={() => setFilter(String(l.id))}>
              {l.name} ({counts.get(l.id) || 0})
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="masters-row" style={{ marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
          <input className="masters-search" placeholder="Search code, test, group, sample…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, fontWeight: 'normal', whiteSpace: 'nowrap' }}>
            <input type="checkbox" style={{ width: 16, height: 16 }} checked={allShown} disabled={!shown.length}
              onChange={() => setSelected((p) => { const n = new Set(p); shown.forEach((t) => (allShown ? n.delete(t.id) : n.add(t.id))); return n; })} />
            Select all shown
          </label>
          <span className="cell-sub" style={{ alignSelf: 'center' }}>{selected.size} selected →</span>
          <select value={bulkTo} onChange={(e) => setBulkTo(e.target.value)} style={{ width: 'auto' }} aria-label="Processing location for the selected tests">
            <option value={COLLECTED}>Where collected</option>
            {data.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          <button type="button" disabled={busy || selected.size === 0} onClick={() => assign([...selected], bulkTo)}>
            Apply to {selected.size || ''} test{selected.size === 1 ? '' : 's'}
          </button>
        </div>
        {error && <p className="error-text">{error}</p>}
        {message && <p style={{ color: '#166534', margin: '4px 0 8px' }}>{message}</p>}
        <div className="masters-table-wrap">
          <table className="orders-table">
            <thead>
              <tr><th style={{ width: 30 }} /><th>Code</th><th>Test</th><th>Group</th><th>Sample</th><th style={{ width: 240 }}>Processing location</th></tr>
            </thead>
            <tbody>
              {shown.map((t) => (
                <tr key={t.id}>
                  <td>
                    <input type="checkbox" style={{ width: 16, height: 16 }} checked={selected.has(t.id)}
                      onChange={() => setSelected((p) => { const n = new Set(p); if (n.has(t.id)) n.delete(t.id); else n.add(t.id); return n; })} />
                  </td>
                  <td data-label="Code">{t.testCode}</td>
                  <td data-label="Test"><strong>{t.testName}</strong></td>
                  <td data-label="Group">{t.category || '—'}</td>
                  <td data-label="Sample">{t.sampleType || '—'}</td>
                  <td data-label="Processing location">
                    <select value={t.locationId || COLLECTED} disabled={busy} onChange={(e) => assign([t.id], e.target.value)}
                      style={t.locationId ? { borderColor: '#2563eb', background: '#eff6ff', fontWeight: 600 } : undefined}>
                      <option value={COLLECTED}>Where collected</option>
                      {data.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr><td colSpan={6} className="cell-sub">{data.tests.length ? 'No test matches.' : 'This lab has no tests yet.'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
