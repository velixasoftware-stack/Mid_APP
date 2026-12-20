import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../api/client';
import { ampm, istToday } from '../../components/RadiologySlotPicker';

export { ampm, istToday };
export const who = (by) => String(by || '').replace(/\s*\([^)]*\)\s*$/, '');
export const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');
export const dateText = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const ageGender = (o) => [o.age != null ? `${o.age} ${String(o.ageUnit || 'Years').charAt(0)}` : null, o.gender ? o.gender.charAt(0) : null].filter(Boolean).join(' / ');
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const STATUS_LABEL = {
  SCHEDULED: 'Scheduled', PREPARED: 'Prepared', ACQUIRED: 'To be reported', VERIFIED: 'To authenticate', APPROVED: 'Published',
};

/** The worklist of one stage, with date / modality / search filters. */
export function useRadOrders(stage, { datedByDefault = true } = {}) {
  const [date, setDate] = useState(datedByDefault ? istToday() : '');
  const [modality, setModality] = useState('');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/radiology/orders', { params: { stage, ...(date ? { date } : {}) } });
      setRows(data);
    } catch { setRows([]); } finally { setLoading(false); }
  }, [stage, date]);
  useEffect(() => { load(); }, [load]);
  const modalities = useMemo(() => [...new Set(rows.map((r) => r.modality).filter(Boolean))].sort(), [rows]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (!modality || r.modality === modality)
      && (!q || `${r.patient} ${r.umr} ${r.billNo} ${r.testName} ${r.tokenNo}`.toLowerCase().includes(q)));
  }, [rows, modality, search]);
  return { date, setDate, modality, setModality, search, setSearch, rows, shown, modalities, loading, load };
}

