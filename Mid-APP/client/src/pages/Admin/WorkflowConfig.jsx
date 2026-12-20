import { useEffect, useState } from 'react';
import api from '../../api/client';

const REQUIRED = new Set(['RESULT_ENTRY', 'DOCTOR_APPROVAL']);

/**
 * Workflow Configuration: per test group, the steps its samples go through,
 * in order. `base` is the masters path - /masters for the lab's Admin, or
 * /admin/masters/labs/:id for Chief Admin working on a lab.
 */
export default function WorkflowConfig({ base = '/masters' }) {
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null); // { groupName, steps, accessionPrefix, configured }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = () => api.get(`${base}/workflows`).then((r) => setData(r.data));
  useEffect(() => { setData(null); setEditing(null); load().catch((e) => setError(e.response?.data?.message || 'Could not load')); }, [base]); // eslint-disable-line react-hooks/exhaustive-deps

  const label = (key) => data?.steps.find((s) => s.key === key)?.label || key;

  function move(i, d) {
    setEditing((e) => {
      const steps = [...e.steps];
      const j = i + d;
      if (j < 0 || j >= steps.length) return e;
      [steps[i], steps[j]] = [steps[j], steps[i]];
      return { ...e, steps };
    });
  }
  const remove = (i) => setEditing((e) => ({ ...e, steps: e.steps.filter((_, k) => k !== i) }));
  function add(key) {
    if (!key) return;
    setEditing((e) => {
      // New steps go before Result Entry when they prepare the sample, else before Doctor Approval.
      const before = ['QUALITY_REVIEW'].includes(key) ? 'DOCTOR_APPROVAL' : 'RESULT_ENTRY';
      const at = e.steps.indexOf(before);
      const steps = [...e.steps];
      steps.splice(at < 0 ? steps.length : at, 0, key);
      return { ...e, steps };
    });
  }

  async function run(fn) {
    setBusy(true); setError(''); setMessage('');
    try { const { data: r } = await fn(); setMessage(r.message); setEditing(null); await load(); } catch (e) { setError(e.response?.data?.message || 'Could not save'); } finally { setBusy(false); }
  }
  const save = () => run(() => api.put(`${base}/workflows`, editing));
  const reset = (g) => {
    if (!window.confirm(`Put ${g.groupName} back on the standard flow for new bills?`)) return;
    run(() => api.post(`${base}/workflows/reset`, { groupName: g.groupName }));
  };

  if (!data) return <div className="card">{error ? <p className="error-text">{error}</p> : 'Loading…'}</div>;
  const unused = editing ? data.steps.filter((s) => !editing.steps.includes(s.key)) : [];

  return (
    <div>
      <div className="card">
        <h3 style={{ margin: 0 }}>Workflow Configuration</h3>
        <p className="cell-sub" style={{ margin: '4px 0 0' }}>
          Choose, for each test group, which steps its samples go through and in what order. Each step has its own screen under
          <strong> Workflow</strong> in the menu: Sample Collection, Accession, Sample Receiving, Grossing, Result Entry, Quality Review,
          Doctor Approval. Result Entry and Doctor Approval are always included; Doctor Approval is last. New bills follow the saved
          workflow - tests already billed keep their steps. A group not saved here keeps the standard flow.
        </p>
      </div>
      {error && <p className="error-text">{error}</p>}
      {message && <p style={{ color: '#115e59' }}>{message}</p>}
      <div className="wf-groups">
        {data.groups.length === 0 && <div className="card cell-sub">This lab has no tests yet.</div>}
        {data.groups.map((g) => (
          <div key={g.groupKey} className="card wf-group">
            <div className="wf-group-head">
              <div>
                <strong>{g.groupName}</strong>
                <span className="cell-sub"> · {g.testCount} test{g.testCount === 1 ? '' : 's'}</span>
                <span className={`accr-badge ${g.configured ? 'on' : 'off'}`}>{g.configured ? 'Custom workflow' : 'Standard flow'}</span>
              </div>
              {editing?.groupName !== g.groupName && (
                <div style={{ display: 'flex', gap: 6 }}>
                  {g.configured && <button type="button" className="secondary" disabled={busy} onClick={() => reset(g)}>Use standard flow</button>}
                  <button type="button" disabled={busy} onClick={() => { setError(''); setEditing({ groupName: g.groupName, steps: [...g.steps], accessionPrefix: g.accessionPrefix }); }}>
                    Configure
                  </button>
                </div>
              )}
            </div>

            {editing?.groupName !== g.groupName ? (
              <div className="wf-chain">
                {g.steps.map((s, i) => (
                  <span key={s} className="wf-chip-wrap">
                    {i > 0 && <span className="wf-arrow">→</span>}
                    <span className={`wf-chip wf-${s.toLowerCase()}`}>{label(s)}</span>
                  </span>
                ))}
                {g.configured && g.steps.includes('ACCESSION') && <span className="cell-sub" style={{ marginLeft: 8 }}>Accession no. {g.accessionPrefix}-YYYY-00001</span>}
              </div>
            ) : (
              <div className="wf-editor">
                <ol className="wf-steps">
                  {editing.steps.map((s, i) => (
                    <li key={s}>
                      <span className="wf-step-no">{i + 1}</span>
                      <span className={`wf-chip wf-${s.toLowerCase()}`}>{label(s)}</span>
                      <span className="wf-step-tools">
                        <button type="button" className="secondary" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
                        <button type="button" className="secondary" disabled={i === editing.steps.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
                        <button type="button" className="secondary" disabled={REQUIRED.has(s)} title={REQUIRED.has(s) ? 'Always required' : 'Remove'} onClick={() => remove(i)} aria-label="Remove">×</button>
                      </span>
                    </li>
                  ))}
                </ol>
                <div className="wf-editor-foot">
                  {unused.length > 0 && (
                    <select value="" onChange={(e) => add(e.target.value)} style={{ width: 'auto' }} aria-label="Add a step">
                      <option value="">+ Add step…</option>
                      {unused.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </select>
                  )}
                  {editing.steps.includes('ACCESSION') && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}>
                      <span className="cell-sub">Accession prefix</span>
                      <input value={editing.accessionPrefix || ''} maxLength={6} style={{ width: 90 }}
                        onChange={(e) => setEditing((x) => ({ ...x, accessionPrefix: e.target.value.toUpperCase() }))} />
                    </label>
                  )}
                  <span style={{ flex: 1 }} />
                  <button type="button" className="secondary" onClick={() => setEditing(null)}>Cancel</button>
                  <button type="button" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save workflow'}</button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
