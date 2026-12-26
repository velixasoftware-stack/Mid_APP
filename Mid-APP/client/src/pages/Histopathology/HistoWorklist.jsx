import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/client';
import {
  LABEL, BENCH, useSummary, useCaseList, ListFilters, CaseTable, CaseHead, LifeCycle, StagePill, HistoryTable, Modal, useCan, when, who, dueText, printLabels,
  PathologistPicker, SPECIMEN_TYPES, FIXATIONS,
} from './common';

const CHIPS = [
  ['PENDING', 'All pending'], ['WAITING', 'Awaiting specimen'], ['ACCESSION', 'Accessioning'], ['GROSSING', 'Grossing'], ['BENCH', 'Processing & Slides'],
  ['REVIEW', 'Slide Review'], ['VERIFICATION', 'Verification'], ['AUTHENTICATION', 'Authentication'], ['DONE', 'Delivered'],
];
const IN_PROGRESS = ['ACCESSION', 'GROSSING', ...BENCH, 'REVIEW'];
// Which tab works a case at each step.
export const TAB_OF = {
  ACCESSION: 'ACCESSION', GROSSING: 'ACCESSION', PROCESSING: 'PROCESSING', EMBEDDING: 'PROCESSING', MICROTOMY: 'PROCESSING', STAINING: 'PROCESSING',
  REVIEW: 'REPORT', VERIFICATION: 'REPORT', AUTHENTICATION: 'REPORT',
};
const ACTION = {
  WAITING: 'Collect / receive the specimen', ACCESSION: 'Accession the specimen', GROSSING: 'Gross examination & blocks', PROCESSING: 'Tissue processing',
  EMBEDDING: 'Embedding', MICROTOMY: 'Section cutting (microtomy)', STAINING: 'Staining & slide QC', REVIEW: 'Slide review & report',
  VERIFICATION: 'Verify the report', AUTHENTICATION: 'Authenticate & release', DONE: 'Print from Orders',
};
const SCREEN_OF = { ACCESSION: 'hp-accession', PROCESSING: 'hp-processing', REPORT: 'hp-report' };

/**
 * Histopathology - Case Worklist: the counts, the life cycle with cases at
 * each step, the case list and, for the selected case, its details and
 * pending actions (each opens the screen that does it).
 */
