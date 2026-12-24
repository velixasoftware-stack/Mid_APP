import { useEffect, useState } from 'react';
import api from '../../api/client';
import { InterfaceTab, LabelsTab, LogTab } from '../ChiefAdmin/LabIntegration';

const TABS = [['interface', 'Analyser & Code Setup'], ['labels', 'Barcode Labels'], ['log', 'Interface Log']];

/**
 * Analyser Setup (lab side): this lab's analyzer interface - the middleware's
 * API key, the instruments, each instrument's test / result code map, and the
 * log of orders sent and results received. Results from the machine arrive as
 * "Result entered" for review and authentication, like typed results.
 * Shown only while Chief Admin has the Analyser Interface module on for the lab.
 */
export default function AnalyzerSetup() {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('interface');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function load() {
    setError('');
    try { setData((await api.get('/analyzer-setup')).data); } catch (err) { setError(err.response?.data?.message || 'Failed to load'); setData(null); }
  }
  useEffect(() => { load(); }, []);

  return (
    <div>
      <div className="card">
        <h3 style={{ margin: 0 }}>Analyser &amp; Barcode Setup</h3>
        <p className="cell-sub" style={{ margin: '2px 0 0' }}>
          Connect your analysers: orders go to the machine by barcode, and results come back into LIMS automatically as
          &quot;Result entered&quot; for review and authentication. Verified or released reports are never overwritten by the machine.
        </p>
        {error && <p className="error-text">{error}</p>}
        {message && <p className="success-text">{message}</p>}
      </div>
      {data && (
        <>
          <div className="status-tabs" style={{ marginBottom: 10 }}>
            {TABS.map(([k, l]) => <button key={k} type="button" className={`status-tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
          </div>
          {tab === 'interface' && <InterfaceTab base="/analyzer-setup" data={data} reload={load} setMessage={(m) => { setError(''); setMessage(m); }} setError={(e) => { setMessage(''); setError(e); }} />}
          {tab === 'labels' && <LabelsTab base="/analyzer-setup" data={data} reload={load} setMessage={(m) => { setError(''); setMessage(m); }} setError={(e) => { setMessage(''); setError(e); }} />}
          {tab === 'log' && <LogTab base="/analyzer-setup" />}
        </>
      )}
    </div>
  );
}
