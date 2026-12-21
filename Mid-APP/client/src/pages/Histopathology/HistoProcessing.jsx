import { useEffect, useMemo, useState } from 'react';
import api from '../../api/client';
import {
  STAINS, useCaseList, ListFilters, CaseTable, CaseHead, LifeCycle, StagePill, CaseFiles, HistoryTable, Modal, useCan, when, who,
} from './common';

const TABS = [
  ['PROCESSING', 'Processing', '⚗️'], ['EMBEDDING', 'Embedding', '🧊'], ['MICROTOMY', 'Microtomy', '🔬'], ['STAINING', 'Staining & Slide QC', '🎨'],
];
const KEY = { PROCESSING: 'processing', EMBEDDING: 'embedding', MICROTOMY: 'microtomy', STAINING: 'staining' };
const NEXT = { PROCESSING: 'Embedding', EMBEDDING: 'Microtomy', MICROTOMY: 'Staining', STAINING: 'Slide Review' };
const nowHM = () => new Date().toTimeString().slice(0, 5);

function blank(step, saved = {}) {
  if (step === 'PROCESSING') return { processor: saved.processor || '', batch: saved.batch || '', program: saved.program || 'Routine overnight', start: saved.start || nowHM(), end: saved.end || '', notes: saved.notes || '' };
  if (step === 'EMBEDDING') return { orientation: saved.orientation || '', notes: saved.notes || '' };
  if (step === 'MICROTOMY') return { thickness: saved.thickness || '4', slides: saved.slides || '', notes: saved.notes || '' };
  return { stains: saved.stains?.length ? saved.stains : ['H&E'], qc: !!saved.qc, notes: saved.notes || '' };
}

/** The form of one bench step (used for one case and for a batch). */
function StepFields({ step, f, setF, disabled = false }) {
  const field = (k, label, props = {}) => <label><span>{label}</span><input disabled={disabled} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} /></label>;
  return (
    <>
      <div className="mb-fields">
        {step === 'PROCESSING' && (
          <>
            {field('processor', 'Tissue Processor', { placeholder: 'e.g. Leica TP1020' })}
            {field('batch', 'Batch / Run No.', { placeholder: 'e.g. B-24' })}
            {field('program', 'Program')}
            {field('start', 'Start time *', { type: 'time' })}
            {field('end', 'End time', { type: 'time' })}
          </>
        )}
        {step === 'EMBEDDING' && field('orientation', 'Orientation', { placeholder: 'e.g. On edge / Flat' })}
        {step === 'MICROTOMY' && (
          <>
            {field('thickness', 'Section thickness (µm)')}
            {field('slides', 'Slides cut *', { type: 'number', min: 1, max: 200 })}
          </>
        )}
      </div>
      {step === 'STAINING' && (
        <>
          <div className="mb-media">
            {[...new Set([...STAINS, ...f.stains])].map((s) => (
              <label key={s} className={f.stains.includes(s) ? 'on' : ''}>
                <input type="checkbox" disabled={disabled} checked={f.stains.includes(s)} onChange={() => setF({ ...f, stains: f.stains.includes(s) ? f.stains.filter((x) => x !== s) : [...f.stains, s] })} />{s}
              </label>
            ))}
          </div>
          <label className="mb-check"><input type="checkbox" disabled={disabled} checked={f.qc} onChange={(e) => setF({ ...f, qc: e.target.checked })} /> Slide QC passed (staining quality, labelling, coverslip) *</label>
        </>
      )}
      <label className="mb-full"><span>Remarks</span><textarea rows={2} disabled={disabled} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
    </>
  );
}

/**
 * Histopathology - Tissue Processing & Slide Workflow: the bench steps
 * (processing, embedding, microtomy, staining with slide QC), one case at a
 * time or a ticked batch at once.
 */