export default function HistoWorklist({ openStep }) {
  const navigate = useNavigate();
  const can = useCan();
  const { counts, load: loadCounts } = useSummary();
  const list = useCaseList('PENDING');
  const [sel, setSel] = useState(null);
  const [d, setD] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const [assign, setAssign] = useState(null); // { name, id } while choosing
  const [spec, setSpec] = useState(null); // specimen details being edited
  const [msg, setMsg] = useState(null);

  async function loadDetail(id) {
    try { const { data } = await api.get(`/histo/cases/${id}`); setD(data); } catch { setD(null); }
  }
  useEffect(() => { setAssign(null); setSpec(null); setMsg(null); if (sel) loadDetail(sel.id); else setD(null); }, [sel]);

  const kpi = useMemo(() => {
    if (!counts) return null;
    const pending = Object.entries(counts).filter(([k]) => k !== 'DONE').reduce((a, [, v]) => a + v, 0);
    return {
      total: pending + (counts.DONE || 0),
      progress: IN_PROGRESS.reduce((a, k) => a + (counts[k] || 0), 0),
      verify: counts.VERIFICATION || 0,
      auth: counts.AUTHENTICATION || 0,
      done: counts.DONE || 0,
      pending,
    };
  }, [counts]);
  const pick = (stage) => { list.setStage(stage); setSel(null); };

  async function saveAssign() {
    try {
      const { data } = await api.put(`/histo/cases/${d.id}/assign`, assign.id ? { pathologistId: assign.id } : { assignedTo: assign.name });
      setMsg({ ok: true, text: data.message }); setAssign(null); await Promise.all([loadDetail(d.id), list.load()]);
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); }
  }

  function editSpec() {
    const a = h.accession || {};
    setSpec({
      specimenType: a.specimenType || '', site: a.site || '', description: a.description || '', fixation: a.fixation || '', fixationDuration: a.fixationDuration || '',
      provisionalDiagnosis: a.provisionalDiagnosis || '', clinicalHistory: a.clinicalHistory || d.clinicalNotes || '',
    });
  }
  async function saveSpec() {
    try {
      const { data } = await api.put(`/histo/cases/${d.id}/specimen`, spec);
      setMsg({ ok: true, text: data.message }); setSpec(null); await Promise.all([loadDetail(d.id), list.load()]);
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); }
  }
  const canSpec = d && d.stage !== 'DONE' && d.stage !== 'WAITING' && (can('hp-worklist') || can('hp-accession'));

  const h = d?.histo || {};
  const tab = d ? TAB_OF[d.stage] : null;
  const due = d ? dueText(d.dueAt) : null;
  const cards = [
    ['Total Cases', kpi?.total, 'Pending + delivered today', 'PENDING', ''],
    ['In Progress', kpi?.progress, 'Accessioning to slide review', 'PENDING', 'blue'],
    ['Pending Verification', kpi?.verify, 'Reports to verify', 'VERIFICATION', 'amber'],
    ['Pending Authentication', kpi?.auth, 'To authenticate & release', 'AUTHENTICATION', 'violet'],
    ['Ready for Delivery', kpi?.done, 'Released today - print from Orders', 'DONE', 'green'],
  ];
  return (
    <div className="mb-page">
      <div className="mb-title">
        <h2>🔬 Histopathology – Case Worklist</h2>
        <span className="cell-sub">{new Date().toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}</span>
      </div>
      <div className="hp-kpis">
        {cards.map(([label, n, sub, stage, tone]) => (
          <button key={label} type="button" className={`hp-kpi ${tone}${list.stage === stage && label !== 'In Progress' ? ' on' : ''}`} onClick={() => pick(stage)}>
            <span>{label}</span><b>{n ?? '–'}</b><small>{sub}</small>
          </button>
        ))}
      </div>
      <div className="card hp-cycle-card">
        <h3 className="mb-sec">Case Life Cycle</h3>
        <LifeCycle counts={counts || {}} active={list.stage} onPick={pick} />
      </div>
      <div className="mb-grid">
        <div className="card mb-list">
          <h3 className="mb-sec">📋 Cases</h3>
          <div className="mb-chips">
            {CHIPS.map(([k, label]) => {
              const n = !counts ? null : k === 'PENDING' ? kpi.pending : k === 'BENCH' ? BENCH.reduce((a, x) => a + (counts[x] || 0), 0) : counts[k];
              return <button key={k} type="button" className={list.stage === k ? 'on' : ''} onClick={() => pick(k)}>{label}{n != null ? ` (${n})` : ''}</button>;
            })}
          </div>
          <ListFilters list={list} showDates={list.stage === 'DONE'} />
          <CaseTable list={list} selectedId={sel?.id} onSelect={setSel} empty={list.stage === 'DONE' ? 'No reports released on these dates.' : 'No cases at this step.'} />
        </div>
        <div className="card mb-detail">
          {msg && <p className={msg.ok ? 'mb-ok' : 'error-text'}>{msg.text}</p>}
          {!d && <p className="cell-sub">Select a case on the left to see its details and pending actions.</p>}
          {d && (
            <>
              <div className="mb-detail-head">
                <h3 className="mb-sec">Case Details – {d.accessionNo || d.sid}</h3>
                <StagePill stage={d.stage} revoked={!!d.revoked} />
              </div>
              <CaseHead d={d} />
              {d.revoked && <div className="mb-warn">Report revoked {when(d.revoked.at)} – {d.revoked.reason}. Amend it and authenticate again.</div>}
              <h4 className="mb-sec">Progress</h4>
              <LifeCycle stage={d.stage} />
              <div className="mb-two">
                <div className="mb-box">
                  <div className="mb-box-head">
                    <h4>🧾 Specimen</h4>
                    {canSpec && !spec && <button type="button" className="secondary" style={{ padding: '2px 10px', fontSize: 12 }} onClick={editSpec}>✎ Edit</button>}
                  </div>
                  {spec ? (
                    <div className="hp-spec-form">
                      <label><span>Specimen Type</span>
                        <input list="hp-wl-spec-types" value={spec.specimenType} onChange={(e) => setSpec({ ...spec, specimenType: e.target.value })} placeholder="e.g. Core Biopsy" />
                        <datalist id="hp-wl-spec-types">{SPECIMEN_TYPES.map((x) => <option key={x} value={x} />)}</datalist>
                      </label>
                      <label><span>Site</span><input value={spec.site} onChange={(e) => setSpec({ ...spec, site: e.target.value })} placeholder="e.g. Breast, Left" /></label>
                      <label className="wide"><span>Description</span><input value={spec.description} onChange={(e) => setSpec({ ...spec, description: e.target.value })} placeholder="e.g. 3 linear cores in formalin" /></label>
                      <label><span>Fixation</span>
                        <select value={spec.fixation} onChange={(e) => setSpec({ ...spec, fixation: e.target.value })}>
                          <option value="">—</option>
                          {[...new Set([...FIXATIONS, spec.fixation])].filter(Boolean).map((x) => <option key={x}>{x}</option>)}
                        </select>
                      </label>
                      <label><span>Fixation Duration</span><input value={spec.fixationDuration} onChange={(e) => setSpec({ ...spec, fixationDuration: e.target.value })} placeholder="e.g. 8 hrs" /></label>
                      <label className="wide"><span>Provisional Diagnosis</span><input value={spec.provisionalDiagnosis} onChange={(e) => setSpec({ ...spec, provisionalDiagnosis: e.target.value })} /></label>
                      <label className="wide"><span>Clinical History</span><textarea rows={2} value={spec.clinicalHistory} onChange={(e) => setSpec({ ...spec, clinicalHistory: e.target.value })} /></label>
                      <div className="wide hp-picker-row">
                        <button type="button" onClick={saveSpec}>Save</button>
                        <button type="button" className="secondary" onClick={() => setSpec(null)}>Cancel</button>
                      </div>
                    </div>
                  ) : (
                  <dl className="mb-dl">
                    <dt>Specimen</dt><dd>{[h.accession?.specimenType, h.accession?.site].filter(Boolean).join(' – ') || '—'}</dd>
                    <dt>Description</dt><dd>{h.accession?.description || '—'}</dd>
                    <dt>Fixation</dt><dd>{[h.accession?.fixation, h.accession?.fixationDuration].filter(Boolean).join(', ') || '—'}</dd>
                    <dt>Provisional Dx</dt><dd>{h.accession?.provisionalDiagnosis || '—'}</dd>
                    <dt>Blocks / Slides</dt><dd>{d.blocks || 0} block(s) · {d.slides || 0} slide(s){d.stains?.length ? ` · ${d.stains.join(', ')}` : ''}</dd>
                    <dt>TAT</dt><dd>{due ? <span className={`hp-due${due.late ? ' late' : due.soon ? ' soon' : ''}`}>{due.text}</span> : (d.stage === 'DONE' ? `Released ${when(d.releasedAt)}` : '—')}</dd>
                  </dl>
                  )}
                </div>
                <div className="mb-box">
                  <h4>⏳ Pending Actions</h4>
                  <ul className="hp-pending">
                    <li className="now"><b>{ACTION[d.stage]}</b><span>{d.waiting || LABEL[d.stage]}</span></li>
                    {d.stage !== 'DONE' && d.stage !== 'WAITING' && !d.assignedTo && <li><b>Assign a pathologist</b><span>Not assigned</span></li>}
                  </ul>
                  <div className="hp-assign">
                    {assign == null ? (
                      <>
                        <span>Pathologist: <b>{d.assignedTo || '—'}</b></span>
                        {d.stage !== 'DONE' && (can('hp-worklist') || can('hp-accession') || can('hp-report')) && <button type="button" className="secondary" onClick={() => setAssign({ name: d.assignedTo || '', id: h.assignedPathologistId || null })}>{d.assignedTo ? 'Change' : 'Assign'}</button>}
                      </>
                    ) : (
                      <>
                        <PathologistPicker value={assign.name} pathologistId={assign.id} onChange={(name, id) => setAssign({ name, id })} />
                        <button type="button" onClick={saveAssign} disabled={!assign.name}>Save</button>
                        <button type="button" className="secondary" onClick={() => setAssign(null)}>Cancel</button>
                      </>
                    )}
                  </div>
                  <h4 style={{ marginTop: 10 }}>⟲ Recent activity</h4>
                  <ul className="hp-recent">
                    {[...(h.history || [])].reverse().slice(0, 4).map((x, i) => <li key={i}><b>{x.action}</b><span>{who(x.by)} · {when(x.at)}</span></li>)}
                    {!h.history?.length && <li className="cell-sub">Nothing yet.</li>}
                  </ul>
                </div>
              </div>
              <div className="mb-actions mb-bottom">
                <button type="button" className="secondary" onClick={() => setShowHistory(true)}>⟲ View History</button>
                {d.accessionNo && <button type="button" className="secondary" onClick={() => printLabels(d, h.gross?.blocks)}>🏷 Print Labels</button>}
                <span className="mb-spacer" />
                {d.stage === 'WAITING' && <span className="mb-hint">{d.waiting} – the case is ready for accessioning once the specimen is collected (and received, if sent from another center).</span>}
                {tab && can(SCREEN_OF[tab]) && <button type="button" onClick={() => openStep(tab, d.id)}>{ACTION[d.stage]} →</button>}
                {tab === 'REPORT' && !can('hp-report') && (can('hp-verify') || can('hp-authenticate')) && <button type="button" onClick={() => openStep('REPORT', d.id)}>{ACTION[d.stage]} →</button>}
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
      {showHistory && d && <Modal title={`History – ${d.accessionNo || d.sid}`} onClose={() => setShowHistory(false)} wide><HistoryTable history={h.history} /></Modal>}
    </div>
  );
}
