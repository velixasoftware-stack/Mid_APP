import { useEffect, useMemo, useRef, useState } from 'react';

/**
 * The worklists' filter bar (Sample Collection, Result Entry, Quality Review,
 * Doctor Approval): department, dates, and - only when they apply - billing
 * location (several at once; only locations with tests waiting), client
 * (payor) and referring doctor (with mobile).
 */
export const EMPTY_FILTERS = { dept: '', from: '', to: '', q: '', locations: [], payorId: '', doctorId: '' };

const istDay = (iso) => (iso ? new Date(new Date(iso).getTime() + 330 * 60000).toISOString().slice(0, 10) : '');
const deptOf = (s) => s.BillItem?.TestMaster?.category?.trim() || 'Other';
const billOf = (s) => s.BillItem?.Bill;

/** Whether a sample passes the filters (search on name / UMR / mobile / order / barcode / accession). */
export function passesFilters(s, f) {
  const bill = billOf(s);
  if (!bill) return false;
  if (f.dept && deptOf(s) !== f.dept) return false;
  const day = bill.walkInDate || istDay(bill.createdAt);
  if (f.from && day < f.from) return false;
  if (f.to && day > f.to) return false;
  if (f.locations.length && !f.locations.includes(s.collectionLocationName || '')) return false;
  if (f.payorId && String(bill.Payor?.id || '') !== f.payorId) return false;
  if (f.doctorId && String(bill.ReferralDoctor?.id || '') !== f.doctorId) return false;
  const q = f.q.trim().toLowerCase();
  if (q && ![bill.Patient?.name, bill.Patient?.umr, bill.Patient?.mobile, bill.billNo, s.barcode, s.accessionNo]
    .filter(Boolean).join(' ').toLowerCase().includes(q)) return false;
  return true;
}

function LocationPicker({ options, value, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const label = value.length === 0 ? 'All billing locations' : value.length === 1 ? value[0] : `${value.length} locations`;
  const toggle = (name) => onChange(value.includes(name) ? value.filter((v) => v !== name) : [...value, name]);
  return (
    <div className="wl-multi" ref={ref}>
      <button type="button" className="wl-multi-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span>{label}</span><span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="wl-multi-menu" role="listbox" aria-multiselectable="true">
          <label className="wl-multi-item">
            <input type="checkbox" checked={value.length === 0} onChange={() => onChange([])} /> All billing locations
          </label>
          {options.map(([name, n]) => (
            <label key={name} className="wl-multi-item">
              <input type="checkbox" checked={value.includes(name)} onChange={() => toggle(name)} />
              <span>{name}</span><small>{n}</small>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export default function WorklistFilters({ samples, filters, onChange, status }) {
  const set = (patch) => onChange({ ...filters, ...patch });
  const list = samples || [];
  const departments = useMemo(() => [...new Set(list.map(deptOf))].sort(), [list]);
  // Billing locations that have tests waiting here (only when tests come from more than one).
  const locations = useMemo(() => {
    const m = new Map();
    for (const s of list) if (s.collectionLocationName) m.set(s.collectionLocationName, (m.get(s.collectionLocationName) || 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [list]);
  const payors = useMemo(() => {
    const m = new Map();
    for (const s of list) { const p = billOf(s)?.Payor; if (p) m.set(p.id, p.name); }
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [list]);
  const doctors = useMemo(() => {
    const m = new Map();
    for (const s of list) { const d = billOf(s)?.ReferralDoctor; if (d) m.set(d.id, d); }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [list]);

  return (
    <div className="rd-filters">
      <select value={filters.dept} onChange={(e) => set({ dept: e.target.value })} aria-label="Department">
        <option value="">All departments</option>
        {departments.map((d) => <option key={d}>{d}</option>)}
      </select>
      <label><span>From</span><input type="date" value={filters.from} onChange={(e) => set({ from: e.target.value })} /></label>
      <label><span>To</span><input type="date" value={filters.to} onChange={(e) => set({ to: e.target.value })} /></label>
      {status && <span className="rd-status">{status}</span>}
      {locations.length > 1 && <LocationPicker options={locations} value={filters.locations} onChange={(v) => set({ locations: v })} />}
      {payors.length > 0 && (
        <select value={filters.payorId} onChange={(e) => set({ payorId: e.target.value })} aria-label="Client">
          <option value="">All clients</option>
          {payors.map(([id, name]) => <option key={id} value={String(id)}>{name}</option>)}
        </select>
      )}
      {doctors.length > 0 && (
        <select value={filters.doctorId} onChange={(e) => set({ doctorId: e.target.value })} aria-label="Ref Doctor" className="wl-doctor">
          <option value="">All ref doctors</option>
          {doctors.map((d) => <option key={d.id} value={String(d.id)}>{d.name}{d.mobile ? ` · ${d.mobile}` : ''}</option>)}
        </select>
      )}
    </div>
  );
}
