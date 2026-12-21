import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../api/client';

/**
 * TV Display for the waiting area: each radiology room's token being served
 * and the next one. Refreshes every few seconds; a newly called token flashes
 * and is announced (voice can be switched off). Full screen for the TV.
 */
export default function TokenDisplay() {
  const [data, setData] = useState(null);
  const [now, setNow] = useState(new Date());
  const [voice, setVoice] = useState(() => localStorage.getItem('vl_tv_voice') !== '0');
  const [flash, setFlash] = useState({});
  const last = useRef({});
  const box = useRef(null);

  const load = useCallback(() => api.get('/radiology/queue').then((r) => {
    const mods = r.data.modalities || [];
    const changed = {};
    for (const m of mods) {
      const key = m.modality;
      const tok = m.serving ? `${m.serving.id}-${m.serving.calledAt}` : '';
      if (tok && last.current[key] !== undefined && last.current[key] !== tok) {
        changed[key] = true;
        if (voice && window.speechSynthesis) {
          const u = new SpeechSynthesisUtterance(`Token number ${m.serving.tokenNo}, please come to ${m.room || m.modality}`);
          u.lang = 'en-IN'; u.rate = 0.9;
          window.speechSynthesis.speak(u);
        }
      }
      last.current[key] = tok;
    }
    if (Object.keys(changed).length) { setFlash(changed); setTimeout(() => setFlash({}), 6000); }
    setData(r.data);
  }).catch(() => {}), [voice]);

  useEffect(() => {
    load();
    // Refreshes only while this tab is on screen (a hidden tab sends no requests).
    const t = setInterval(() => { if (!document.hidden) load(); }, 4000);
    const onShow = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', onShow);
    const c = setInterval(() => setNow(new Date()), 1000);
    return () => { clearInterval(t); clearInterval(c); document.removeEventListener('visibilitychange', onShow); };
  }, [load]);

  const full = () => {
    const el = box.current;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else el?.requestFullscreen?.();
  };
  const mods = data?.modalities || [];
  return (
    <div className="tv" ref={box}>
      <div className="tv-head">
        <h1><span className="tv-dot" />Token Display</h1>
        <div className="tv-right">
          <span>{now.toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' })} · {now.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</span>
          <button type="button" onClick={() => { const v = !voice; setVoice(v); localStorage.setItem('vl_tv_voice', v ? '1' : '0'); }}>{voice ? '🔊 Voice on' : '🔇 Voice off'}</button>
          <button type="button" onClick={full}>⛶ Full screen</button>
        </div>
      </div>
      <div className="tv-cards">
        {mods.map((m) => (
          <div key={m.modality} className={`tv-card${flash[m.modality] ? ' flash' : ''}`}>
            <div className="tv-card-head">
              <strong>{m.modality}{m.room ? ` · ${m.room}` : ''}</strong>
              <span className={m.serving ? 'in' : ''}>● {m.serving ? 'IN' : 'OUT'}</span>
            </div>
            <div className="tv-now">
              <span>TOKEN — NOW SERVING</span>
              {m.serving ? (
                <>
                  <b className="tv-num">{m.serving.tokenNo}</b>
                  <div className="tv-name">{m.serving.patient}</div>
                </>
              ) : (
                <>
                  <b className="tv-num tv-empty">—</b>
                  <div className="tv-name tv-wait">Waiting to begin</div>
                </>
              )}
            </div>
            <div className="tv-next">
              <span>NEXT TOKEN</span>
              {m.waiting[0] ? <div><b>{m.waiting[0].tokenNo}</b> {m.waiting[0].patient}</div> : <div className="tv-wait">—</div>}
            </div>
          </div>
        ))}
        {data && mods.length === 0 && <div className="tv-wait" style={{ fontSize: 22 }}>No radiology tokens today.</div>}
      </div>
    </div>
  );
}
