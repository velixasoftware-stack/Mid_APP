import { useState } from 'react';
import api from '../api/client';
import { patientLabel } from '../utils/format';
import { OUTSOURCE_STATUS, openOutsourceReport, reportUploadStatus } from '../utils/outsourceReport';
import { testStatusKey, testStatusLabel } from './TestStatus';

/** Tick boxes for some of an order's tests, with Select all. */
function TestChecklist({ tests, selected, onChange, note, disabledReason }) {
  const usable = tests.filter((t) => !disabledReason(t));
  const allOn = usable.length > 0 && usable.every((t) => selected.includes(t.id));
  const toggle = (id) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <div className="send-out-tests">
      {usable.length > 1 && (
        <label className="send-out-test all">
          <input type="checkbox" checked={allOn} onChange={() => onChange(allOn ? [] : usable.map((t) => t.id))} />
          <span className="name">Select all ({usable.length})</span>
        </label>
      )}
      {tests.map((t) => {
        const reason = disabledReason(t);
        return (
          <label key={t.id} className={`send-out-test${reason ? ' disabled' : ''}`} title={reason || t.testName}>
            <input type="checkbox" checked={selected.includes(t.id)} disabled={!!reason} onChange={() => toggle(t.id)} />
            <span className="name">{t.testName}</span>
            <span className="note">{reason || note(t)}</span>
          </label>
        );
      })}
    </div>
  );
}

/**
 * Send Out (Orders): tick the tests that go to an outside lab, upload the
 * report that lab sends back against the tests it covers, and print it. The
 * order's other tests carry on in-house. reload: refreshes the orders list.
 */
