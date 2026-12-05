import { useEffect, useMemo, useState } from 'react';
import api from '../api/client';

// Colour per kind of event, so the money / lab / problem steps stand out.
function toneOf(event) {
  if (/cancel|revok|refund/i.test(event)) return { dot: '#ef4444', bg: '#fef2f2' };
  if (/discount|due payment/i.test(event)) return { dot: '#f59e0b', bg: '#fffbeb' };
  if (/released/i.test(event)) return { dot: '#22c55e', bg: '#f0fdf4' };
  if (/verified/i.test(event)) return { dot: '#14b8a6', bg: '#f0fdfa' };
  if (/message/i.test(event)) return { dot: '#8b5cf6', bg: '#f5f3ff' };
  if (/created|added/i.test(event)) return { dot: '#0f172a', bg: '#f8fafc' };
  return { dot: '#3b82f6', bg: '#eff6ff' };
}
const when = (d) => new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
const FILTERS = [['', 'All'], ['money', 'Billing & money'], ['lab', 'Lab steps'], ['problem', 'Cancellations & revokes']];
const inFilter = (e, f) => !f
  || (f === 'money' && /order created|test added|refund|due payment|discount|cancelled/i.test(e.event))
  || (f === 'lab' && /collected|received|results|verified|released|revoked/i.test(e.event))
  || (f === 'problem' && /cancel|revok|refund/i.test(e.event));

/**
 * An order's full history (Orders > Audit trail): who did what and when, from
 * creating the order to releasing the report, including cancellations,
 * refunds, post-billing discounts, revokes and patient messages. The same step
 * done for several tests together (e.g. one Release click) is one line.
 */
export default function AuditTrail({ billId, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');

  useEffect(() => {
    api.get(`/billing/bills/${billId}/audit`).then((r) => setData(r.data)).catch((err) => setError(err.response?.data?.message || 'Failed to load the audit trail'));
  }, [billId]);

  // Same event, same person, within a few seconds = one line with all the tests.
  const rows = useMemo(() => {
    const out = [];
    for (const e of (data?.events || []).filter((x) => inFilter(x, filter))) {
      const last = out[out.length - 1];
      if (last && last.event === e.event && last.by === e.by && last.detailKey === (e.test ? '' : e.detail)
        && Math.abs(new Date(e.at) - new Date(last.at)) < 10 * 1000 && e.test && last.tests.length) {
        last.tests.push(e.test);
        if (e.detail) last.details.push(e.detail);
      } else {
        out.push({ ...e, tests: e.test ? [e.test] : [], details: e.detail ? [e.detail] : [], detailKey: e.test ? '' : e.detail });
      }
    }
    return out;
  }, [data, filter]);

  return (
    <div className="modal-backdrop audit-trail-backdrop" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', zIndex: 300, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 16, overflowY: 'auto' }}>
      <div className="card audit-trail" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 920, width: '100%', marginTop: 30 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0 }}>Audit trail {data ? `- Order ${data.billNo}` : ''}</h3>
            {data && <div className="cell-sub">{data.patientName} · {data.events.length} event(s)</div>}
          </div>
          <div className="no-print" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <select value={filter} onChange={(e) => setFilter(e.target.value)} style={{ width: 'auto' }}>
              {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <button type="button" className="secondary" onClick={() => window.print()}>Print</button>
            <button type="button" className="secondary" onClick={onClose}>Close</button>
          </div>
        </div>
        {error && <p className="error-text">{error}</p>}
        {!data && !error && <p className="cell-sub">Loading…</p>}
        {data && (
          <div style={{ marginTop: 12, position: 'relative' }}>
            {rows.map((r, i) => {
              const tone = toneOf(r.event);
              return (
                <div key={`${r.at}-${i}`} style={{ display: 'flex', gap: 12, padding: '8px 10px', borderRadius: 8, background: tone.bg, marginBottom: 6, alignItems: 'flex-start' }}>
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: tone.dot, marginTop: 5, flexShrink: 0 }} />
                  <div style={{ minWidth: 170, fontSize: 12.5, color: '#475569' }}>{when(r.at)}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div><strong>{r.event}</strong>{r.tests.length > 0 && <span className="cell-sub"> - {r.tests.join(', ')}</span>}</div>
                    {r.details.length > 0 && <div className="cell-sub" style={{ overflowWrap: 'anywhere' }}>{[...new Set(r.details)].join(' · ')}</div>}
                  </div>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: '#0f172a', whiteSpace: 'nowrap' }}>{r.by}</div>
                </div>
              );
            })}
            {rows.length === 0 && <p className="cell-sub">No events{filter ? ' for this filter' : ''}.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
