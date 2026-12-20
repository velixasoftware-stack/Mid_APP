import { useCallback, useEffect, useState } from 'react';
import api from '../../api/client';
import { ampm } from './common';

/**
 * Token Queue (radiology rooms): one card per modality. Call Next finishes the
 * token being served and calls the next waiting one; Skip a no-show and
 * Recall them later today. The TV Display shows the same.
 */
export default function TokenQueue() {
  const [data, setData] = useState(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api.get('/radiology/queue').then((r) => setData(r.data)).catch(() => {}), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  async function act(fn) {
    setBusy(true);
    try { const { data: r } = await fn(); setMsg(r.message || ''); await load(); } catch (err) { setMsg(err.response?.data?.message || 'Could not do that'); } finally { setBusy(false); }
  }
  const callNext = (modality) => act(() => api.post('/radiology/queue/call-next', { modality }));
  const action = (id, a) => act(() => api.post(`/radiology/orders/${id}/queue`, { action: a }));

  const mods = data?.modalities || [];
  const waiting = mods.reduce((s, m) => s + m.waiting.length, 0);
  const skipped = mods.reduce((s, m) => s + m.skipped.length, 0);
  const q = search.trim().toLowerCase();
  const shown = q ? mods.filter((m) => `${m.modality} ${m.room || ''} ${[m.serving, ...m.waiting, ...m.skipped].filter(Boolean).map((x) => x.patient).join(' ')}`.toLowerCase().includes(q)) : mods;

  return (
    <div className="tq-page">
      <div className="tq-head">
        <div className="tq-icon">🎫</div>
        <div>
          <h2>Token Queue</h2>
          <span className="cell-sub">Call next, skip a no-show, recall them back in later today</span>
        </div>
        <div className="tq-counts">
          <div className="w"><b>{waiting}</b><span>WAITING</span></div>
          <div className="s"><b>{skipped}</b><span>SKIPPED</span></div>
        </div>
        <input className="tq-search" placeholder="Search modality or patient…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {msg && <p className="cell-sub" style={{ margin: '0 0 10px' }}>{msg}</p>}
      <div className="tq-cards">
        {shown.map((m) => (
          <div key={m.modality} className="tq-card">
            <div className="tq-card-head">
              <strong>{m.modality}</strong>
              <span className={`tq-live${m.serving ? ' on' : ''}`}>● {m.serving ? 'IN' : 'OUT'}</span>
              <span className="cell-sub">{m.done} SEEN</span>
            </div>
            <div className="tq-room"><span>ROOM</span><b>{m.room || 'Unassigned'}</b></div>
            <div className="tq-now">
              <span>NOW SERVING</span>
              {m.serving ? (
                <div className="tq-now-row">
                  <b className="tq-num">#{m.serving.tokenNo}</b>
                  <div><strong>{m.serving.patient}</strong><div className="cell-sub">{m.serving.testName}</div></div>
                  <span className="tq-mini">
                    <button type="button" className="secondary" disabled={busy} onClick={() => action(m.serving.id, 'skip')}>Skip</button>
                    <button type="button" className="secondary" disabled={busy} onClick={() => action(m.serving.id, 'done')}>Done</button>
                  </span>
                </div>
              ) : <em>Nobody called yet</em>}
            </div>
            <div className="tq-next">
              <div>
                <span>NEXT</span>
                <b>{m.waiting[0] ? `#${m.waiting[0].tokenNo} — ${m.waiting[0].patient}` : 'Nobody waiting'}</b>
              </div>
              <button type="button" disabled={busy || m.waiting.length === 0} onClick={() => callNext(m.modality)}>CALL NEXT</button>
            </div>
            {m.waiting.length > 1 && (
              <div className="tq-list">
                <span>WAITING ({m.waiting.length})</span>
                {m.waiting.map((w) => (
                  <div key={w.id}><b>#{w.tokenNo}</b> {w.patient} <small>{ampm(w.slotTime)}</small>
                    <button type="button" className="link" disabled={busy} onClick={() => action(w.id, 'call')}>Call</button></div>
                ))}
              </div>
            )}
            {m.skipped.length > 0 && (
              <div className="tq-list skipped">
                <span>SKIPPED ({m.skipped.length})</span>
                {m.skipped.map((w) => (
                  <div key={w.id}><b>#{w.tokenNo}</b> {w.patient}
                    <button type="button" className="link" disabled={busy} onClick={() => action(w.id, 'recall')}>Recall</button></div>
                ))}
              </div>
            )}
          </div>
        ))}
        {data && shown.length === 0 && <div className="card cell-sub">No radiology tokens today.</div>}
      </div>
    </div>
  );
}