/** Left side of every radiology screen: filters + the list. */
export function RadWorklist({ title, list, selectedId, onSelect, statusText, allowAllDates = false, extraFilter = null, checkable = null }) {
  const { date, setDate, modality, setModality, search, setSearch, shown, modalities, loading } = list;
  return (
    <div className="card rad-list">
      <div className="rad-filters">
        <label><span>Date</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        {allowAllDates && date && <button type="button" className="secondary rad-all-days" onClick={() => setDate('')}>All days</button>}
        <label><span>Modality</span>
          <select value={modality} onChange={(e) => setModality(e.target.value)}>
            <option value="">All</option>
            {modalities.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>
        {extraFilter}
      </div>
      <input className="rad-search" placeholder="Search patient, UMR, order no, token…" value={search} onChange={(e) => setSearch(e.target.value)} />
      <h4 className="rad-list-title">{title} ({shown.length}){!date && allowAllDates ? <span className="cell-sub"> · all days</span> : null}</h4>
      <div className="rad-list-body">
        <table className="rad-table">
          <thead><tr>{checkable && <th style={{ width: 28 }} />}<th>Token</th><th>Time</th><th>Order No</th><th>Patient</th><th>Exam</th>{statusText && <th />}</tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className={r.id === selectedId ? 'sel' : undefined} onClick={() => onSelect(r)}>
                {checkable && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={checkable.has(r.id)} onChange={() => checkable.toggle(r.id)} /></td>}
                <td><span className="rad-token">{r.tokenNo}</span></td>
                <td className="cell-sub">{date ? ampm(r.slotTime) || '—' : `${dateText(r.slotDate).slice(0, 6)} ${ampm(r.slotTime)}`}</td>
                <td>{r.billNo}</td>
                <td><strong>{r.patient}</strong><div className="cell-sub">{r.umr}</div></td>
                <td>{r.testName}<div className="cell-sub">{r.modality}</div></td>
                {statusText && <td>{statusText(r)}</td>}
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={7} className="cell-sub">{loading ? 'Loading…' : 'Nothing here.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The selected patient / exam strip at the top of the right side. */
export function PatientStrip({ o, right = null }) {
  return (
    <div className="rad-strip">
      <div className="rad-avatar">👤</div>
      <div className="rad-strip-main">
        <strong>{o.patient}</strong>
        <div className="cell-sub">UMR: {o.umr} · Order: {o.billNo} · {ageGender(o)}</div>
        <div className="rad-strip-exam">Exam: <b>{o.testName}</b> · Modality: <b>{o.modality}</b>{o.refDoctor ? <> · Ref. Dr: {o.refDoctor}</> : null}</div>
      </div>
      <div className="rad-strip-side">
        <div className="rad-token-big"><span>TOKEN</span><b>{o.tokenNo}</b></div>
        <div className="cell-sub">{dateText(o.slotDate)}{o.slotTime ? `, ${ampm(o.slotTime)}` : ''}</div>
        {right}
      </div>
    </div>
  );
}

/** Opens the printable radiology report. */
export function printRadReport(o, labName) {
  const win = window.open('', '_blank', 'width=900,height=760');
  if (!win) return;
  const para = (t) => esc(t || '-').replace(/\n/g, '<br>');
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(o.testName)} - ${esc(o.patient)}</title>
<style>body{font-family:Arial,sans-serif;margin:28px;color:#111}h1{font-size:20px;margin:0}h2{text-align:center;font-size:17px;margin:18px 0 10px;letter-spacing:1px}
.info{width:100%;border-collapse:collapse;font-size:13px;border:1px solid #999}.info td{padding:5px 8px}.info td.k{color:#444;width:120px}
h3{font-size:14px;margin:18px 0 6px}.txt{font-size:13.5px;line-height:1.55}.sign{display:flex;justify-content:space-between;margin-top:46px;font-size:12.5px}
.head{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #111;padding-bottom:8px}</style></head><body>
<div class="head"><h1>${esc(labName || '')}</h1><span style="font-size:12px">Order No: ${esc(o.billNo)}</span></div>
<h2>RADIOLOGY REPORT</h2>
<table class="info"><tr><td class="k">Patient Name</td><td><b>${esc(o.patient)}</b></td><td class="k">UMR</td><td>${esc(o.umr)}</td></tr>
<tr><td class="k">Age / Gender</td><td>${esc(ageGender(o))}</td><td class="k">Token</td><td>${esc(o.tokenNo)}</td></tr>
<tr><td class="k">Exam</td><td>${esc(o.testName)}</td><td class="k">Study Date</td><td>${esc(dateText(o.slotDate))}${o.slotTime ? `, ${esc(ampm(o.slotTime))}` : ''}</td></tr>
<tr><td class="k">Modality</td><td>${esc(o.modality)}</td><td class="k">Ref. Doctor</td><td>${esc(o.refDoctor || '-')}</td></tr></table>
<h3>FINDINGS:</h3><div class="txt">${para(o.report?.findings)}</div>
<h3>IMPRESSION:</h3><div class="txt"><b>${para(o.report?.impression)}</b></div>
<div class="sign"><span>${o.verifiedBy ? `Reported by: ${esc(who(o.verifiedBy))}` : ''}</span><span>${o.approvedBy ? `Authenticated by: ${esc(who(o.approvedBy))}<br>${esc(when(o.approvedAt))}` : ''}</span></div>
<script>window.onload=function(){setTimeout(function(){window.print()},200)}</script></body></html>`);
  win.document.close();
}

/** Delivery tick boxes (Authentication, and a doctor's Verify & Approve). */
export function DeliveryOptions({ value, onChange }) {
  const set = (k) => (e) => onChange({ ...value, [k]: e.target.checked });
  return (
    <div className="rad-delivery">
      <strong>Delivery</strong>
      <label><input type="checkbox" checked={!!value.whatsapp} onChange={set('whatsapp')} /> WhatsApp</label>
      <label><input type="checkbox" checked={!!value.email} onChange={set('email')} /> Email</label>
      <label><input type="checkbox" checked={!!value.print} onChange={set('print')} /> Print</label>
    </div>
  );
}
