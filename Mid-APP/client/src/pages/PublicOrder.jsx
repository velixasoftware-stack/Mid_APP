import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api from '../api/client';

const STATUS = {
  READY: { label: 'Report ready', cls: 'po-ready' },
  AT_LAB: { label: 'Ready - collect at the lab', cls: 'po-ready' },
  IN_PROGRESS: { label: 'In progress', cls: 'po-progress' },
  PENDING: { label: 'Sample pending', cls: 'po-pending' },
};

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

/**
 * Opened from the QR code on a bill receipt (/o/<token>), no login: that one
 * order's tests and whether each report is ready. Ready reports are viewed and
 * printed from /r/<token> - the same order only, released tests only.
 */
export default function PublicOrder() {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get(`/public/orders/${token}`)
      .then((r) => setData(r.data))
      .catch((e) => setError(e.response?.status === 404 ? 'This order could not be found.' : 'Could not load the order - please try again in a minute.'));
  }, [token]);

  if (error) return <div className="po-page"><div className="po-card"><p className="error-text">{error}</p></div></div>;
  if (!data) return <div className="po-page"><div className="po-card"><p className="cell-sub">Loading…</p></div></div>;

  const p = data.patient;
  return (
    <div className="po-page">
      <div className="po-card">
        <div className="po-head">
          {data.lab.logoUrl && <img src={data.lab.logoUrl} alt="" />}
          <div>
            <h2>{data.lab.name}</h2>
            {data.lab.mobile && <div className="cell-sub">{data.lab.mobile}</div>}
          </div>
        </div>
        <div className="po-patient">
          <div><span>Patient</span><b>{p.name}</b></div>
          <div><span>UMR</span><b>{p.umr}</b></div>
          <div><span>Age / Gender</span><b>{p.age ?? '—'} {p.ageUnit || 'Years'} / {p.gender || '—'}</b></div>
          <div><span>Bill No</span><b>{data.billNo}</b></div>
          <div><span>Date</span><b>{fmtDate(data.billDate)}</b></div>
        </div>

        <h3 className="po-title">Tests in this order</h3>
        <table className="po-table">
          <thead><tr><th>#</th><th>Test</th><th>Status</th></tr></thead>
          <tbody>
            {data.tests.map((t, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>{t.name}</td>
                <td><span className={`po-pill ${STATUS[t.status].cls}`}>{STATUS[t.status].label}</span></td>
              </tr>
            ))}
          </tbody>
        </table>

        {data.readyCount > 0 ? (
          <div className="po-actions">
            <Link className="po-btn" to={`/r/${token}`}>🖨 View &amp; Print Report ({data.readyCount} of {data.tests.length} ready)</Link>
            <p className="cell-sub">Shows the approved tests of this order only. Tests still in progress are added once approved.</p>
          </div>
        ) : (
          <p className="po-wait">No report is approved yet. Please check again later.</p>
        )}
      </div>
    </div>
  );
}
