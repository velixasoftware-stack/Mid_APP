import { useState } from 'react';

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: '2-digit', hour: 'numeric', minute: '2-digit' }) : '—');
const who = (by) => String(by || '—').replace(/\s*\([^)]*\)\s*$/, ''); // "kiran (CLI0001)" -> "kiran"

/**
 * Reports: the money done after billing, one tab each - Due Collected, Post
 * Discount, Due Pending, Refunds, Test / Bill Cancellations. `movements` is
 * /reports/money-movements (by the date each was done); `outstanding` is
 * /reports/outstanding (bills still due).
 */
export default function MoneyTabs({ movements, outstanding }) {
  const [tab, setTab] = useState('dues');
  const m = movements || { dues: [], discounts: [], refunds: [], testCancellations: [], billCancellations: [] };
  const total = (list, key = 'amount') => list.reduce((a, x) => a + Number(x[key] || 0), 0);
  const TABS = [
    ['dues', 'Due Collected', m.dues.length, total(m.dues)],
    ['discounts', 'Post Discount', m.discounts.length, total(m.discounts.filter((d) => !d.cancelled))],
    ['pending', 'Due Pending', outstanding.length, total(outstanding, 'outstanding')],
    ['refunds', 'Refunds', m.refunds.length, total(m.refunds)],
    ['cancel', 'Test / Bill Cancellations', m.testCancellations.length + m.billCancellations.length, null],
  ];
  const empty = (cols, text) => <tr><td colSpan={cols} className="cell-sub">{text}</td></tr>;

  return (
    <div className="card">
      <div className="mt-tabs" role="tablist">
        {TABS.map(([key, label, n, amt]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={`mt-tab${tab === key ? ' active' : ''}`} onClick={() => setTab(key)}>
            {label}<span className="mt-count">{n}</span>{amt !== null && n > 0 && <small>{inr(amt)}</small>}
          </button>
        ))}
      </div>
      {m.scope === 'own' && <p className="cell-sub" style={{ margin: '0 0 8px' }}>Showing only what you did yourself.</p>}

      {tab === 'dues' && (
        <table>
          <thead><tr><th>Date</th><th>Bill No</th><th>Patient</th><th>Amount</th><th>Mode</th><th>Reference</th><th>Collected by</th></tr></thead>
          <tbody>
            {m.dues.map((d, i) => <tr key={i}><td>{when(d.date)}</td><td>{d.billNo}</td><td>{d.patient}<div className="cell-sub">{d.umr}</div></td><td><b>{inr(d.amount)}</b></td><td>{d.mode}</td><td>{d.reference || '—'}</td><td>{who(d.by)}</td></tr>)}
            {m.dues.length === 0 && empty(7, 'No due payments collected in this period.')}
          </tbody>
        </table>
      )}
      {tab === 'discounts' && (
        <table>
          <thead><tr><th>Date</th><th>Bill No</th><th>Patient</th><th>Discount</th><th>Off the due</th><th>Paid back</th><th>Reason</th><th>Given by</th><th>Status</th></tr></thead>
          <tbody>
            {m.discounts.map((d, i) => (
              <tr key={i} style={d.cancelled ? { opacity: 0.55 } : undefined}>
                <td>{when(d.date)}</td><td>{d.billNo}</td><td>{d.patient}<div className="cell-sub">{d.umr}</div></td><td><b>{inr(d.amount)}</b></td>
                <td>{inr(d.fromDue)}</td><td>{inr(d.amount - d.fromDue)} {d.amount - d.fromDue > 0 && <span className="cell-sub">({d.mode})</span>}</td>
                <td>{d.reason}</td><td>{who(d.by)}</td><td>{d.cancelled ? 'Cancelled' : 'Active'}</td>
              </tr>
            ))}
            {m.discounts.length === 0 && empty(9, 'No post-billing discounts in this period.')}
          </tbody>
        </table>
      )}
      {tab === 'pending' && (
        <table>
          <thead><tr><th>Bill No</th><th>Patient</th><th>Total</th><th>Discount</th><th>Paid</th><th>Refunded</th><th>Post-Billing Discount</th><th>Due Pending</th></tr></thead>
          <tbody>
            {outstanding.map((o) => (
              <tr key={o.billNo}>
                <td>{o.billNo}</td><td>{o.patient}</td><td>{inr(o.totalAmount)}</td><td>{inr(o.discount)}</td><td>{inr(o.paidAmount)}</td>
                <td>{inr(o.refundedAmount)}</td><td>{inr(o.postDiscountAmount)}</td><td><b style={{ color: '#c2410c' }}>{inr(o.outstanding)}</b></td>
              </tr>
            ))}
            {outstanding.length === 0 && empty(8, 'No bills with a pending due.')}
          </tbody>
        </table>
      )}
      {tab === 'refunds' && (
        <table>
          <thead><tr><th>Date</th><th>Bill No</th><th>Patient</th><th>Test</th><th>Amount</th><th>Mode</th><th>Reason</th><th>Refunded by</th></tr></thead>
          <tbody>
            {m.refunds.map((r, i) => <tr key={i}><td>{when(r.date)}</td><td>{r.billNo}</td><td>{r.patient}<div className="cell-sub">{r.umr}</div></td><td>{r.test || '—'}</td><td><b>{inr(r.amount)}</b></td><td>{r.mode}</td><td>{r.reason || '—'}</td><td>{who(r.by)}</td></tr>)}
            {m.refunds.length === 0 && empty(8, 'No refunds in this period.')}
          </tbody>
        </table>
      )}
      {tab === 'cancel' && (
        <>
          <h4 className="mt-sub">Bill Cancellations <span className="cell-sub">(every test on the bill cancelled)</span></h4>
          <table>
            <thead><tr><th>Date</th><th>Bill No</th><th>Patient</th><th>Tests</th><th>Cancelled by</th></tr></thead>
            <tbody>
              {m.billCancellations.map((b, i) => <tr key={i}><td>{when(b.date)}</td><td>{b.billNo}</td><td>{b.patient}<div className="cell-sub">{b.umr}</div></td><td>{b.tests}</td><td>{who(b.by)}</td></tr>)}
              {m.billCancellations.length === 0 && empty(5, 'No whole bills cancelled in this period.')}
            </tbody>
          </table>
          <h4 className="mt-sub">Test Cancellations</h4>
          <table>
            <thead><tr><th>Date</th><th>Bill No</th><th>Patient</th><th>Test</th><th>Price</th><th>Cancelled by</th></tr></thead>
            <tbody>
              {m.testCancellations.map((c, i) => <tr key={i}><td>{when(c.date)}</td><td>{c.billNo}</td><td>{c.patient}<div className="cell-sub">{c.umr}</div></td><td>{c.test}</td><td>{inr(c.price)}</td><td>{who(c.by)}</td></tr>)}
              {m.testCancellations.length === 0 && empty(6, 'No tests cancelled in this period.')}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