export default function SendOutDialog({ bill, labs, reload, onClose }) {
  const [sendIds, setSendIds] = useState([]);
  const [labId, setLabId] = useState('');
  const [reportIds, setReportIds] = useState([]);
  const [file, setFile] = useState(null);
  const [fileKey, setFileKey] = useState(0); // remounts the file box, to empty it after an upload
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // In billing order, so the rows never jump when the list is refreshed.
  const tests = bill.tests.filter((t) => testStatusKey(t) !== 'CANCELLED').sort((a, b) => a.id - b.id);
  const sent = tests.filter((t) => t.outsource);
  const reports = bill.outsource?.reports || [];
  // One report comes from one lab: ticking a test limits the rest to its lab.
  const reportLab = sent.find((t) => reportIds.includes(t.id))?.outsource.labId;
  const awaited = sent.filter((t) => !t.outsource.reportId);
  const selectedSent = tests.some((t) => sendIds.includes(t.id) && t.outsource);

  // Runs one step, then refreshes the list (and with it this order).
  async function step(action, done) {
    if (busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await action();
      setMessage(done);
      await reload();
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  const count = (n) => `${n} test${n === 1 ? '' : 's'}`;

  function send(toLabId) {
    const lab = labs.find((l) => String(l.id) === toLabId);
    step(async () => {
      await api.put(`/billing/bills/${bill.id}/outsource`, { itemIds: sendIds, outsourceLabId: toLabId || null });
      setReportIds((ids) => ids.filter((id) => !sendIds.includes(id)));
      setSendIds([]);
    }, lab ? `${count(sendIds.length)} marked as sent to ${lab.name}.` : `${count(sendIds.length)} back to in-house testing.`);
  }

  function upload() {
    const fd = new FormData();
    fd.append('itemIds', JSON.stringify(reportIds));
    fd.append('report', file);
    step(async () => {
      await api.post(`/billing/bills/${bill.id}/outsource/report`, fd);
      setReportIds([]); setFile(null); setFileKey((k) => k + 1);
    }, `Report uploaded for ${count(reportIds.length)}. Print it below to finish.`);
  }

  function removeReport(r) {
    const printed = r.printedAt ? ' It has already been printed.' : '';
    if (!window.confirm(`Delete the uploaded report for ${r.tests.join(', ')}?${printed} The file is removed for good and must be uploaded again.`)) return;
    step(() => api.delete(`/billing/bills/${bill.id}/outsource/reports/${r.id}`),
      `Report deleted. Upload the report again for ${r.tests.join(', ')}.`);
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card send-out-dialog" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">×</button>
        <h2>Send Out - {bill.billNo}</h2>
        <p className="send-out-intro">
          {patientLabel(bill.patient)} · {count(tests.length)}{sent.length ? ` · ${sent.length} sent out` : ''}.
          Tick the tests that go to an outside lab - they need no collection or result entry here. The others
          continue in-house as usual.
        </p>
        {error && <p className="error-text">{error}</p>}
        {message && <p className="success-text">{message}</p>}

        <h4>1. Tests to send</h4>
        {labs.length === 0 ? (
          <p className="cell-sub">No outside labs yet - add them in Report Branding &gt; Outside Labs.</p>
        ) : (
          <>
            <TestChecklist
              tests={tests} selected={sendIds} onChange={setSendIds}
              disabledReason={(t) => (t.outsource?.reportId ? `${t.outsource.labName || 'Outside lab'} - report uploaded`
                : t.isRadiology ? 'Radiology exam - done here'
                  : t.status === 'RELEASED' ? 'Released in-house' : '')}
              note={(t) => (t.outsource ? `Sent to ${t.outsource.labName || 'outside lab'}` : `In-house - ${testStatusLabel(testStatusKey(t))}`)}
            />
            <div className="send-out-row">
              <select value={labId} onChange={(e) => setLabId(e.target.value)} aria-label="Outside lab">
                <option value="">Choose the lab…</option>
                {labs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
              <button type="button" onClick={() => send(labId)} disabled={busy || !labId || sendIds.length === 0}>
                Send{sendIds.length ? ` ${count(sendIds.length)}` : ''}
              </button>
              {selectedSent && (
                <button type="button" className="secondary" onClick={() => send('')} disabled={busy}>Back to in-house</button>
              )}
            </div>
          </>
        )}

        {sent.length > 0 && (
          <>
            <h4>Report status - {sent.length - awaited.length} of {sent.length} uploaded</h4>
            <div className="send-out-tests">
              {sent.map((t) => {
                const status = reportUploadStatus(t.outsource);
                const report = reports.find((r) => r.id === t.outsource.reportId);
                return (
                  <div key={t.id} className="send-out-test send-out-status">
                    <span className="name">
                      {t.testName}
                      <span className="cell-sub">
                        {t.outsource.labName || 'Outside lab'}
                        {report?.uploadedAt ? ` · ${new Date(report.uploadedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}
                      </span>
                    </span>
                    <span className={`badge ${status.badge}`}>{status.label}</span>
                    {report && (
                      <>
                        <button type="button" className="secondary" disabled={busy} aria-label={`View report - ${t.testName}`} onClick={() => step(() => openOutsourceReport(bill.id, report.id, true), 'Report opened in a new tab.')}>View</button>
                        <button type="button" className="secondary delete" disabled={busy} aria-label={`Delete report - ${t.testName}`} onClick={() => removeReport(report)}>Delete</button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        <h4>2. Upload the lab&apos;s report</h4>
        {awaited.length ? (
          <>
            <p className="cell-sub">Tick the tests this report covers, then choose the file (PDF, JPG or PNG, up to 10 MB).</p>
            <TestChecklist
              tests={awaited} selected={reportIds} onChange={(ids) => {
                // Select all with several labs: keep to one lab.
                const lab = awaited.find((t) => ids.includes(t.id))?.outsource.labId;
                setReportIds(ids.filter((id) => awaited.find((t) => t.id === id)?.outsource.labId === lab));
              }}
              disabledReason={(t) => (reportLab && t.outsource.labId !== reportLab ? `${t.outsource.labName || 'Other lab'} - separate report` : '')}
              note={(t) => t.outsource.labName || 'Outside lab'}
            />
            <div className="send-out-row">
              <input key={fileKey} type="file" aria-label="Report file" accept="application/pdf,image/png,image/jpeg" onChange={(e) => setFile(e.target.files[0] || null)} />
              <button type="button" onClick={upload} disabled={busy || !file || reportIds.length === 0}>
                Upload{reportIds.length ? ` for ${count(reportIds.length)}` : ''}
              </button>
            </div>
          </>
        ) : (
          <p className="cell-sub">
            {sent.length ? 'Every sent test has its report. To change one, delete it above and upload it again.' : 'Send tests to a lab first.'}
          </p>
        )}

        <h4>3. Print the report</h4>
        {reports.length ? reports.map((r) => (
          <div key={r.id} className="send-out-report">
            <div>
              <strong>{r.labName || 'Outside lab'}</strong>{' '}
              <span className={`badge ${OUTSOURCE_STATUS[r.status]?.badge || ''}`}>{OUTSOURCE_STATUS[r.status]?.label}</span>
              <div className="cell-sub">{r.tests.join(', ')}</div>
            </div>
            <button type="button" disabled={busy} onClick={() => step(() => openOutsourceReport(bill.id, r.id), 'Report opened in a new tab.')}>Print</button>
          </div>
        )) : <p className="cell-sub">Available once a report is uploaded. Printing marks its tests Completed.</p>}
      </div>
    </div>
  );
}
