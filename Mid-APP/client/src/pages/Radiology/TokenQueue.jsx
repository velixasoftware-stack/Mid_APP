import { useCallback, useEffect, useState } from 'react';
import api from '../../api/client';
import { ampm, dateText } from './common';

/** An earlier day's token still waiting for its scan. */
const dayTag = (w) => (w.earlierDay ? <small className="tq-old">{dateText(w.slotDate).slice(0, 6)}</small> : null);

/**
 * Token Queue (radiology rooms): one card per modality. A token is on the
 * queue from billing until its Image Acquisition is completed. Call Next
 * calls the next waiting one; Skip a no-show and Recall them later. The TV
 * Display shows the same.
 */
export default function TokenQueue() {
  const [data, setData] = useState(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api.get('/radiology/queue').then((r) => setData(r.data)).catch(() => {}), []);
  useEffect(() => {
    load();
    // Refreshes only while this tab is on screen (a hidden tab sends no requests).
    const t = setInterval(() => { if (!document.hidden) load(); }, 8000);
    const onShow = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onShow); };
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
  const inRoom = mods.reduce((s, m) => s + (m.serving ? 1 : 0) + (m.inRoom || []).length, 0);
  const shown = q ? mods.filter((m) => `${m.modality} ${m.room || ''} ${[m.serving, ...(m.inRoom || []), ...m.waiting, ...m.skipped].filter(Boolean).map((x) => x.patient).join(' ')}`.toLowerCase().includes(q)) : mods;

  return (
    <div className="tq-page">
      <div className="tq-head">
        <div className="tq-icon">🎫</div>
        <div>
          <h2>Token Queue</h2>
          <span className="cell-sub">Every billed radiology token stays here until its Image Acquisition is completed</span>
        </div>
        <div className="tq-counts">
          <div className="w"><b>{waiting}</b><span>WAITING</span></div>
          <div className="i"><b>{inRoom}</b><span>CALLED</span></div>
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
              <span className="cell-sub">{m.done} SCANNED</span>
            </div>
            <div className="tq-room"><span>ROOM</span><b>{m.room || 'Unassigned'}</b></div>
            <div className="tq-now">
              <span>NOW SERVING</span>
              {m.serving ? (
                <div className="tq-now-row">
                  <b className="tq-num">#{m.serving.tokenNo}</b>
                  <div><strong>{m.serving.patient}</strong> {dayTag(m.serving)}<div className="cell-sub">{m.serving.testName} · scan pending</div></div>
                  <span className="tq-mini">
                    <button type="button" className="secondary" disabled={busy} title="Not here - move to Skipped" onClick={() => action(m.serving.id, 'skip')}>Skip</button>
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
            {(m.inRoom || []).length > 0 && (
              <div className="tq-list inroom">
                <span>CALLED - SCAN PENDING ({m.inRoom.length})</span>
                {m.inRoom.map((w) => (
                  <div key={w.id}><b>#{w.tokenNo}</b> {w.patient} {dayTag(w)} <small>{w.testName}</small>
                    <button type="button" className="link" disabled={busy} onClick={() => action(w.id, 'call')}>Call again</button>
                    <button type="button" className="link" disabled={busy} onClick={() => action(w.id, 'skip')}>Skip</button></div>
                ))}
              </div>
            )}
            {m.waiting.length > 0 && (
              <div className="tq-list">
                <span>WAITING ({m.waiting.length})</span>
                {m.waiting.map((w) => (
                  <div key={w.id}><b>#{w.tokenNo}</b> {w.patient} {dayTag(w)} <small>{ampm(w.slotTime)}</small>
                    <button type="button" className="link" disabled={busy} onClick={() => action(w.id, 'call')}>Call</button></div>
                ))}
              </div>
            )}
            {m.skipped.length > 0 && (
              <div className="tq-list skipped">
                <span>SKIPPED ({m.skipped.length})</span>
                {m.skipped.map((w) => (
                  <div key={w.id}><b>#{w.tokenNo}</b> {w.patient} {dayTag(w)}
                    <button type="button" className="link" disabled={busy} onClick={() => action(w.id, 'recall')}>Recall</button></div>
                ))}
              </div>
            )}
          </div>
        ))}
        {data && shown.length === 0 && <div className="card cell-sub">No radiology tokens waiting.</div>}
      </div>
    </div>
  );
}
