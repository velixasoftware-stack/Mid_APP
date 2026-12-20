import { useEffect, useState } from 'react';
import api from '../../api/client';
import RichEditor from '../../components/RichEditor';

const BLANK = { id: null, name: '', scope: 'all', modality: '', testId: '', findings: '', impression: '', active: true };

/**
 * Report templates (Radiology Setup): ready Findings + Impression the
 * radiologist picks while reporting - for one test, one modality, or every
 * radiology exam. Reporting's "Save as Template" adds to this list too.
 */
export default function RadTemplates() {
  const [list, setList] = useState([]);
  const [mods, setMods] = useState([]);
  const [form, setForm] = useState(BLANK);
  const [editorKey, setEditorKey] = useState(0);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => api.get('/radiology/templates', { params: { all: 1 } }).then((r) => setList(r.data)).catch(() => setList([]));
  useEffect(() => {
    load();
    api.get('/radiology/modalities').then((r) => setMods(r.data)).catch(() => setMods([]));
  }, []);
  const tests = mods.flatMap((m) => (m.testItems || []).map((t) => ({ ...t, modality: m.name })));

  function open(t) {
    setMsg(null);
    setForm(t ? {
      id: t.id, name: t.name, scope: t.testId ? 'test' : t.modality ? 'modality' : 'all', modality: t.modality || '', testId: t.testId ? String(t.testId) : '', findings: t.findings, impression: t.impression, active: t.active,
    } : BLANK);
    setEditorKey((k) => k + 1);
  }
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  async function save(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const test = tests.find((t) => String(t.id) === String(form.testId));
    const body = {
      name: form.name,
      testId: form.scope === 'test' ? Number(form.testId) || null : null,
      modality: form.scope === 'modality' ? form.modality : form.scope === 'test' ? test?.modality || null : null,
      findings: form.findings,
      impression: form.impression,
      active: form.active,
    };
    try {
      const { data } = form.id ? await api.put(`/radiology/templates/${form.id}`, body) : await api.post('/radiology/templates', body);
      setMsg({ ok: true, text: data.message });
      await load();
      if (!form.id) setForm((f) => ({ ...f, id: data.template.id }));
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); } finally { setBusy(false); }
  }
  async function remove() {
    if (!form.id || !window.confirm(`Delete the template "${form.name}"?`)) return;
    try {
      await api.delete(`/radiology/templates/${form.id}`);
      open(null); setMsg({ ok: true, text: 'Template deleted' }); load();
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not delete' }); }
  }
  const forText = (t) => (t.testName ? t.testName : t.modality ? `All ${t.modality}` : 'All radiology');

  return (
    <div className="rad-grid">
      <div className="card rad-list">
        <div className="rad-preview-head">
          <h4 className="rad-list-title" style={{ margin: 0 }}>Report Templates ({list.length})</h4>
          <button type="button" onClick={() => open(null)}>＋ New Template</button>
        </div>
        <table className="rad-table" style={{ marginTop: 10 }}>
          <thead><tr><th>Name</th><th>Used for</th><th /></tr></thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.id} className={t.id === form.id ? 'sel' : undefined} onClick={() => open(t)}>
                <td><strong>{t.name}</strong></td>
                <td className="cell-sub">{forText(t)}</td>
                <td>{!t.active && <span className="rad-st st-pending">Inactive</span>}</td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={3} className="cell-sub">No templates yet. Make one here, or type a report and click &quot;Save as Template&quot; on the Reporting screen.</td></tr>}
          </tbody>
        </table>
      </div>
      <form className="card rad-detail" onSubmit={save}>
        <h4 className="rad-sec">{form.id ? 'Edit Template' : 'New Template'}</h4>
        <div className="rad-setup-fields">
          <label><span>Template name *</span><input value={form.name} maxLength={120} onChange={(e) => set('name', e.target.value)} placeholder="e.g. USG Abdomen - Normal" required /></label>
          <label><span>Used for</span>
            <select value={form.scope} onChange={(e) => set('scope', e.target.value)}>
              <option value="all">Every radiology exam</option>
              <option value="modality">One modality</option>
              <option value="test">One test</option>
            </select>
          </label>
          {form.scope === 'modality' && (
            <label><span>Modality</span>
              <select value={form.modality} onChange={(e) => set('modality', e.target.value)} required>
                <option value="">- Choose -</option>
                {mods.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
              </select>
            </label>
          )}
          {form.scope === 'test' && (
            <label><span>Test</span>
              <select value={form.testId} onChange={(e) => set('testId', e.target.value)} required>
                <option value="">- Choose -</option>
                {tests.map((t) => <option key={t.id} value={t.id}>{t.testName} ({t.modality})</option>)}
              </select>
            </label>
          )}
          <label className="rad-inline" style={{ alignSelf: 'end' }}><input type="checkbox" checked={form.active} onChange={(e) => set('active', e.target.checked)} /> Active</label>
        </div>
        <div className="rad-ed-label">FINDINGS</div>
        <RichEditor value={form.findings} onChange={(v) => set('findings', v)} resetKey={editorKey} minHeight={220} placeholder="The normal findings for this exam…" />
        <div className="rad-ed-label">IMPRESSION</div>
        <RichEditor value={form.impression} onChange={(v) => set('impression', v)} resetKey={editorKey} minHeight={60} placeholder="No significant abnormality detected." />
        {msg && <p className={msg.ok ? 'rad-ok' : 'error-text'}>{msg.text}</p>}
        <div className="rad-actions">
          {form.id && <button type="button" className="secondary" onClick={remove}>Delete</button>}
          <button type="submit" disabled={busy}>{busy ? 'Saving…' : form.id ? 'Save Template' : 'Create Template'}</button>
        </div>
      </form>
    </div>
  );
}
