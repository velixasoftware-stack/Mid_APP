import { useEffect, useState } from 'react';
import api from '../../api/client';
import { RadWorklist, PatientStrip, useRadOrders, STATUS_LABEL, who, when } from './common';

/**
 * 4. Patient Preparation: the day's radiology appointments in slot order. Pick
 * a patient, tick the modality's preparation checklist (set under Radiology >
 * Setup), add notes, Save -> Prepared (ready for Image Acquisition).
 */
export default function RadPrep() {
  const [show, setShow] = useState('TODO'); // TODO | DONE | ALL
  const list = useRadOrders(show === 'TODO' ? 'PREP' : 'ALL');
  const [sel, setSel] = useState(null);
  const [detail, setDetail] = useState(null);
  const [checks, setChecks] = useState({});
  const [notes, setNotes] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const rows = show === 'DONE' ? list.shown.filter((r) => r.status !== 'SCHEDULED') : list.shown;
  useEffect(() => {
    if (!sel) { setDetail(null); return; }
    api.get(`/radiology/orders/${sel.id}`).then((r) => {
      setDetail(r.data);
      setChecks(r.data.prep?.checks || {});
      setNotes(r.data.prep?.notes || '');
    }).catch(() => setDetail(null));
  }, [sel]);

  async function save() {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post(`/radiology/orders/${sel.id}/prepare`, { checks, notes });
      setMsg({ ok: true, text: data.message });
      await list.load();
      const next = list.shown.find((r) => r.status === 'SCHEDULED' && r.id !== sel.id);
      setSel(next || null);
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); } finally { setBusy(false); }
  }

  const items = detail?.prepItems || [];
  const allTicked = items.length > 0 && items.every((i) => checks[i]);
  return (
    <div className="rad-page">
      <div className="rad-title"><h2>Patient Preparation</h2><span className="cell-sub">Today&apos;s appointments - prepare each patient before the scan</span></div>
      <div className="rad-grid">
        <RadWorklist title={show === 'DONE' ? 'Prepared' : "Today's Appointments"} list={{ ...list, shown: rows }} selectedId={sel?.id} onSelect={setSel}
          statusText={(r) => <span className={`rad-st st-${r.status.toLowerCase()}`}>{STATUS_LABEL[r.status]}</span>}
          extraFilter={(
            <label><span>Status</span>
              <select value={show} onChange={(e) => { setShow(e.target.value); setSel(null); }}>
                <option value="TODO">To be prepared</option>
                <option value="DONE">Prepared / done</option>
                <option value="ALL">All</option>
              </select>
            </label>
          )} />
        <div className="card rad-detail">
          {!detail && <p className="cell-sub">Select a patient on the left.</p>}
          {detail && (
            <>
              <h4 className="rad-sec">Selected Patient Details</h4>
              <PatientStrip o={detail} right={<span className={`rad-st st-${detail.status.toLowerCase()}`}>{STATUS_LABEL[detail.status]}</span>} />
              <h4 className="rad-sec">Preparation Instructions</h4>
              <div className="rad-prep">
                <div className="rad-checks">
                  {items.map((i) => (
                    <label key={i}><input type="checkbox" checked={!!checks[i]} onChange={(e) => setChecks((c) => ({ ...c, [i]: e.target.checked }))} /> {i}</label>
                  ))}
                  {items.length === 0 && <p className="cell-sub">No checklist set for {detail.modality} - add one under Radiology → Setup.</p>}
                  <textarea rows={2} placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
                </div>
                {(allTicked || detail.status !== 'SCHEDULED') && (
                  <div className="rad-done-badge">✓<span>Preparation {detail.status === 'SCHEDULED' ? 'Ready' : 'Completed'}</span>
                    {detail.prep?.by && <small>{who(detail.prep.by)} · {when(detail.prep.at)}</small>}
                  </div>
                )}
              </div>
              {msg && <p className={msg.ok ? 'rad-ok' : 'error-text'}>{msg.text}</p>}
              <div className="rad-actions">
                <button type="button" disabled={busy || !['SCHEDULED', 'PREPARED'].includes(detail.status)} onClick={save}>✓ Save - Prepared</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