export default function HistoProcessing({ initialId }) {
  const can = useCan();
  const editable = can('hp-processing');
  const list = useCaseList('BENCH');
  const [step, setStep] = useState('PROCESSING');
  const [sel, setSel] = useState(initialId ? { id: initialId } : null);
  const [d, setD] = useState(null);
  const [f, setF] = useState(null);
  const [ticked, setTicked] = useState(new Set());
  const [batch, setBatch] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [back, setBack] = useState(null);

  const counts = useMemo(() => Object.fromEntries(TABS.map(([k]) => [k, list.rows.filter((r) => r.stage === k).length])), [list.rows]);
  const rows = useMemo(() => list.shown.filter((r) => r.stage === step), [list.shown, step]);

  async function loadDetail(id) {
    try {
      const { data } = await api.get(`/histo/cases/${id}`);
      setD(data);
      if (TABS.some(([k]) => k === data.stage)) { setStep(data.stage); setF(blank(data.stage, data.histo[KEY[data.stage]] || {})); } else setF(null);
      setBack(null);
    } catch { setD(null); }
  }
  useEffect(() => { setMsg(null); if (sel) loadDetail(sel.id); else setD(null); }, [sel]);
  useEffect(() => { setTicked(new Set()); setBatch(null); }, [step]);

  async function save(action) {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post(`/histo/cases/${d.id}/bench`, { step: d.stage, data: f, action });
      setMsg({ ok: true, text: data.message });
      await list.load();
      if (action === 'complete') setSel(null); else await loadDetail(d.id);
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); } finally { setBusy(false); }
  }
  async function completeBatch() {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post('/histo/bench/complete', { step, ids: [...ticked], data: batch });
      setMsg({ ok: !data.failed?.length, text: `${data.message}${data.failed?.length ? `: ${data.failed.join('; ')}` : ''}` });
      setBatch(null); setTicked(new Set()); setSel(null); await list.load();
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); } finally { setBusy(false); }
  }
  async function sendBack() {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post(`/histo/cases/${d.id}/send-back`, back);
      setMsg({ ok: true, text: data.message }); setSel(null); await list.load();
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not send back' }); } finally { setBusy(false); }
  }

  const check = editable ? {
    ids: ticked,
    toggle: (id) => setTicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }),
    all: (on) => setTicked(on ? new Set(rows.map((r) => r.id)) : new Set()),
  } : null;
  const h = d?.histo || {};
  const backTo = { EMBEDDING: ['PROCESSING'], MICROTOMY: ['EMBEDDING', 'PROCESSING'], STAINING: ['MICROTOMY', 'EMBEDDING'] }[d?.stage] || [];
  return (
    <div className="mb-page">
      <div className="mb-title"><h2>⚗️ Histopathology – Tissue Processing &amp; Slide Workflow</h2></div>
      <div className="hp-tabs" role="tablist">
        {TABS.map(([k, label, icon]) => (
          <button key={k} type="button" role="tab" aria-selected={step === k} className={step === k ? 'on' : ''} onClick={() => { setStep(k); setSel(null); }}>
            <span>{icon}</span>{label}<b>{counts[k]}</b>
          </button>
        ))}
      </div>
      <div className="mb-grid mb-grid-narrow">
        <div className="card mb-list">
          <h3 className="mb-sec">📋 {TABS.find(([k]) => k === step)[1]} queue ({rows.length})</h3>
          <ListFilters list={list} />
          <CaseTable list={list} rows={rows} selectedId={sel?.id} onSelect={setSel} columns="short" check={check} empty="No cases at this step." />
          {editable && ticked.size > 0 && !batch && (
            <div className="mb-actions"><button type="button" onClick={() => setBatch(blank(step))}>✓ Complete {TABS.find(([k]) => k === step)[1]} for {ticked.size} case(s)</button></div>
          )}
        </div>
        <div className="card mb-detail">
          {msg && <p className={msg.ok ? 'mb-ok' : 'error-text'}>{msg.text}</p>}
          {batch && (
            <div className="mb-form">
              <h4>Batch – {TABS.find(([k]) => k === step)[1]} for {ticked.size} case(s)</h4>
              <StepFields step={step} f={batch} setF={setBatch} />
              <div className="mb-actions">
                <button type="button" className="secondary" onClick={() => setBatch(null)}>Cancel</button>
                <button type="button" disabled={busy} onClick={completeBatch}>✓ Complete &amp; move to {NEXT[step]}</button>
              </div>
            </div>
          )}
          {!d && !batch && <p className="cell-sub">Select a case to record this step - or tick several cases to complete a batch together.</p>}
          {d && !batch && (
            <>
              <div className="mb-detail-head">
                <h3 className="mb-sec">Case {d.accessionNo || d.sid}</h3>
                <StagePill stage={d.stage} />
              </div>
              <CaseHead d={d} />
              <LifeCycle stage={d.stage} />
              <div className="mb-two">
                <div className="mb-box">
                  <h4>🔪 Gross &amp; Blocks</h4>
                  <p className="mb-pre">{h.gross?.description || '—'}</p>
                  <table className="mb-mini-table">
                    <thead><tr><th>Block</th><th>Tissue</th><th>Pieces</th></tr></thead>
                    <tbody>{(h.gross?.blocks || []).map((b) => <tr key={b.id}><td><b>{b.id}</b></td><td>{b.tissue || '—'}</td><td>{b.pieces ?? '—'}</td></tr>)}</tbody>
                  </table>
                </div>
                <div className="mb-box">
                  <h4>🧪 Bench record</h4>
                  <dl className="mb-dl">
                    <dt>Processing</dt><dd>{h.processing?.at ? `${[h.processing.processor, h.processing.batch, h.processing.program].filter(Boolean).join(' · ') || 'Done'} · ${who(h.processing.by)} ${when(h.processing.at)}` : '—'}</dd>
                    <dt>Embedding</dt><dd>{h.embedding?.at ? `${h.embedding.orientation || 'Done'} · ${who(h.embedding.by)} ${when(h.embedding.at)}` : '—'}</dd>
                    <dt>Microtomy</dt><dd>{h.microtomy?.at ? `${h.microtomy.slides} slide(s) @ ${h.microtomy.thickness || '–'} µm · ${who(h.microtomy.by)}` : '—'}</dd>
                    <dt>Staining</dt><dd>{h.staining?.at ? `${h.staining.stains.join(', ')} · QC ✓ · ${who(h.staining.by)}` : '—'}</dd>
                  </dl>
                </div>
              </div>
              {f && (
                <div className="mb-form">
                  <h4>{TABS.find(([k]) => k === d.stage)?.[2]} {TABS.find(([k]) => k === d.stage)?.[1]}</h4>
                  <StepFields step={d.stage} f={f} setF={setF} disabled={!editable} />
                  {d.stage === 'STAINING' && (
                    <>
                      <h4 style={{ marginTop: 10 }}>🖼 Slide images (optional)</h4>
                      <CaseFiles d={d} kind="slide" label="Slide image" editable={editable} onChange={() => loadDetail(d.id)} />
                    </>
                  )}
                </div>
              )}
              {back && (
                <div className="mb-form">
                  <h4>↩ Send back</h4>
                  <div className="mb-fields">
                    <label><span>Back to</span><select value={back.to} onChange={(e) => setBack({ ...back, to: e.target.value })}>{backTo.map((k) => <option key={k} value={k}>{TABS.find(([x]) => x === k)[1]}</option>)}</select></label>
                    <label className="mb-span3"><span>Reason *</span><input maxLength={300} value={back.reason} onChange={(e) => setBack({ ...back, reason: e.target.value })} placeholder="e.g. Block needs re-embedding" /></label>
                  </div>
                  <div className="mb-actions">
                    <button type="button" className="secondary" onClick={() => setBack(null)}>Cancel</button>
                    <button type="button" disabled={busy || !back.reason.trim()} onClick={sendBack}>↩ Send Back</button>
                  </div>
                </div>
              )}
              <div className="mb-actions mb-bottom">
                <button type="button" className="secondary" onClick={() => setShowHistory(true)}>⟲ View History</button>
                <span className="mb-spacer" />
                {editable && f && !back && backTo.length > 0 && <button type="button" className="secondary" onClick={() => setBack({ to: backTo[0], reason: '' })}>↩ Send Back</button>}
                {editable && f && <button type="button" className="secondary" disabled={busy} onClick={() => save('save')}>💾 Save</button>}
                {editable && f && <button type="button" disabled={busy} onClick={() => save('complete')}>✓ Complete → {NEXT[d.stage]}</button>}
                {!f && <span className="mb-hint">This case is at {d.stageLabel} now.</span>}
              </div>
            </>
          )}
        </div>
      </div>
      {showHistory && d && <Modal title={`History – ${d.accessionNo || d.sid}`} onClose={() => setShowHistory(false)} wide><HistoryTable history={h.history} /></Modal>}
    </div>
  );
}
