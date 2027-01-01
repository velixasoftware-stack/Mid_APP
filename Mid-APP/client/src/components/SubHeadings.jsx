import { useEffect, useState } from 'react';
import api from '../api/client';

const seqOf = (p) => (p.sequence == null || p.sequence === '' ? Number.MAX_SAFE_INTEGER : Number(p.sequence));

/**
 * Sub headings to show just above each parameter of a test: Map parameter id
 * -> [names]. Same rule as the report (server utils/parameterOrder.js).
 */
export function headingsAbove(test) {
  const params = (test.ParameterMasters || []).filter((p) => !p.isInterpretation);
  const headings = test.subHeadings || [];
  const out = new Map();
  headings.forEach((h, i) => {
    const next = headings.slice(i + 1).find((x) => x.sequence > h.sequence);
    const first = params.find((p) => seqOf(p) >= h.sequence);
    if (!first || (next && seqOf(first) >= next.sequence)) return;
    out.set(first.id, [...(out.get(first.id) || []), h.name]);
  });
  return out;
}

/** One sub heading: sequence and name, with Save and Remove. */
function HeadingRow({ testId, heading, shown, onSaved }) {
  const blank = { sequence: heading ? String(heading.sequence) : '', name: heading?.name || '' };
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setForm(blank); setError(''); }, [testId, heading?.sequence, heading?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = form.sequence !== blank.sequence || form.name.trim() !== blank.name;
  const url = `/test-config/tests/${testId}/sub-headings`;

  async function run(action) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await action();
      if (!heading) setForm({ sequence: '', name: '' });
      await onSaved();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the sub heading');
    } finally {
      setBusy(false);
    }
  }
  function save(e) {
    e.preventDefault();
    const body = { name: form.name, sequence: Number(form.sequence) };
    run(() => (heading ? api.put(`${url}/${heading.id}`, body) : api.post(url, body)));
  }
  function remove() {
    if (window.confirm(`Remove the sub heading "${heading.name}" from this test's report?`)) run(() => api.delete(`${url}/${heading.id}`));
  }

  return (
    <form className="sub-heading-form" onSubmit={save}>
      <input type="number" min="1" max="999" required value={form.sequence} placeholder="Seq" aria-label={heading ? `Sequence of ${heading.name}` : 'New sub heading sequence'} onChange={(e) => setForm((f) => ({ ...f, sequence: e.target.value }))} />
      <input required maxLength={150} value={form.name} placeholder="e.g. Differential Count" aria-label={heading ? `Name of ${heading.name}` : 'New sub heading'} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
      <button type="submit" disabled={busy || !changed}>{heading ? 'Save' : '+ Add Sub Heading'}</button>
      {heading && <button type="button" className="secondary" disabled={busy} onClick={remove} aria-label={`Remove ${heading.name}`}>Remove</button>}
      {heading && !shown && !changed && <small className="warn">No parameter has sequence {heading.sequence} or higher before the next sub heading - it won&apos;t print.</small>}
      {error && <small className="error-text">{error}</small>}
    </form>
  );
}

/** Test Parameters (client): this lab's sub headings inside one test on its reports. */
export default function SubHeadings({ test, onSaved }) {
  const headings = test.subHeadings || [];
  const shown = new Set([...headingsAbove(test).values()].flat());
  return (
    <div className="sub-heading-box">
      <h4>Report Sub Headings</h4>
      <p>
        Printed inside this test on your lab&apos;s reports, e.g. Differential Count in a CBC. Give the sub heading the sequence
        number of the parameter it should come above.
      </p>
      {headings.map((h) => <HeadingRow key={h.id} testId={test.id} heading={h} shown={shown.has(h.name)} onSaved={onSaved} />)}
      <HeadingRow key={`new-${test.id}`} testId={test.id} onSaved={onSaved} />
    </div>
  );
}
