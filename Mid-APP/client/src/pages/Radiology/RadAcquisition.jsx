import { useEffect, useState } from 'react';
import api from '../../api/client';
import { RadWorklist, PatientStrip, useRadOrders, who, when } from './common';

const STEPS = ['Patient verified', 'Positioning', 'Scan completed', 'Images / films given'];
// These two must be ticked before the acquisition can be completed.
const REQUIRED = ['Patient verified', 'Scan completed'];

/**
 * 5. Image Acquisition (modality worklist): today's exams - Ready (prepared)
 * or Pending (not prepared yet). The technician ticks the acquisition steps,
 * adds notes and completes it -> Radiologist Reporting.
 */
export default function RadAcquisition() {
  const list = useRadOrders('ACQUISITION');
  const [sel, setSel] = useState(null);
  const [detail, setDetail] = useState(null);
  const [checks, setChecks] = useState({});
  const [notes, setNotes] = useState('');
  const [tab, setTab] = useState('acq');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!sel) { setDetail(null); return; }
    api.get(`/radiology/orders/${sel.id}`).then((r) => {
      setDetail(r.data); setChecks(r.data.acquisition?.checks || {}); setNotes(r.data.acquisition?.notes || ''); setTab('acq');
    }).catch(() => setDetail(null));
  }, [sel]);

  async function complete() {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post(`/radiology/orders/${sel.id}/acquire`, { checks, notes });
      setMsg({ ok: true, text: data.message });
      await list.load();
      setSel(null);
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not complete' }); } finally { setBusy(false); }
  }

  return (
    <div className="rad-page">
      <div className="rad-title"><h2>Image Acquisition</h2><span className="cell-sub">Modality worklist - scan the patient and complete the acquisition</span></div>
      <div className="rad-grid">
        <RadWorklist title="Worklist" list={list} selectedId={sel?.id} onSelect={setSel}
          statusText={(r) => (r.status === 'PREPARED' ? <span className="rad-st st-ready">Ready</span> : <span className="rad-st st-pending">Pending</span>)} />
        <div className="card rad-detail">
          {msg && !detail && <p className={msg.ok ? 'rad-ok' : 'error-text'}>{msg.text}</p>}
          {!detail && <p className="cell-sub">Select an exam on the left.</p>}
          {detail && (
            <>
              <h4 className="rad-sec">Acquisition Details</h4>
              <PatientStrip o={detail} />
              <div className="rad-tabs">
                <button type="button" className={tab === 'acq' ? 'on' : ''} onClick={() => setTab('acq')}>Acquisition</button>
                <button type="button" className={tab === 'prep' ? 'on' : ''} onClick={() => setTab('prep')}>Preparation</button>
                <button type="button" className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}>Notes</button>
              </div>
              {tab === 'acq' && (
                <div className="rad-acq">
                  <div className="rad-acq-status">
                    <strong>Acquisition Status</strong>
                    {STEPS.map((s) => (
                      <label key={s} className={checks[s] ? 'done' : ''}>
                        <input type="checkbox" checked={!!checks[s]} onChange={(e) => setChecks((c) => ({ ...c, [s]: e.target.checked }))} />
                        <span className="dot">{checks[s] ? '✓' : ''}</span>{s}{REQUIRED.includes(s) && <span className="rad-req" title="Required"> *</span>}
                      </label>
                    ))}
                  </div>
                  {detail.status === 'SCHEDULED' && <p className="rad-warn">Not marked prepared yet - check the preparation before scanning.</p>}
                </div>
              )}
              {tab === 'prep' && (
                <div className="rad-box">
                  {detail.prep ? (
                    <>
                      {Object.entries(detail.prep.checks || {}).map(([k, v]) => <div key={k}>{v ? '✓' : '✗'} {k}</div>)}
                      {detail.prep.notes && <p>{detail.prep.notes}</p>}
                      <div className="cell-sub">by {who(detail.prep.by)} · {when(detail.prep.at)}</div>
                    </>
                  ) : <span className="cell-sub">Not prepared yet.</span>}
                </div>
              )}
              {tab === 'notes' && (
                <textarea rows={4} placeholder="Technician notes (contrast given, views taken, remarks for the radiologist…)" value={notes} onChange={(e) => setNotes(e.target.value)} style={{ width: '100%' }} />
              )}
              {msg && <p className={msg.ok ? 'rad-ok' : 'error-text'}>{msg.text}</p>}
              {REQUIRED.some((r) => !checks[r]) && (
                <p className="rad-warn">Tick {REQUIRED.filter((r) => !checks[r]).join(' and ')} to complete the acquisition.</p>
              )}
              <div className="rad-actions">
                <button type="button" className="rad-green" disabled={busy || REQUIRED.some((r) => !checks[r])} title={REQUIRED.some((r) => !checks[r]) ? 'Tick Patient verified and Scan completed first' : undefined} onClick={complete}>✓ Complete Acquisition</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
