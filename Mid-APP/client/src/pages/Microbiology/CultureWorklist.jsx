import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/client';
import {
  STAGES, STAGE, GROWTH, useSummary, useCultureList, ListFilters, CultureTable, SpecimenHead, Progress, HistoryTable, Modal,
  CultureImages, StagePill, useMasters, useCan, when, elapsed, localInput,
} from './common';

const TABS = [
  ['PENDING', 'All pending'], ['RECEIVING', 'Receiving'], ['PROCESSING', 'Processing'], ['INCUBATION', 'Incubation'],
  ['IDENTIFICATION', 'Identification'], ['AST', 'AST'], ['VERIFICATION', 'Verification'], ['AUTHENTICATION', 'Authentication'], ['DONE', 'Released'],
];
const FALLBACK_MEDIA = ['Blood Agar', 'MacConkey Agar', 'CLED Agar', 'Chocolate Agar', 'Sabouraud Dextrose Agar', 'Mueller-Hinton Agar'];

/**
 * Microbiology - Culture Workflow: the step counts, the culture worklist and,
 * for the selected specimen, its progress, culture information and the next
 * action (inoculate, incubation, result entry, verification).
 */
export default function CultureWorklist({ openStep }) {
  const navigate = useNavigate();
  const can = useCan();
  const { counts, load: loadCounts } = useSummary();
  const list = useCultureList('PENDING');
  const [sel, setSel] = useState(null);
  const [d, setD] = useState(null);
  const [msg, setMsg] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const [proc, setProc] = useState(null); // the Processing form
  const [inc, setInc] = useState(null); // the Incubation form
  const [busy, setBusy] = useState(false);
  const masters = useMasters();
  const mediaList = masters.media.length ? masters.media.map((m) => m.name) : FALLBACK_MEDIA;

  async function loadDetail(id) {
    try { const { data } = await api.get(`/culture/samples/${id}`); setD(data); } catch { setD(null); }
  }
  useEffect(() => { setProc(null); setInc(null); if (sel) loadDetail(sel.id); else setD(null); }, [sel]);
  async function refresh() { await Promise.all([list.load(), loadCounts()]); if (sel) await loadDetail(sel.id); }

  function startProcessing() {
    const c = d.culture || {};
    setProc({
      media: c.processing?.media || [],
      inoculatedAt: localInput(c.processing?.inoculatedAt || new Date()),
      notes: c.processing?.notes || '',
      temperature: c.incubation?.temperature || d.defaults.temperature,
      period: c.incubation?.period || d.defaults.period,
      atmosphere: c.incubation?.atmosphere || d.defaults.atmosphere,
    });
  }
  async function saveProcessing() {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post(`/culture/samples/${d.id}/process`, {
        media: proc.media, inoculatedAt: new Date(proc.inoculatedAt).toISOString(), notes: proc.notes,
        incubation: { temperature: proc.temperature, period: proc.period, atmosphere: proc.atmosphere },
      });
      setMsg({ ok: true, text: data.message }); setProc(null); await refresh();
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); } finally { setBusy(false); }
  }
  async function saveIncubation(done) {
    setBusy(true); setMsg(null);
    try {
      const body = inc || {};
      const { data } = await api.post(`/culture/samples/${d.id}/incubation`, { ...body, done });
      setMsg({ ok: true, text: data.message }); setInc(null); await refresh();
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); } finally { setBusy(false); }
  }

  const c = d?.culture || {};
  const toggleMedia = (m) => setProc((p) => ({ ...p, media: p.media.includes(m) ? p.media.filter((x) => x !== m) : [...p.media, m] }));
  return (
    <div className="mb-page">
      <div className="mb-title"><h2>🧫 Microbiology – Culture Workflow</h2><span className="cell-sub">{new Date().toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}</span></div>
      <div className="mb-kpis">
        {STAGES.filter((s) => s.key !== 'AUTHENTICATION').map((s, i, arr) => {
          const n = s.key === 'VERIFICATION' ? (counts?.VERIFICATION ?? 0) + (counts?.AUTHENTICATION ?? 0) : counts?.[s.key];
          return (
            <button key={s.key} type="button" className={`mb-kpi${s.key === 'DONE' ? ' green' : ''}${list.stage === s.key ? ' on' : ''}`}
              onClick={() => { list.setStage(s.key); setSel(null); }}>
              <span className="mb-kpi-icon">{s.icon}</span>
              <span className="mb-kpi-text"><span>{s.short === 'Released' ? 'Report Release' : s.label}</span><b>{n ?? '–'}</b><small>{s.key === 'VERIFICATION' ? 'To verify / authenticate' : s.sub}</small></span>
              {i < arr.length - 1 && <span className="mb-kpi-arrow">›</span>}
            </button>
          );
        })}
      </div>
      <div className="mb-grid">
        <div className="card mb-list">
          <h3 className="mb-sec">📋 Specimen Worklist – Culture</h3>
          <div className="mb-chips">
            {TABS.map(([k, label]) => {
              const n = k === 'PENDING' ? (counts ? Object.entries(counts).filter(([x]) => x !== 'DONE').reduce((a, [, v]) => a + v, 0) : null) : counts?.[k];
              return <button key={k} type="button" className={list.stage === k ? 'on' : ''} onClick={() => { list.setStage(k); setSel(null); }}>{label}{n != null ? ` (${n})` : ''}</button>;
            })}
          </div>
          <ListFilters list={list} showDates={list.stage === 'DONE'} />
          <CultureTable list={list} selectedId={sel?.id} onSelect={setSel} empty={list.stage === 'DONE' ? 'No culture reports released on these dates.' : 'No cultures at this step.'} />
        </div>
        <div className="card mb-detail">
          {msg && <p className={msg.ok ? 'mb-ok' : 'error-text'}>{msg.text}</p>}
          {!d && <p className="cell-sub">Select a specimen on the left to see its culture details and move it to the next step.</p>}
          {d && (
            <>
              <div className="mb-detail-head">
                <h3 className="mb-sec">Specimen Details – {d.sid}</h3>
                <StagePill stage={d.stage} revoked={!!d.revoked} />
              </div>
              <SpecimenHead d={d} right={c.images?.[0] ? <a href={c.images[0]} target="_blank" rel="noreferrer" className="mb-plate"><img src={c.images[0]} alt="Culture plate" /></a> : null} />
              {d.critical && <div className="mb-critical">⚠ <b>Critical result</b> – {d.critical}</div>}
              {d.revoked && <div className="mb-warn">Report revoked {when(d.revoked.at)} – {d.revoked.reason}. Correct it and authenticate again.</div>}
              <h4 className="mb-sec">Culture Workflow Progress</h4>
              <Progress d={d} />
              <div className="mb-two">
                <div className="mb-box">
                  <h4>🧪 Culture Information</h4>
                  <dl className="mb-dl">
                    <dt>Media Used</dt><dd>{c.processing?.media?.join(', ') || '—'}</dd>
                    <dt>Inoculation Time</dt><dd>{when(c.processing?.inoculatedAt)}</dd>
                    <dt>Incubation Temp.</dt><dd>{c.incubation?.temperature || '—'}</dd>
                    <dt>Incubation Period</dt><dd>{c.incubation?.period || '—'}{c.incubation?.atmosphere ? ` · ${c.incubation.atmosphere}` : ''}</dd>
                    <dt>Culture Result</dt><dd>{GROWTH[c.growth] || '—'}{d.organisms?.length ? ` · ${d.organisms.join(', ')}` : ''}</dd>
                    <dt>Current Status</dt><dd><b>{STAGE[d.stage]?.label}{d.stage === 'INCUBATION' && c.incubation?.startedAt ? ` (${elapsed(c.incubation.startedAt)})` : ''}</b>{d.waiting ? ` · ${d.waiting}` : ''}</dd>
                  </dl>
                </div>
                <div className="mb-box">
                  <h4>📝 Remarks</h4>
                  <p className="mb-pre">{[c.processing?.notes, c.incubation?.notes].filter(Boolean).join('\n') || <span className="cell-sub">No remarks.</span>}</p>
                  <CultureImages d={d} onChange={() => loadDetail(d.id)} editable={d.stage !== 'DONE' && d.stage !== 'RECEIVING'} />
                </div>
              </div>

              {proc && (
                <div className="mb-form">
                  <h4>🧫 Culture Processing – inoculation</h4>
                  <div className="mb-media">
                    {[...new Set([...mediaList, ...proc.media])].map((m) => (
                      <label key={m} className={proc.media.includes(m) ? 'on' : ''}><input type="checkbox" checked={proc.media.includes(m)} onChange={() => toggleMedia(m)} />{m}</label>
                    ))}
                  </div>
                  <div className="mb-fields">
                    <label><span>Inoculation time</span><input type="datetime-local" value={proc.inoculatedAt} max={localInput()} onChange={(e) => setProc({ ...proc, inoculatedAt: e.target.value })} /></label>
                    <label><span>Incubation temp.</span><input value={proc.temperature} onChange={(e) => setProc({ ...proc, temperature: e.target.value })} /></label>
                    <label><span>Incubation period</span>
                      <select value={proc.period} onChange={(e) => setProc({ ...proc, period: e.target.value })}>
                        {[...new Set(['18 - 24 Hours', '24 - 48 Hours', '48 - 72 Hours', 'Up to 5 Days', 'Up to 7 Days', proc.period])].map((x) => <option key={x}>{x}</option>)}
                      </select>
                    </label>
                    <label><span>Atmosphere</span>
                      <select value={proc.atmosphere} onChange={(e) => setProc({ ...proc, atmosphere: e.target.value })}>
                        {['Aerobic', '5% CO2', 'Anaerobic', 'Microaerophilic'].map((x) => <option key={x}>{x}</option>)}
                      </select>
                    </label>
                  </div>
                  <label className="mb-full"><span>Remarks</span><textarea rows={2} value={proc.notes} onChange={(e) => setProc({ ...proc, notes: e.target.value })} placeholder="e.g. Culture inoculated and kept for incubation. To be reviewed for growth tomorrow." /></label>
                  <div className="mb-actions">
                    <button type="button" className="secondary" onClick={() => setProc(null)}>Cancel</button>
                    <button type="button" disabled={busy || !proc.media.length} onClick={saveProcessing}>{d.stage === 'PROCESSING' ? '✓ Inoculate & start incubation' : 'Save'}</button>
                  </div>
                </div>
              )}

              {inc && (
                <div className="mb-form">
                  <h4>🌡️ Incubation</h4>
                  <div className="mb-fields">
                    <label><span>Temperature</span><input value={inc.temperature} onChange={(e) => setInc({ ...inc, temperature: e.target.value })} /></label>
                    <label><span>Period</span><input value={inc.period} onChange={(e) => setInc({ ...inc, period: e.target.value })} /></label>
                    <label><span>Atmosphere</span><input value={inc.atmosphere} onChange={(e) => setInc({ ...inc, atmosphere: e.target.value })} /></label>
                  </div>
                  <label className="mb-full"><span>Remarks</span><textarea rows={2} value={inc.notes} onChange={(e) => setInc({ ...inc, notes: e.target.value })} placeholder="e.g. Re-incubated for another 24 hours" /></label>
                  <div className="mb-actions">
                    <button type="button" className="secondary" onClick={() => setInc(null)}>Cancel</button>
                    <button type="button" disabled={busy} onClick={() => saveIncubation(false)}>Save</button>
                  </div>
                </div>
              )}

              <div className="mb-actions mb-bottom">
                <button type="button" className="secondary" onClick={() => setShowHistory(true)}>⟲ View History</button>
                {d.stage === 'RECEIVING' && <span className="mb-hint">{d.waiting || 'Not received yet'} – it comes here once it is received in Sample Receiving.</span>}
                {d.stage === 'PROCESSING' && can('mb-worklist') && !proc && <button type="button" onClick={startProcessing}>🧫 Process &amp; Inoculate</button>}
                {d.stage === 'INCUBATION' && can('mb-worklist') && !proc && !inc && (
                  <>
                    <button type="button" className="secondary" onClick={startProcessing}>Edit processing</button>
                    <button type="button" className="secondary" onClick={() => setInc({ temperature: c.incubation?.temperature || '', period: c.incubation?.period || '', atmosphere: c.incubation?.atmosphere || '', notes: c.incubation?.notes || '' })}>Edit incubation</button>
                    <button type="button" disabled={busy} onClick={() => saveIncubation(true)}>✓ Incubation complete</button>
                  </>
                )}
                {['INCUBATION', 'IDENTIFICATION', 'AST'].includes(d.stage) && can('mb-result') && <button type="button" onClick={() => openStep('RESULT', d.id)}>✎ Add Result</button>}
                {['VERIFICATION', 'AUTHENTICATION'].includes(d.stage) && (can('mb-verify') || can('mb-authenticate')) && <button type="button" onClick={() => openStep('VERIFY', d.id)}>✓ {d.stage === 'VERIFICATION' ? 'Verify' : 'Authenticate'}</button>}
                {d.stage === 'DONE' && (
                  <>
                    <span className="mb-hint">Released {when(d.releasedAt)} – print the report from Orders.</span>
                    <button type="button" onClick={() => navigate('/app/orders')}>Go to Orders</button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {showHistory && d && <Modal title={`History – ${d.sid}`} onClose={() => setShowHistory(false)} wide><HistoryTable history={d.culture?.history} /></Modal>}
    </div>
  );
}
