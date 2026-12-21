import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { istToday, ampm, dateText, who, when, ageGender, openRadReport } from './common';

/** Where each exam is in the radiology flow. */
const STAGE = {
  SCHEDULED: { text: 'Scheduled', cls: 'st-pending' },
  PREPARED: { text: 'Prepared', cls: 'st-ready' },
  ACQUIRED: { text: 'To be reported', cls: 'st-draft' },
  VERIFIED: { text: 'To authenticate', cls: 'st-draft' },
  APPROVED: { text: 'Completed', cls: 'st-done' },
};

/**
 * Radiology Patients: every radiology exam in a date range - pending and
 * completed - with its stage. Published reports can be viewed here, and
 * revoked (with a reason, within 5 days) by users with "Radiology: Revoke
 * Report": the report goes back to Report Authentication to be corrected.
 */
export default function RadPatients() {
  const { auth } = useAuth();
  const canRevoke = !!auth?.user?.isAdmin || (auth?.user?.screens || []).includes('rad-revoke');
  const [from, setFrom] = useState(istToday());
  const [to, setTo] = useState(istToday());
  const [show, setShow] = useState('ALL');
  const [modality, setModality] = useState('');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState(null);
  const [revoking, setRevoking] = useState(null); // the row being revoked
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const { data } = await api.get('/radiology/patients', { params: { from, to, show } });
      setRows(data.rows);
    } catch (err) { setRows([]); setError(err.response?.data?.message || 'Could not load'); } finally { setLoading(false); }
  }, [from, to, show]);
  useEffect(() => { load(); }, [load]);

  const modalities = useMemo(() => [...new Set(rows.map((r) => r.modality).filter(Boolean))].sort(), [rows]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (!modality || r.modality === modality)
      && (!q || `${r.patient} ${r.umr} ${r.billNo} ${r.testName} ${r.tokenNo} ${r.mobile || ''}`.toLowerCase().includes(q)));
  }, [rows, modality, search]);
  const completed = shown.filter((r) => r.status === 'APPROVED').length;

  async function doRevoke(e) {
    e.preventDefault();
    if (!reason.trim()) return;
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post(`/radiology/orders/${revoking.id}/revoke`, { reason: reason.trim() });
      setMsg({ ok: true, text: data.message });
      setRevoking(null); setReason('');
      await load();
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not revoke' }); } finally { setBusy(false); }
  }
  const revokeOpen = (r) => r.status === 'APPROVED' && r.canRevokeUntil && new Date(r.canRevokeUntil) > new Date();

  return (
    <div className="rad-page">
      <div className="rad-title"><h2>Radiology Patients</h2><span className="cell-sub">All radiology exams - pending and completed</span></div>
      <div className="card">
        <div className="rad-filters rp-filters">
          <label><span>From</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label><span>To</span><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
          <label><span>Show</span>
            <select value={show} onChange={(e) => setShow(e.target.value)}>
              <option value="ALL">All patients</option>
              <option value="PENDING">Pending</option>
              <option value="COMPLETED">Completed</option>
            </select>
          </label>
          <label><span>Modality</span>
            <select value={modality} onChange={(e) => setModality(e.target.value)}>
              <option value="">All</option>
              {modalities.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className="rp-search"><span>Search</span><input placeholder="Patient, UMR, mobile, order no, token…" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        </div>
        <div className="rp-counts">
          <span><b>{shown.length}</b> exams</span>
          <span className="st-done"><b>{completed}</b> completed</span>
          <span className="st-pending"><b>{shown.length - completed}</b> pending</span>
        </div>
        {error && <p className="error-text">{error}</p>}
        {msg && <p className={msg.ok ? 'rad-ok' : 'error-text'}>{msg.text}</p>}
        <div className="rp-table-wrap">
          <table className="rad-table rp-table">
            <thead>
              <tr><th>Token</th><th>Slot</th><th>Order No</th><th>Patient</th><th>Exam</th><th>Stage</th><th>Reported / Published</th><th /></tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="rp-row">
                  <td><span className="rad-token">{r.tokenNo}</span></td>
                  <td className="cell-sub">{dateText(r.slotDate).slice(0, 6)}<br />{ampm(r.slotTime)}</td>
                  <td>{r.billNo}</td>
                  <td><strong>{r.patient}</strong><div className="cell-sub">{r.umr} · {ageGender(r)}{r.mobile ? ` · ${r.mobile}` : ''}</div></td>
                  <td>{r.testName}<div className="cell-sub">{r.modality}</div></td>
                  <td>
                    <span className={`rad-st ${STAGE[r.status]?.cls || ''}`}>{STAGE[r.status]?.text || r.status}</span>
                    {r.revokedHistory.length > 0 && (
                      <div className="rp-revoked" title={r.revokedHistory.map((h) => `${when(h.at)} by ${who(h.by)}: ${h.reason}`).join('\n')}>
                        {r.status === 'APPROVED' ? 'Revoked earlier' : 'Revoked'} {r.revokedHistory.length > 1 ? `${r.revokedHistory.length}×` : ''} · {r.revokedHistory[r.revokedHistory.length - 1].reason}
                      </div>
                    )}
                  </td>
                  <td className="cell-sub">
                    {r.verifiedAt ? <>Reported: {who(r.verifiedBy)}, {when(r.verifiedAt)}</> : '—'}
                    {r.approvedAt && <><br />Published: {who(r.approvedBy)}, {when(r.approvedAt)}</>}
                  </td>
                  <td className="rp-actions">
                    {r.status === 'APPROVED' && <button type="button" className="secondary" onClick={() => openRadReport(r)}>View Report</button>}
                    {canRevoke && revokeOpen(r) && (
                      <button type="button" className="rp-revoke" onClick={() => { setRevoking(r); setReason(''); setMsg(null); }}>Revoke</button>
                    )}
                  </td>
                </tr>
              ))}
              {shown.length === 0 && <tr><td colSpan={8} className="cell-sub">{loading ? 'Loading…' : 'No radiology exams for these dates.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {revoking && (
        <div className="modal-overlay" onClick={() => !busy && setRevoking(null)}>
          <form className="modal-card rp-modal" onClick={(e) => e.stopPropagation()} onSubmit={doRevoke}>
            <h3 style={{ marginTop: 0 }}>Revoke report</h3>
            <p className="cell-sub" style={{ marginTop: 0 }}>
              <b>{revoking.patient}</b> · {revoking.testName} · Order {revoking.billNo} · Token {revoking.tokenNo}
            </p>
            <p style={{ fontSize: 13 }}>
              The published report is withdrawn and goes back to <b>Report Authentication</b>, where it can be corrected
              (or sent back to the radiologist) and published again.
            </p>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontWeight: 700, fontSize: 13 }}>Reason *</span>
              <textarea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong side mentioned in findings" required autoFocus />
            </label>
            {msg && !msg.ok && <p className="error-text">{msg.text}</p>}
            <div className="rad-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => setRevoking(null)}>Cancel</button>
              <button type="submit" className="rp-revoke" disabled={busy || !reason.trim()}>{busy ? 'Revoking…' : 'Revoke Report'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
