import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../api/client';
import { ampm, istToday } from '../../components/RadiologySlotPicker';

export { ampm, istToday };
export const who = (by) => String(by || '').replace(/\s*\([^)]*\)\s*$/, '');
export const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');
export const dateText = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const ageGender = (o) => [o.age != null ? `${o.age} ${String(o.ageUnit || 'Years').charAt(0)}` : null, o.gender ? o.gender.charAt(0) : null].filter(Boolean).join(' / ');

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

/**
 * Opens the report in the lab's normal report format (letterhead, patient
 * box, signature, footer): the published report, or - before it is
 * published - a provisional preview of this exam.
 */
export function openRadReport(o, { provisional = false } = {}) {
  if (!o?.billId) return;
  const url = provisional && o.sampleId ? `/app/report/${o.billId}?provisional=1&ids=${o.sampleId}` : `/app/report/${o.billId}`;
  window.open(url, '_blank');
}

/**
 * Report templates: pick one to fill Findings + Impression (this exam's own
 * test first, then its modality, then the general ones), or save the current
 * text as a new template.
 */
export function TemplatePicker({ exam, findings, impression, onPick }) {
  const [list, setList] = useState([]);
  const [picked, setPicked] = useState('');
  const [note, setNote] = useState(null);
  const load = useCallback(() => api.get('/radiology/templates').then((r) => setList(r.data)).catch(() => setList([])), []);
  useEffect(() => { load(); }, [load]);
  const rank = (t) => (t.testId && t.testId === exam?.testId ? 0 : t.modality && t.modality.toLowerCase() === String(exam?.modality || '').toLowerCase() ? 1 : !t.testId && !t.modality ? 2 : 3);
  const sorted = [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const forThis = sorted.filter((t) => rank(t) < 3);
  const others = sorted.filter((t) => rank(t) === 3);
  const hasText = (h) => String(h || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim() || /<img/i.test(h || '');

  function apply(id) {
    setPicked(id); setNote(null);
    const t = list.find((x) => String(x.id) === String(id));
    if (!t) return;
    if ((hasText(findings) || hasText(impression)) && !window.confirm(`Replace the report text with the template "${t.name}"?`)) { setPicked(''); return; }
    onPick(t);
  }
  async function saveAsTemplate() {
    setNote(null);
    if (!hasText(findings) && !hasText(impression)) { setNote({ ok: false, text: 'Type the findings first, then save them as a template' }); return; }
    const name = window.prompt('Template name', exam?.testName ? `${exam.testName} - Normal` : '');
    if (!name || !name.trim()) return;
    const forTest = window.confirm(`Use this template only for "${exam?.testName}"?\n\nOK = only this test   ·   Cancel = every ${exam?.modality || 'radiology'} exam`);
    try {
      const { data } = await api.post('/radiology/templates', { name: name.trim(), testId: forTest ? exam?.testId : null, modality: exam?.modality || null, findings, impression });
      setNote({ ok: true, text: data.message }); load();
    } catch (err) { setNote({ ok: false, text: err.response?.data?.message || 'Could not save the template' }); }
  }
  return (
    <div className="rad-tpl">
      <label><span>Template</span>
        <select value={picked} onChange={(e) => apply(e.target.value)}>
          <option value="">{list.length ? '- Choose a template -' : 'No templates yet'}</option>
          {forThis.length > 0 && <optgroup label={`For ${exam?.testName || 'this exam'}`}>{forThis.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>}
          {others.length > 0 && <optgroup label="Other templates">{others.map((t) => <option key={t.id} value={t.id}>{t.name}{t.testName ? ` (${t.testName})` : t.modality ? ` (${t.modality})` : ''}</option>)}</optgroup>}
        </select>
      </label>
      <button type="button" className="secondary" onClick={saveAsTemplate}>＋ Save as Template</button>
      {note && <span className={note.ok ? 'rad-ok' : 'error-text'}>{note.text}</span>}
    </div>
  );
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
