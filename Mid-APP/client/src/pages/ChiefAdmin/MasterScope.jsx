import { useEffect, useState } from 'react';
import api from '../../api/client';
import TestMaster from '../Admin/TestMaster';
import PatientTitles from '../Admin/PatientTitles';
import TestRemoval from '../Admin/TestRemoval';
import WorkflowConfig from '../Admin/WorkflowConfig';

const SCOPE_KEY = 'vl_master_scope';

/**
 * Chief Admin's Test Master / Patient Titles / Test Removal: the same screens
 * a lab has, working on either the central master or one lab's own masters
 * (picked here, and remembered across the three screens for this tab).
 */
function MasterScope({ title, render }) {
  const [labs, setLabs] = useState([]);
  const [scope, setScope] = useState(() => sessionStorage.getItem(SCOPE_KEY) || 'central');

  useEffect(() => {
    api.get('/clients').then((r) => setLabs(r.data.clients || [])).catch(() => setLabs([]));
  }, []);

  function pick(value) {
    setScope(value);
    sessionStorage.setItem(SCOPE_KEY, value);
  }

  const central = scope === 'central';
  const lab = labs.find((l) => String(l.id) === scope);
  const base = central ? '/admin/masters' : `/admin/masters/labs/${scope}`;

  return (
    <div>
      <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 15 }}>{title}</strong>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
          <span style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap' }}>Working on</span>
          <select value={scope} onChange={(e) => pick(e.target.value)} style={{ minWidth: 280 }}>
            <option value="central">Central Master (all labs copy from here)</option>
            {labs.map((l) => (
              <option key={l.id} value={String(l.id)}>
                Lab: {l.clientName}{l.subdomain ? ` (${l.subdomain})` : ''}
              </option>
            ))}
          </select>
        </label>
        <span className="cell-sub">
          {central
            ? 'Changes here are the central master. Labs copy tests from it.'
            : `Changes apply to ${lab?.clientName || 'this lab'} only - exactly what the lab sees.`}
        </span>
      </div>
      {/* key: a fresh screen (fresh data) whenever the scope changes */}
      <div key={base}>{render({ base, central })}</div>
    </div>
  );
}

/** Chief Admin's Workflow Configuration: one lab at a time (no central workflow). */
export function ChiefWorkflow() {
  const [labs, setLabs] = useState([]);
  const [labId, setLabId] = useState(() => {
    const s = sessionStorage.getItem(SCOPE_KEY);
    return s && s !== 'central' ? s : '';
  });
  useEffect(() => {
    api.get('/clients').then((r) => {
      const list = r.data.clients || [];
      setLabs(list);
      setLabId((cur) => cur || (list[0] ? String(list[0].id) : ''));
    }).catch(() => setLabs([]));
  }, []);
  function pick(v) { setLabId(v); sessionStorage.setItem(SCOPE_KEY, v); }
  return (
    <div>
      <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 15 }}>Workflow Configuration</strong>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
          <span style={{ fontWeight: 600, fontSize: 13 }}>Lab</span>
          <select value={labId} onChange={(e) => pick(e.target.value)} style={{ minWidth: 260 }}>
            {labs.map((l) => <option key={l.id} value={String(l.id)}>{l.clientName}{l.subdomain ? ` (${l.subdomain})` : ''}</option>)}
          </select>
        </label>
        <span className="cell-sub">The lab's Admin can also change it in their own login.</span>
      </div>
      {labId && <WorkflowConfig key={labId} base={`/admin/masters/labs/${labId}`} />}
    </div>
  );
}

export function ChiefTestMaster() {
  return <MasterScope title="Test Master" render={(p) => <TestMaster {...p} />} />;
}
export function ChiefPatientTitles() {
  return <MasterScope title="Patient Titles" render={(p) => <PatientTitles {...p} />} />;
}
export function ChiefTestRemoval() {
  return <MasterScope title="Test Removal" render={(p) => <TestRemoval {...p} />} />;
}
