import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/client';
import LabReport from '../Lab/LabReport';
import RichEditor from '../../components/RichEditor';
import {
  useCaseList, ListFilters, CaseTable, CaseHead, StagePill, PathologistPicker, CaseFiles, HistoryTable, Modal, useCan, when, who,
} from './common';

const FILTERS = [['TODO', 'All to do'], ['REVIEW', 'To Report'], ['VERIFICATION', 'Pending Verification'], ['AUTHENTICATION', 'Pending Authentication'], ['DONE', 'Released']];
const SYN_VALUES = {
  'Specimen Adequacy': ['Adequate', 'Limited', 'Inadequate'],
  Malignancy: ['Not seen', 'Present', 'Suspicious'],
  Margins: ['Free', 'Involved', 'Close', 'Not applicable'],
  'Lymphovascular Invasion': ['Not identified', 'Present', 'Indeterminate'],
  Grade: ['Grade 1', 'Grade 2', 'Grade 3', 'Not applicable'],
};

/** The slide viewer: a large picture with thumbnails and zoom. */
function SlideViewer({ d, editable, onChange }) {
  const slides = (d.histo.images || []).filter((f) => f.isImage && f.kind === 'slide');
  const all = slides.length ? slides : (d.histo.images || []).filter((f) => f.isImage);
  const [i, setI] = useState(0);
  const [zoom, setZoom] = useState(1);
  const cur = all[Math.min(i, all.length - 1)];
  return (
    <div className="hp-viewer">
      <div className="hp-viewer-main">
        {cur ? <div className="hp-viewer-pic"><img src={cur.url} alt={cur.name} style={{ transform: `scale(${zoom})` }} /></div> : <div className="hp-viewer-empty">No slide images yet.<br /><small>Add a photomicrograph or a scanned slide below.</small></div>}
        {cur && (
          <div className="hp-viewer-tools">
            {[1, 2, 4].map((z) => <button key={z} type="button" className={zoom === z ? 'on' : ''} onClick={() => setZoom(z)}>{z}×</button>)}
            <a href={cur.url} target="_blank" rel="noreferrer">⤢ Open</a>
          </div>
        )}
      </div>
      {all.length > 1 && <div className="hp-thumbs">{all.map((f, j) => <button key={f.url} type="button" className={j === i ? 'on' : ''} onClick={() => { setI(j); setZoom(1); }}><img src={f.url} alt={f.name} /></button>)}</div>}
      {editable && <CaseFiles d={d} kind="slide" label="Slide image" onChange={onChange} />}
    </div>
  );
}

/**
 * Histopathology - Slide Review & Reporting: the pathologist reviews the
 * slides and writes the report (synoptic checklist, microscopic description,
 * diagnosis, ancillary tests, comments), then it is verified and
 * authenticated - which releases it to Orders for printing.
 */
