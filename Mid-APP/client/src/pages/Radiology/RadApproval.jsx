import { useEffect, useState } from 'react';
import api from '../../api/client';
import RichEditor, { toHtml } from '../../components/RichEditor';
import LabReport from '../Lab/LabReport';
import {
  RadWorklist, useRadOrders, DeliveryOptions, openRadReport, TemplatePicker, ageGender, dateText, ampm, who, when,
} from './common';

/**
 * 7. Report Authentication & Delivery: verified reports. Preview, correct if
 * needed, choose delivery (WhatsApp / Email / Print) and Authenticate &
 * Publish - one at a time or the ticked ones together. Send Back returns a
 * report to the radiologist.
 */
export default function RadApproval() {
  const [show, setShow] = useState('TODO');
  const list = useRadOrders(show === 'TODO' ? 'APPROVAL' : 'DONE', { datedByDefault: show !== 'TODO' });
  const [sel, setSel] = useState(null);
  const [detail, setDetail] = useState(null);
  const [edit, setEdit] = useState(false);
  const [findings, setFindings] = useState('');
  const [impression, setImpression] = useState('');
  const [delivery, setDelivery] = useState({ whatsapp: true, email: false, print: false });
  const [ticked, setTicked] = useState(() => new Set());
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const [preview, setPreview] = useState(null); // the report in the lab's report format

  useEffect(() => {
    if (!sel) { setDetail(null); return; }
    api.get(`/radiology/orders/${sel.id}`).then((r) => {
      setDetail(r.data); setFindings(r.data.report?.findings || ''); setImpression(r.data.report?.impression || ''); setEdit(false); setEditorKey((k) => k + 1);
    }).catch(() => setDetail(null));
  }, [sel]);

  async function publish(ids) {
    setBusy(true); setMsg(null);
    const done = [];
    try {
      for (const id of ids) {
        const body = { delivery, ...(id === sel?.id && edit ? { findings, impression } : {}) };
        const { data } = await api.post(`/radiology/orders/${id}/approve`, body); // eslint-disable-line no-await-in-loop
        done.push(data.message);
        if (delivery.print) {
          const { data: full } = await api.get(`/radiology/orders/${id}`); // eslint-disable-line no-await-in-loop
          openRadReport(full);
        }
      }
      setMsg({ ok: true, text: ids.length > 1 ? `${ids.length} reports published` : done[0] });
      setTicked(new Set()); setSel(null); await list.load();
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not publish' }); await list.load(); } finally { setBusy(false); }
  }
  async function sendBack() {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post(`/radiology/orders/${sel.id}/send-back`);
      setMsg({ ok: true, text: data.message }); setSel(null); await list.load();
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not send back' }); } finally { setBusy(false); }
  }

  const checkable = show === 'TODO' ? { has: (id) => ticked.has(id), toggle: (id) => setTicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; }) } : null;
  return (
    <div className="rad-page">
      <div className="rad-title"><h2>Report Authentication &amp; Delivery</h2><span className="cell-sub">Check, authenticate and send the verified reports</span></div>
      <div className="rad-grid">
        <RadWorklist title={show === 'TODO' ? 'Pending Authentication' : 'Published'} list={list} selectedId={sel?.id} onSelect={setSel} allowAllDates={show === 'TODO'} checkable={checkable}
          extraFilter={(
            <label><span>Status</span>
              <select value={show} onChange={(e) => { setShow(e.target.value); setSel(null); setTicked(new Set()); }}>
                <option value="TODO">To authenticate</option>
                <option value="DONE">Published</option>
              </select>
            </label>
          )} />
        <div className="card rad-detail">
          {msg && <p className={msg.ok ? 'rad-ok' : 'error-text'}>{msg.text}</p>}
          {!detail && <p className="cell-sub">Select a report on the left{show === 'TODO' ? ', or tick several and publish them together' : ''}.</p>}
          {detail && (
            <>
              {detail.status === 'VERIFIED' && detail.report?.revoked?.length > 0 && (() => {
                const last = detail.report.revoked[detail.report.revoked.length - 1];
                return <div className="rad-revoked-note"><b>Revoked</b> {when(last.at)} by {who(last.by)} - {last.reason}. Correct it and publish again, or send it back to the radiologist.</div>;
              })()}
              <div className="rad-preview-head">
                <h4 className="rad-sec" style={{ margin: 0 }}>Report Preview</h4>
                <span style={{ display: 'flex', gap: 6 }}>
                  {detail.status === 'VERIFIED' && <button type="button" className="secondary" onClick={() => { setEdit((x) => !x); setEditorKey((k) => k + 1); }}>{edit ? 'Done editing' : '✎ Edit'}</button>}
                  {detail.status === 'APPROVED'
                    ? <button type="button" className="secondary" title="Open the report to print" onClick={() => openRadReport(detail)}>🖨 Print</button>
                    : <button type="button" className="secondary" title="See it as it will print" disabled={edit} onClick={() => setPreview({ billId: detail.billId, ids: String(detail.sampleId) })}>👁 Report Preview</button>}
                </span>
              </div>
              <div className="rad-paper">
                <h3>Radiology Report</h3>
                <table className="rad-paper-info">
                  <tbody>
                    <tr><td>Patient Name</td><td><b>{detail.patient}</b></td><td>UMR</td><td>{detail.umr}</td></tr>
                    <tr><td>Age / Gender</td><td>{ageGender(detail)}</td><td>Order No</td><td>{detail.billNo}</td></tr>
                    <tr><td>Exam</td><td>{detail.testName}</td><td>Study Date</td><td>{dateText(detail.slotDate)}{detail.slotTime ? `, ${ampm(detail.slotTime)}` : ''}</td></tr>
                  </tbody>
                </table>
                {edit ? (
                  <>
                    <TemplatePicker exam={detail} findings={findings} impression={impression}
                      onPick={(t) => { setFindings(t.findings || ''); setImpression(t.impression || ''); setEditorKey((k) => k + 1); }} />
                    <div className="rad-ed-label">FINDINGS</div>
                    <RichEditor value={findings} onChange={setFindings} resetKey={editorKey} minHeight={200} />
                    <div className="rad-ed-label">IMPRESSION</div>
                    <RichEditor value={impression} onChange={setImpression} resetKey={editorKey} minHeight={60} />
                    <p className="cell-sub">Your changes are saved when you Authenticate &amp; Publish.</p>
                  </>
                ) : (
                  <>
                    <h4>FINDINGS:</h4><div className="rad-body" dangerouslySetInnerHTML={{ __html: toHtml(findings) || '—' }} />
                    <h4>IMPRESSION:</h4><div className="rad-body rad-impression" dangerouslySetInnerHTML={{ __html: toHtml(impression) || '—' }} />
                  </>
                )}
                <div className="cell-sub">Reported by {who(detail.verifiedBy)} · {when(detail.verifiedAt)}{detail.approvedBy ? ` · Authenticated by ${who(detail.approvedBy)} · ${when(detail.approvedAt)}` : ''}</div>
                {detail.delivery?.results && Object.keys(detail.delivery.results).length > 0 && (
                  <div className="cell-sub">Delivery: {Object.entries(detail.delivery.results).map(([k, v]) => `${k === 'whatsapp' ? 'WhatsApp' : 'Email'} - ${v}`).join(', ')}</div>
                )}
              </div>
            </>
          )}
          {show === 'TODO' && (detail || ticked.size > 0) && (
            <>
              <DeliveryOptions value={delivery} onChange={setDelivery} />
              <div className="rad-actions">
                {detail && <button type="button" className="secondary" disabled={busy} onClick={sendBack}>↩ Send Back</button>}
                {ticked.size > 0 && <button type="button" disabled={busy} onClick={() => publish([...ticked])}>✓ Publish {ticked.size} ticked</button>}
                {detail && <button type="button" className="rad-green" disabled={busy} onClick={() => publish([detail.id])}>✓ Authenticate &amp; Publish</button>}
              </div>
            </>
          )}
        </div>
      </div>
      {preview && (
        <div className="rd-report-window" role="dialog" aria-label="Report preview">
          <button type="button" className="rd-report-window-x no-print" onClick={() => setPreview(null)} aria-label="Close preview">×</button>
          <div className="rd-report-window-inner">
            <LabReport embedded={{ ...preview, onClose: () => setPreview(null) }} />
          </div>
        </div>
      )}
    </div>
  );
}
