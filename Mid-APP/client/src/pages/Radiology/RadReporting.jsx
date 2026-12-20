import { useEffect, useState } from 'react';
import api from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import RichEditor from '../../components/RichEditor';
import {
  RadWorklist, PatientStrip, useRadOrders, DeliveryOptions, openRadReport, TemplatePicker, who, when, dateText,
} from './common';

/**
 * 6. Radiologist Reporting & Verification: exams scanned and waiting for a
 * report. Findings + Impression -> Save as Draft / Verify. A doctor who also
 * has Report Authentication gets "Verify & Approve" (publish in one step).
 */
export default function RadReporting() {
  const { auth } = useAuth();
  const isAdmin = !!auth?.user?.isAdmin;
  const canApprove = isAdmin || (auth?.user?.screens || []).includes('rad-approval');
  const list = useRadOrders('REPORTING', { datedByDefault: false });
  const [sel, setSel] = useState(null);
  const [detail, setDetail] = useState(null);
  const [findings, setFindings] = useState('');
  const [impression, setImpression] = useState('');
  const [tab, setTab] = useState('report');
  const [delivery, setDelivery] = useState({ whatsapp: true, email: false, print: false });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [editorKey, setEditorKey] = useState(0); // reloads the editors (exam opened, template picked)

  useEffect(() => {
    if (!sel) { setDetail(null); return; }
    api.get(`/radiology/orders/${sel.id}`).then((r) => {
      setDetail(r.data); setFindings(r.data.report?.findings || ''); setImpression(r.data.report?.impression || ''); setTab('report'); setMsg(null); setEditorKey((k) => k + 1);
    }).catch(() => setDetail(null));
  }, [sel]);

  async function save(action) {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post(`/radiology/orders/${sel.id}/report`, { findings, impression, action, delivery });
      setMsg({ ok: true, text: data.message });
      if (action === 'approve' && delivery.print) openRadReport(detail);
      if (action !== 'draft') { await list.load(); setSel(null); }
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); } finally { setBusy(false); }
  }

  return (
    <div className="rad-page">
      <div className="rad-title"><h2>Radiologist Reporting &amp; Verification</h2><span className="cell-sub">Report the scanned exams</span></div>
      <div className="rad-grid">
        <RadWorklist title="To be Reported" list={list} selectedId={sel?.id} onSelect={setSel} allowAllDates
          statusText={(r) => (r.report?.savedAt ? <span className="rad-st st-draft">Draft</span> : null)} />
        <div className="card rad-detail">
          {msg && !detail && <p className={msg.ok ? 'rad-ok' : 'error-text'}>{msg.text}</p>}
          {!detail && <p className="cell-sub">Select an exam on the left.</p>}
          {detail && (
            <>
              <h4 className="rad-sec">Report Entry</h4>
              <PatientStrip o={detail} />
              <div className="rad-tabs">
                <button type="button" className={tab === 'report' ? 'on' : ''} onClick={() => setTab('report')}>Report</button>
                <button type="button" className={tab === 'prev' ? 'on' : ''} onClick={() => setTab('prev')}>Previous Reports ({detail.previous?.length || 0})</button>
                <button type="button" className={tab === 'hist' ? 'on' : ''} onClick={() => setTab('hist')}>Clinical History</button>
              </div>
              {tab === 'report' && (
                <div className="rad-report">
                  <TemplatePicker exam={detail} findings={findings} impression={impression}
                    onPick={(t) => { setFindings(t.findings || ''); setImpression(t.impression || ''); setEditorKey((k) => k + 1); }} />
                  <div className="rad-ed-label">FINDINGS</div>
                  <RichEditor value={findings} onChange={setFindings} resetKey={editorKey} minHeight={220} placeholder="Liver, spleen, pancreas and kidneys are normal in size and appearance…" />
                  <div className="rad-ed-label">IMPRESSION</div>
                  <RichEditor value={impression} onChange={setImpression} resetKey={editorKey} minHeight={70} placeholder="No significant abnormality detected." />
                  {detail.report?.savedAt && <div className="cell-sub">Draft saved {when(detail.report.savedAt)} by {who(detail.report.savedBy)}</div>}
                </div>
              )}
              {tab === 'prev' && (
                <div className="rad-box">
                  {(detail.previous || []).map((p) => (
                    <div key={p.id} className="rad-prev">
                      <strong>{p.testName}</strong> <span className="cell-sub">{dateText(p.date)}</span>
                      <div><b>Impression:</b> {p.impression || '—'} <button type="button" className="link-btn" onClick={() => openRadReport(p)}>View report</button></div>
                    </div>
                  ))}
                  {(detail.previous || []).length === 0 && <span className="cell-sub">No earlier radiology reports for this patient.</span>}
                </div>
              )}
              {tab === 'hist' && (
                <div className="rad-box">
                  <div><b>Ref. Doctor:</b> {detail.refDoctor || '—'}</div>
                  <div><b>Order remarks:</b> {detail.clinicalNotes || '—'}</div>
                  <div><b>Preparation:</b> {detail.prep ? Object.entries(detail.prep.checks || {}).filter(([, v]) => v).map(([k]) => k).join(', ') || '—' : 'Not recorded'}{detail.prep?.notes ? ` - ${detail.prep.notes}` : ''}</div>
                  <div><b>Technician notes:</b> {detail.acquisition?.notes || '—'} {detail.acquisition?.by && <span className="cell-sub">({who(detail.acquisition.by)}, {when(detail.acquisition.at)})</span>}</div>
                </div>
              )}
              {canApprove && <DeliveryOptions value={delivery} onChange={setDelivery} />}
              {msg && <p className={msg.ok ? 'rad-ok' : 'error-text'}>{msg.text}</p>}
              <div className="rad-actions">
                <button type="button" className="secondary" disabled={busy} onClick={() => save('draft')}>Save as Draft</button>
                <button type="button" disabled={busy} onClick={() => save('verify')}>✓ Verify</button>
                {canApprove && <button type="button" className="rad-green" disabled={busy} onClick={() => save('approve')}>✓ Verify &amp; Approve</button>}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