export default function HistoReport({ initialId }) {
  const navigate = useNavigate();
  const can = useCan();
  const [filter, setFilter] = useState('TODO');
  const list = useCaseList(filter === 'DONE' ? 'DONE' : 'PENDING');
  useEffect(() => { list.setStage(filter === 'DONE' ? 'DONE' : 'PENDING'); }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps
  const [sel, setSel] = useState(initialId ? { id: initialId } : null);
  const [d, setD] = useState(null);
  const [r, setR] = useState(null);
  const [amend, setAmend] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [back, setBack] = useState(null);
  const [preview, setPreview] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const [resetKey, setResetKey] = useState(0);

  const TODO = ['REVIEW', 'VERIFICATION', 'AUTHENTICATION'];
  const rows = useMemo(() => list.shown.filter((x) => (filter === 'TODO' ? TODO.includes(x.stage) : filter === 'DONE' ? true : x.stage === filter)), [list.shown, filter]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => ({
    TODO: list.rows.filter((x) => TODO.includes(x.stage)).length,
    REVIEW: list.rows.filter((x) => x.stage === 'REVIEW').length,
    VERIFICATION: list.rows.filter((x) => x.stage === 'VERIFICATION').length,
    AUTHENTICATION: list.rows.filter((x) => x.stage === 'AUTHENTICATION').length,
  }), [list.rows]); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadDetail(id, keepText = false) {
    try {
      const { data } = await api.get(`/histo/cases/${id}`);
      setD(data);
      if (!keepText) {
        const rep = data.histo.report || {};
        setR({
          microscopic: rep.microscopic || '', diagnosis: rep.diagnosis || '', comments: rep.comments || '',
          synoptic: rep.synoptic?.length ? rep.synoptic : data.synopticDefaults.map((label) => ({ label, value: '' })),
          ancillary: rep.ancillary || [],
        });
        setAmend(''); setBack(null); setResetKey((k) => k + 1);
      }
    } catch { setD(null); }
  }
  useEffect(() => { setMsg(null); if (sel) loadDetail(sel.id); else setD(null); }, [sel]);

  // Fit the case card to the space left on screen, so only its middle part scrolls.
  const detailRef = useRef(null);
  // Hide the case list (arrow on the card's edge, like the menu) to give the report the full width.
  const [listHidden, setListHidden] = useState(() => localStorage.getItem('vl_hp_list_hidden') === '1');
  const toggleList = () => setListHidden((v) => { localStorage.setItem('vl_hp_list_hidden', v ? '0' : '1'); return !v; });
  const hideList = listHidden && !!sel;
  useLayoutEffect(() => {
    const fit = () => {
      const el = detailRef.current; if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.setProperty('--hp-top', `${Math.round(top + 16)}px`);
    };
    fit(); window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [d, hideList]);

  const atReview = d?.stage === 'REVIEW';
  const atVerify = d?.stage === 'VERIFICATION';
  const atAuth = d?.stage === 'AUTHENTICATION';
  const editable = (atReview && can('hp-report')) || (atVerify && can('hp-verify')) || (atAuth && can('hp-authenticate'));
  const body = () => ({ ...r, synoptic: r.synoptic.filter((x) => x.label && x.value), ancillary: r.ancillary.filter((x) => x.test), ...(amend.trim() ? { amendment: amend.trim() } : {}) });

  const [coDoc, setCoDoc] = useState({ name: '', id: null }); // optional co-doctor, signs beside the authenticator
  useEffect(() => { setCoDoc({ name: '', id: null }); }, [sel]);
  async function act(path, extra = {}, after = 'close') {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post(`/histo/cases/${d.id}/${path}`, { ...body(), ...extra, ...(coDoc.id ? { coDoctorId: coDoc.id } : {}) });
      setMsg({ ok: true, text: data.message });
      await list.load();
      if (after === 'close') setSel(null); else await loadDetail(d.id, true);
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); } finally { setBusy(false); }
  }
  async function sendBack() {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post(`/histo/cases/${d.id}/send-back`, back);
      setMsg({ ok: true, text: data.message }); setSel(null); await list.load();
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not send back' }); } finally { setBusy(false); }
  }
  const setSyn = (i, k, v) => setR((x) => ({ ...x, synoptic: x.synoptic.map((s, j) => (j === i ? { ...s, [k]: v } : s)) }));
  const setAnc = (i, k, v) => setR((x) => ({ ...x, ancillary: x.ancillary.map((s, j) => (j === i ? { ...s, [k]: v } : s)) }));
  const draftPath = atReview ? 'report' : 'verify';
  const h = d?.histo || {};
  const amendments = h.amendments || [];
  return (
    <div className="mb-page">
      <div className="mb-title">
        <h2>🩺 Histopathology – Slide Review &amp; Reporting</h2>
        <div className="mb-chips mb-chips-top">
          {FILTERS.map(([k, label]) => <button key={k} type="button" className={filter === k ? 'on' : ''} onClick={() => { setFilter(k); setSel(null); }}>{label}{k !== 'DONE' ? <b>{counts[k]}</b> : null}</button>)}
        </div>
      </div>
      <div className={`mb-grid mb-grid-narrow${hideList ? ' hp-list-hidden' : ''}`}>
        <div className="card mb-list">
          <h3 className="mb-sec">📋 {FILTERS.find(([k]) => k === filter)[1]} ({rows.length})</h3>
          <ListFilters list={list} showDates={filter === 'DONE'} />
          <CaseTable list={list} rows={rows} selectedId={sel?.id} onSelect={setSel} columns="short" empty={filter === 'DONE' ? 'No reports released on these dates.' : 'Nothing waiting here.'} />
        </div>
        <div className="card mb-detail hp-report-detail" ref={detailRef}>
          {sel && (
            <button type="button" className="lab-edge-toggle hp-list-toggle" onClick={toggleList}
              aria-label={hideList ? 'Show case list' : 'Hide case list'} title={hideList ? 'Show case list' : 'Hide case list'}>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                {hideList ? <path d="M6 6l6 6-6 6M12 6l6 6-6 6" /> : <path d="M18 6l-6 6 6 6M12 6l-6 6 6 6" />}
              </svg>
            </button>
          )}
          {msg && <p className={msg.ok ? 'mb-ok' : 'error-text'}>{msg.text}</p>}
          {!d && <p className="cell-sub">Select a case on the left to review its slides and write or check the report.</p>}
          {d && r && (
            <>
              <div className="mb-detail-head">
                <h3 className="mb-sec">Case {d.accessionNo || d.sid}</h3>
                <StagePill stage={d.stage} revoked={!!d.revoked} />
              </div>
              <CaseHead d={d} collapsible />
              <div className="hp-report-scroll">
              {d.revoked && <div className="mb-warn">Report revoked {when(d.revoked.at)} – {d.revoked.reason}. Correct it, write the amendment note and authenticate again.</div>}
              {!['REVIEW', 'VERIFICATION', 'AUTHENTICATION', 'DONE'].includes(d.stage) && <div className="mb-warn">This case is at {d.stageLabel} – it can be reported once its slides are stained.</div>}

              <div className="hp-review">
                <div className="mb-box">
                  <h4>🖼 Slide Viewer</h4>
                  <SlideViewer d={d} editable={editable} onChange={() => loadDetail(d.id, true)} />
                  <dl className="mb-dl hp-slide-info">
                    <dt>Specimen</dt><dd>{[h.accession?.specimenType, h.accession?.site].filter(Boolean).join(' – ') || '—'}</dd>
                    <dt>Blocks</dt><dd>{(h.gross?.blocks || []).map((b) => b.id).join(', ') || '—'}</dd>
                    <dt>Slides / Stains</dt><dd>{h.microtomy?.slides || 0} · {(h.staining?.stains || []).join(', ') || '—'}</dd>
                    <dt>Provisional Dx</dt><dd>{h.accession?.provisionalDiagnosis || '—'}</dd>
                  </dl>
                  <details className="hp-gross-desc"><summary>Gross description</summary><p className="mb-pre">{h.gross?.description || '—'}</p></details>
                </div>
                <div className="mb-box">
                  <h4>☑ Synoptic Checklist</h4>
                  <table className="mb-mini-table hp-syn">
                    <tbody>
                      {r.synoptic.map((s, i) => (
                        <tr key={i}>
                          <td><input disabled={!editable} value={s.label} onChange={(e) => setSyn(i, 'label', e.target.value)} /></td>
                          <td>
                            <input disabled={!editable} list={`hp-syn-${i}`} value={s.value} onChange={(e) => setSyn(i, 'value', e.target.value)} placeholder="—" />
                            <datalist id={`hp-syn-${i}`}>{(SYN_VALUES[s.label] || []).map((v) => <option key={v} value={v} />)}</datalist>
                          </td>
                          {editable && <td><button type="button" className="mb-x" title="Remove" onClick={() => setR((x) => ({ ...x, synoptic: x.synoptic.filter((_, j) => j !== i) }))}>×</button></td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {editable && <button type="button" className="secondary hp-add" onClick={() => setR((x) => ({ ...x, synoptic: [...x.synoptic, { label: '', value: '' }] }))}>＋ Add item</button>}
                </div>
              </div>

              <div className="mb-form">
                <h4>🔬 Microscopic Description *</h4>
                {editable ? <RichEditor value={r.microscopic} onChange={(v) => setR((x) => ({ ...x, microscopic: v }))} resetKey={`m${resetKey}`} minHeight={140} uploadUrl="/histo/images" placeholder="Sections show…" />
                  : <div className="hp-html" dangerouslySetInnerHTML={{ __html: r.microscopic || '—' }} />}
                <h4 style={{ marginTop: 12 }}>🎯 Diagnosis *</h4>
                {editable ? <RichEditor value={r.diagnosis} onChange={(v) => setR((x) => ({ ...x, diagnosis: v }))} resetKey={`d${resetKey}`} minHeight={90} uploadUrl="/histo/images" placeholder="e.g. Left breast, core biopsy: Fibroadenoma." />
                  : <div className="hp-html" dangerouslySetInnerHTML={{ __html: r.diagnosis || '—' }} />}
              </div>

              <div className="mb-two">
                <div className="mb-box">
                  <h4>🧬 Ancillary Tests (IHC / Special stains)</h4>
                  <table className="mb-mini-table hp-anc">
                    <thead><tr><th>Test</th><th>Result</th><th>Method</th>{editable && <th />}</tr></thead>
                    <tbody>
                      {r.ancillary.map((a, i) => (
                        <tr key={i}>
                          <td><input disabled={!editable} value={a.test} onChange={(e) => setAnc(i, 'test', e.target.value)} placeholder="e.g. ER" /></td>
                          <td><input disabled={!editable} value={a.result} onChange={(e) => setAnc(i, 'result', e.target.value)} placeholder="e.g. Positive (90%)" /></td>
                          <td><input disabled={!editable} value={a.method} onChange={(e) => setAnc(i, 'method', e.target.value)} placeholder="IHC" /></td>
                          {editable && <td><button type="button" className="mb-x" title="Remove" onClick={() => setR((x) => ({ ...x, ancillary: x.ancillary.filter((_, j) => j !== i) }))}>×</button></td>}
                        </tr>
                      ))}
                      {!r.ancillary.length && <tr><td colSpan={4} className="cell-sub">None.</td></tr>}
                    </tbody>
                  </table>
                  {editable && <button type="button" className="secondary hp-add" onClick={() => setR((x) => ({ ...x, ancillary: [...x.ancillary, { test: '', result: '', method: 'IHC' }] }))}>＋ Add test</button>}
                </div>
                <div className="mb-box">
                  <h4>💬 Pathologist Comments</h4>
                  <textarea rows={4} maxLength={1000} disabled={!editable} value={r.comments} onChange={(e) => setR({ ...r, comments: e.target.value })} placeholder="e.g. Correlate clinically and radiologically." />
                  <div className="cell-sub" style={{ textAlign: 'right' }}>{r.comments.length} / 1000</div>
                </div>
              </div>

              <div className="mb-two">
                <div className="mb-box">
                  <h4>📝 Amendment / Discrepancy</h4>
                  {amendments.length ? (
                    <ul className="hp-recent">
                      {amendments.map((a, i) => <li key={i}><b>{a.kind}{a.status ? ` (${a.status})` : ''}</b><span>{a.text || a.reason} – {who(a.by)} · {when(a.at)}</span></li>)}
                    </ul>
                  ) : <p className="cell-sub">No amendments.</p>}
                  {(atAuth || (atVerify && can('hp-authenticate'))) && editable && (
                    <div className="mb-full mb-field"><span>Co-doctor (optional – both signatures print on the report)</span>
                      <PathologistPicker value={coDoc.name} pathologistId={coDoc.id} onChange={(name, id) => setCoDoc({ name, id })} />
                    </div>
                  )}
                  {(atAuth || (atVerify && can('hp-authenticate'))) && editable && (
                    <label className="mb-full"><span>Amendment note{d.revoked ? ' * (printed on the report)' : ' (only if the report is amended)'}</span>
                      <textarea rows={2} maxLength={500} value={amend} onChange={(e) => setAmend(e.target.value)} placeholder="e.g. Diagnosis line revised after review of deeper levels." />
                    </label>
                  )}
                </div>
                <div className="mb-box">
                  <h4>⟲ Verification History</h4>
                  <dl className="mb-dl">
                    <dt>Reported</dt><dd>{h.reportedBy ? `${who(h.reportedBy)} · ${when(h.reportedAt)}` : '—'}</dd>
                    <dt>Verified</dt><dd>{h.verifiedBy ? `${who(h.verifiedBy)} · ${when(h.verifiedAt)}` : '—'}</dd>
                    <dt>Authenticated</dt><dd>{h.authenticatedBy ? `${who(h.authenticatedBy)} · ${when(h.authenticatedAt)}` : '—'}</dd>
                  </dl>
                  <button type="button" className="secondary" onClick={() => setShowHistory(true)}>View full history</button>
                </div>
              </div>

              {back && (
                <div className="mb-form">
                  <h4>↩ Send back</h4>
                  <div className="mb-fields">
                    <label><span>Back to</span>
                      <select value={back.to} onChange={(e) => setBack({ ...back, to: e.target.value })}>
                        {!atReview && <option value="REVIEW">Slide Review &amp; Reporting</option>}
                        <option value="STAINING">Staining (re-stain / special stain)</option>
                        <option value="MICROTOMY">Microtomy (deeper levels / recut)</option>
                        <option value="GROSSING">Grossing (more blocks)</option>
                      </select>
                    </label>
                    <label className="mb-span3"><span>Reason *</span><input maxLength={300} value={back.reason} onChange={(e) => setBack({ ...back, reason: e.target.value })} placeholder="e.g. Deeper levels needed on block A2" /></label>
                  </div>
                  <div className="mb-actions">
                    <button type="button" className="secondary" onClick={() => setBack(null)}>Cancel</button>
                    <button type="button" disabled={busy || !back.reason.trim()} onClick={sendBack}>↩ Send Back</button>
                  </div>
                </div>
              )}

              </div>
              <div className="mb-actions mb-bottom">
                <button type="button" className="secondary" onClick={() => setPreview({ billId: d.billId, ids: String(d.id) })}>👁 Preview</button>
                <span className="mb-spacer" />
                {editable && <button type="button" className="secondary" disabled={busy} onClick={() => act(draftPath, { action: 'draft' }, 'stay')}>💾 Save Draft</button>}
                {editable && !back && <button type="button" className="secondary" disabled={busy} onClick={() => setBack({ to: atReview ? 'STAINING' : 'REVIEW', reason: '' })}>↩ Send Back</button>}
                {atReview && can('hp-report') && <button type="button" disabled={busy} onClick={() => act('report', { action: 'submit' })}>➤ Submit for Verification</button>}
                {atVerify && can('hp-verify') && <button type="button" disabled={busy} onClick={() => act('verify', { action: 'verify' })}>✓ Verify</button>}
                {atVerify && can('hp-verify') && can('hp-authenticate') && <button type="button" className="mb-green" disabled={busy} onClick={() => act('verify', { action: 'authenticate' })}>✓ Verify &amp; Authenticate</button>}
                {atAuth && can('hp-authenticate') && <button type="button" className="mb-green" disabled={busy} onClick={() => act('authenticate')}>🛡 Authenticate &amp; Release</button>}
                {atAuth && !can('hp-authenticate') && <span className="mb-hint">Verified – waiting for authentication.</span>}
                {d.stage === 'DONE' && (
                  <>
                    <span className="mb-hint">Released {when(d.releasedAt)} – print it from Orders.</span>
                    <button type="button" onClick={() => navigate('/app/orders')}>Go to Orders</button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {showHistory && d && <Modal title={`History – ${d.accessionNo || d.sid}`} onClose={() => setShowHistory(false)} wide><HistoryTable history={h.history} /></Modal>}
      {preview && (
        <div className="rd-report-window" role="dialog" aria-label="Report preview">
          <button type="button" className="rd-report-window-x no-print" onClick={() => setPreview(null)} aria-label="Close preview">×</button>
          <div className="rd-report-window-inner"><LabReport embedded={{ ...preview, onClose: () => setPreview(null) }} /></div>
        </div>
      )}
    </div>
  );
}
