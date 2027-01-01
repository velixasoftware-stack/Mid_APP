import { useState } from 'react';
import { Link } from 'react-router-dom';
import { patientLabel } from '../utils/format';
import { OUTSOURCE_STATUS, openOutsourceReport } from '../utils/outsourceReport';

const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

// The reports outside labs sent back for an order's tests, each printed as it
// is on its lab's letterhead. On its own when nothing was tested in-house;
// beside: shown above the in-house report (screen only, never printed).
export default function OutsourceReport({ info, beside = false }) {
  const [reports, setReports] = useState(info.reports);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (beside && !reports.length && !info.awaiting.length) return null;

  async function handlePrint(id) {
    setBusy(true); setError('');
    try {
      await openOutsourceReport(info.billId, id);
      setReports((list) => list.map((r) => (r.id === id ? { ...r, status: 'COMPLETED', printedAt: r.printedAt || new Date().toISOString() } : r)));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card no-print" style={{ maxWidth: 760 }}>
      <h3>Outside Lab Report{reports.length === 1 ? '' : 's'} - {info.billNo}</h3>
      {!beside && info.patient && <p><strong>{patientLabel(info.patient)}</strong>{info.patient.umr ? ` · ${info.patient.umr}` : ''}</p>}
      {beside && <p className="cell-sub">These tests were sent to an outside lab, so they are not on the report below - print them separately.</p>}
      {reports.length > 0 && (
        <table>
          <thead><tr><th>Lab</th><th>Tests</th><th>Status</th><th>Uploaded</th><th>Printed</th><th /></tr></thead>
          <tbody>
            {reports.map((r) => (
              <tr key={r.id}>
                <td>{r.labName || '—'}</td>
                <td>{r.tests.join(', ')}</td>
                <td><span className={`badge ${OUTSOURCE_STATUS[r.status]?.badge || ''}`}>{OUTSOURCE_STATUS[r.status]?.label}</span></td>
                <td>{when(r.uploadedAt)}{r.uploadedBy ? ` by ${r.uploadedBy}` : ''}</td>
                <td>{when(r.printedAt)}{r.printedBy ? ` by ${r.printedBy}` : ''}</td>
                <td><button type="button" onClick={() => handlePrint(r.id)} disabled={busy}>Print</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {info.awaiting.length > 0 && (
        <p className="cell-sub">Report awaited: {info.awaiting.map((t) => `${t.testName}${t.labName ? ` (${t.labName})` : ''}`).join(', ')}</p>
      )}
      {error && <p className="error-text">{error}</p>}
      {!beside && (
        <>
          <p style={{ fontSize: 13, color: '#64748b' }}>
            Each report prints exactly as the lab sent it, on that lab&apos;s letterhead. It opens as a PDF in a new tab;
            print it from there. The first print marks its tests Completed.
          </p>
          <Link to="/app/orders"><button type="button" className="secondary">Back to Orders</button></Link>
        </>
      )}
    </div>
  );
}
