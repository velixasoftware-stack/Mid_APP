import { useEffect, useState } from 'react';
import api from '../api/client';

export const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const pretty = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
const ampm = (t) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
export const slotText = (s) => (s?.date ? `${new Date(`${s.date}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}, ${ampm(s.time)}` : '');
export { ampm };

/**
 * Radiology booking: pick the date and a free slot of the test's modality
 * (CT, MRI, USG ... set up under Radiology > Setup). Used at billing and when
 * a radiology test is added to an order.
 */
export default function RadiologySlotPicker({ testId, testName, value, onPick, onClose }) {
  const [date, setDate] = useState(value?.date || istToday());
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState(value?.date === date ? value?.time : '');

  useEffect(() => {
    setData(null); setError('');
    api.get('/radiology/slots', { params: { testId, date } })
      .then((r) => setData(r.data))
      .catch((err) => setError(err.response?.data?.message || 'Could not load the slots'));
  }, [testId, date]);

  const free = (data?.slots || []).filter((s) => s.free > 0).length;
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card rad-picker" style={{ textAlign: 'left' }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ marginBottom: 2 }}>📅 Book slot</h2>
        <div className="cell-sub" style={{ marginBottom: 10 }}>{testName}{data?.modality ? ` · ${data.modality}` : ''}</div>
        <label><span>Date</span>
          <input type="date" value={date} min={istToday()} onChange={(e) => { setDate(e.target.value); setPicked(''); }} />
        </label>
        <div className="rad-picker-head">
          <strong>{pretty(date)}</strong>
          {data && <span className="cell-sub">{free} of {data.slots.length} slots free · {data.setup.slotMinutes} min each</span>}
        </div>
        {error && <p className="error-text">{error}</p>}
        {!data && !error && <p className="cell-sub">Loading slots…</p>}
        {data && data.slots.length === 0 && <p className="cell-sub">No slots set up for {data.modality}. Set its timings under Radiology → Setup.</p>}
        {data && data.slots.length > 0 && (
          <div className="rad-slots">
            {data.slots.filter((s) => !s.past).length === 0 && <p className="cell-sub">No more slots today — pick another date.</p>}
            {data.slots.filter((s) => !s.past).map((s) => (
              <button key={s.time} type="button" disabled={s.free <= 0}
                className={`rad-slot${picked === s.time ? ' picked' : ''}${s.past ? ' past' : ''}`}
                title={s.past ? 'Time passed' : s.free <= 0 ? 'Full' : `${s.free} of ${s.capacity} free`}
                onClick={() => setPicked(s.time)}>
                {ampm(s.time)}
                {s.capacity > 1 && !s.past && <small>{s.free}/{s.capacity}</small>}
                {s.free <= 0 && !s.past && <small>Full</small>}
              </button>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <button type="button" disabled={!picked} onClick={() => onPick({ date, time: picked })}>Book {picked ? ampm(picked) : 'slot'}</button>
          <button type="button" className="secondary" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
