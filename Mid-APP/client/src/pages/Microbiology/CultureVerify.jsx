import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/client';
import LabReport from '../Lab/LabReport';
import {
  GROWTH, useCultureList, ListFilters, CultureTable, SpecimenHead, HistoryTable, CultureImages, SirPill, useCan, when, who, StagePill,
} from './common';
import { Pow } from './CultureResult';

const FILTERS = [['TODO', 'All to do'], ['VERIFICATION', 'Pending Verification'], ['AUTHENTICATION', 'Pending Authentication'], ['DONE', 'Released']];
const TABS = [['FINDINGS', 'Culture Findings'], ['ORGANISMS', 'Organism Identification'], ['AST', 'Antibiotic Susceptibility (AST)'], ['AUDIT', 'Comments & Audit']];

/**
 * Microbiology - Result Verification & Authentication: the microbiologist
 * checks the culture, adds a comment (and a critical flag), verifies, then
 * authenticates - which releases the report to Orders for printing.
 * Send Back returns it to result entry.
 */
export default function CultureVerify({ initialId }) {
  const navigate = useNavigate();
  const can = useCan();
  const [filter, setFilter] = useState('TODO');
  const list = useCultureList(filter === 'DONE' ? 'DONE' : 'PENDING');
  useEffect(() => { list.setStage(filter === 'DONE' ? 'DONE' : 'PENDING'); }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps
  const [sel, setSel] = useState(initialId ? { id: initialId } : null);
  const [d, setD] = useState(null);
  const [tab, setTab] = useState('FINDINGS');
  const [comment, setComment] = useState('');
  const [critical, setCritical] = useState('');
  const [isCritical, setIsCritical] = useState(false);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [back, setBack] = useState(null); // { to, reason }
  const [preview, setPreview] = useState(null);

  const shown = useMemo(() => list.shown.filter((r) => (filter === 'TODO' ? ['VERIFICATION', 'AUTHENTICATION'].includes(r.stage) : filter === 'DONE' ? true : r.stage === filter)), [list.shown, filter]);
  const counts = useMemo(() => ({
    TODO: list.rows.filter((r) => ['VERIFICATION', 'AUTHENTICATION'].includes(r.stage)).length,
    VERIFICATION: list.rows.filter((r) => r.stage === 'VERIFICATION').length,
    AUTHENTICATION: list.rows.filter((r) => r.stage === 'AUTHENTICATION').length,
  }), [list.rows]);

  async function loadDetail(id) {
    try {
      const { data } = await api.get(`/culture/samples/${id}`);
      setD(data); setComment(data.culture.comment || ''); setCritical(data.culture.critical || ''); setIsCritical(!!data.culture.critical);
      setBack(null);
    } catch { setD(null); }
  }
  useEffect(() => { setMsg(null); setTab('FINDINGS'); if (sel) loadDetail(sel.id); else setD(null); }, [sel]);

  const body = () => ({ comment, critical: isCritical ? (critical || 'Critical result') : '' });
  async function act(path, extra = {}, after = 'close') {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post(`/culture/samples/${d.id}/${path}`, { ...body(), ...extra });
      setMsg({ ok: true, text: data.message });
      await list.load();
      if (after === 'close') setSel(null); else await loadDetail(d.id);
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); } finally { setBusy(false); }
  }

  const c = d?.culture || {};
  const atVerify = d?.stage === 'VERIFICATION';
  const atAuth = d?.stage === 'AUTHENTICATION';
  const editable = (atVerify && can('mb-verify')) || (atAuth && can('mb-authenticate'));
  const orgs = c.growth === 'NO_GROWTH' ? [] : (c.organisms || []).filter((o) => o.name);
  return (
    <div className="mb-page">
      <div className="mb-title">
        <h2>🔬 Microbiology – Result Verification &amp; Authentication</h2>
        <div className="mb-chips mb-chips-top">
          {FILTERS.map(([k, label]) => <button key={k} type="button" className={filter === k ? 'on' : ''} onClick={() => { setFilter(k); setSel(null); }}>{label}{k !== 'DONE' ? <b>{counts[k]}</b> : null}</button>)}
        </div>
      </div>
      <div className="mb-grid mb-grid-narrow">
        <div className="card mb-list">
          <h3 className="mb-sec">📋 {FILTERS.find(([k]) => k === filter)[1]} ({shown.length})</h3>
          <ListFilters list={list} showDates={filter === 'DONE'} />
          <CultureTable list={{ ...list, shown }} selectedId={sel?.id} onSelect={setSel} columns="short" empty={filter === 'DONE' ? 'No culture reports released on these dates.' : 'Nothing waiting here.'} />
        </div>
        <div className="card mb-detail">
          {msg && <p className={msg.ok ? 'mb-ok' : 'error-text'}>{msg.text}</p>}
          {!d && <p className="cell-sub">Select a culture on the left to verify or authenticate it.</p>}
          {d && (
            <>
              <div className="mb-detail-head"><h3 className="mb-sec">👤 Patient &amp; Specimen Summary</h3><StagePill stage={d.stage} revoked={!!d.revoked} /></div>
              <SpecimenHead d={d} right={c.critical ? <div className="mb-critical-box">⚠<div><b>Critical Result</b><span>{c.critical}</span></div></div> : null} />
              {d.revoked && <div className="mb-warn">Report revoked {when(d.revoked.at)} – {d.revoked.reason}. Correct the comment and authenticate again, or send it back.</div>}

              <div className="mb-tabs">{TABS.map(([k, label]) => <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>)}</div>

              {tab === 'FINDINGS' && (
                <div className="mb-two">
                  <div className="mb-box">
                    <h4>🧪 Culture Result</h4>
                    <dl className="mb-dl">
                      <dt>Culture Status</dt><dd className={c.growth && c.growth !== 'NO_GROWTH' ? 'mb-red' : ''}><b>{GROWTH[c.growth] || '—'}</b></dd>
                      {orgs[0]?.colonyCount && <><dt>Colony Count</dt><dd><Pow text={orgs[0].colonyCount} /> {orgs[0].unit}</dd></>}
                      {c.growthType && <><dt>Growth Type</dt><dd>{c.growthType}</dd></>}
                      {c.noGrowthText && <><dt>Remarks</dt><dd>{c.noGrowthText}</dd></>}
                      <dt>Media Used</dt><dd>{c.processing?.media?.join(', ') || '—'}</dd>
                      <dt>Incubation</dt><dd>{[c.incubation?.temperature, c.incubation?.period, c.incubation?.atmosphere].filter(Boolean).join(', ') || '—'}</dd>
                    </dl>
                  </div>
                  <div className="mb-box">
                    <h4>🔬 Organism Identification</h4>
                    {orgs.length === 0 ? <p className="cell-sub">{c.growth === 'NO_GROWTH' ? 'No growth – no organism.' : 'No organism entered.'}</p> : (
                      <table className="mb-mini-table">
                        <thead><tr><th>Organism Identified</th><th>Method</th><th>Count</th></tr></thead>
                        <tbody>{orgs.map((o) => <tr key={o.id}><td><i><b>{o.name}</b></i></td><td>{o.method || '—'}</td><td><Pow text={o.colonyCount} /> {o.colonyCount ? o.unit : ''}</td></tr>)}</tbody>
                      </table>
                    )}
                    <CultureImages d={d} editable={false} />
                  </div>
                </div>
              )}
              {tab === 'ORGANISMS' && (
                <div className="mb-box">
                  {orgs.length === 0 ? <p className="cell-sub">No organism.</p> : orgs.map((o) => (
                    <div key={o.id} className="mb-org-card">
                      <b><i>{o.name}</i></b>
                      <div className="cell-sub">Colony count: <Pow text={o.colonyCount} /> {o.unit} · Method: {o.method || '—'}</div>
                      {o.remarks && <div>{o.remarks}</div>}
                    </div>
                  ))}
                </div>
              )}
              {tab === 'AST' && (
                <div className="mb-box">
                  {orgs.filter((o) => o.ast?.rows?.length).length === 0 && <p className="cell-sub">No antibiotic sensitivity entered.</p>}
                  {orgs.filter((o) => o.ast?.rows?.length).map((o) => (
                    <div key={o.id} className="mb-ast-view">
                      <h4>Antibiotic Susceptibility Result <span className="cell-sub">({o.ast.method || '—'}{o.ast.standard ? `, ${o.ast.standard}` : ''})</span> – <i>{o.name}</i></h4>
                      <table className="mb-mini-table">
                        <thead><tr><th>S.No</th><th>Antibiotic</th><th>Zone (mm)</th><th>MIC</th><th>Interpretation</th><th>Comment</th></tr></thead>
                        <tbody>
                          {o.ast.rows.map((r, i) => (
                            <tr key={i} className={r.report === false ? 'off' : undefined} title={r.report === false ? 'Not printed on the report' : undefined}>
                              <td>{i + 1}</td><td>{r.antibiotic}{r.code ? ` (${r.code})` : ''}</td><td>{r.zone || '—'}</td><td>{r.mic || '—'}</td><td><SirPill v={r.interp} /></td><td>{r.comment || (r.report === false ? <span className="cell-sub">not reported</span> : '—')}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              )}
              {tab === 'AUDIT' && (
                <div className="mb-box">
                  <dl className="mb-dl">
                    <dt>Result entered</dt><dd>{c.enteredBy ? `${who(c.enteredBy)} · ${when(c.enteredAt)}` : '—'}</dd>
                    <dt>Verified</dt><dd>{c.verifiedBy ? `${who(c.verifiedBy)} · ${when(c.verifiedAt)}` : '—'}</dd>
                    <dt>Authenticated</dt><dd>{c.authenticatedBy ? `${who(c.authenticatedBy)} · ${when(c.authenticatedAt)}` : '—'}</dd>
                  </dl>
                  <HistoryTable history={c.history} />
                </div>
              )}

              <div className="mb-two">
                <div className="mb-box">
                  <h4>💬 Microbiologist Comment</h4>
                  {c.interpretation && <p className="mb-pre mb-interp">{c.interpretation}</p>}
                  <textarea rows={3} maxLength={500} disabled={!editable} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="e.g. ESBL producing strain suspected. Correlate clinically and advise appropriate therapy." />
                  <div className="cell-sub" style={{ textAlign: 'right' }}>{comment.length} / 500</div>
                  <label className="mb-check"><input type="checkbox" disabled={!editable} checked={isCritical} onChange={(e) => setIsCritical(e.target.checked)} /> Critical result</label>
                  {isCritical && <input disabled={!editable} maxLength={120} value={critical} onChange={(e) => setCritical(e.target.value)} placeholder="e.g. ESBL producing organism detected" />}
                </div>
                <div className="mb-box">
                  <h4>⟲ Audit Trail / Verification History</h4>
                  <HistoryTable history={(c.history || []).slice(-6)} />
                </div>
              </div>

              {back && (
                <div className="mb-form">
                  <h4>↩ Send back for correction</h4>
                  <div className="mb-fields">
                    <label><span>Back to</span>
                      <select value={back.to} onChange={(e) => setBack({ ...back, to: e.target.value })}>
                        <option value="AST">AST (Antibiotic Sensitivity)</option>
                        <option value="IDENTIFICATION">Organism Identification</option>
                        <option value="INCUBATION">Incubation (re-incubate)</option>
                      </select>
                    </label>
                    <label className="mb-span3"><span>Reason *</span><input maxLength={300} value={back.reason} onChange={(e) => setBack({ ...back, reason: e.target.value })} placeholder="e.g. Recheck the Ciprofloxacin zone" /></label>
                  </div>
                  <div className="mb-actions">
                    <button type="button" className="secondary" onClick={() => setBack(null)}>Cancel</button>
                    <button type="button" disabled={busy || !back.reason.trim()} onClick={() => act('send-back', back)}>↩ Send Back</button>
                  </div>
                </div>
              )}

              <div className="mb-actions mb-bottom">
                <button type="button" className="secondary" onClick={() => setPreview({ billId: d.billId, ids: String(d.id) })}>👁 Report Preview</button>
                <span className="mb-spacer" />
                {atVerify && can('mb-verify') && <button type="button" className="secondary" disabled={busy} onClick={() => act('verify', { action: 'draft' }, 'stay')}>💾 Save Draft</button>}
                {editable && !back && <button type="button" className="secondary" disabled={busy} onClick={() => setBack({ to: 'AST', reason: '' })}>↩ Send Back</button>}
                {atVerify && can('mb-verify') && <button type="button" disabled={busy} onClick={() => act('verify', { action: 'verify' })}>✓ Verify</button>}
                {atVerify && can('mb-verify') && can('mb-authenticate') && <button type="button" className="mb-green" disabled={busy} onClick={() => act('verify', { action: 'authenticate' })}>✓ Verify &amp; Release</button>}
                {atAuth && can('mb-authenticate') && <button type="button" className="mb-green" disabled={busy} onClick={() => act('authenticate')}>🛡 Authenticate &amp; Release</button>}
                {atAuth && !can('mb-authenticate') && <span className="mb-hint">Verified – waiting for authentication.</span>}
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
      {preview && (
        <div className="rd-report-window" role="dialog" aria-label="Report preview">
          <button type="button" className="rd-report-window-x no-print" onClick={() => setPreview(null)} aria-label="Close preview">×</button>
          <div className="rd-report-window-inner"><LabReport embedded={{ ...preview, onClose: () => setPreview(null) }} /></div>
        </div>
      )}
    </div>
  );
}
