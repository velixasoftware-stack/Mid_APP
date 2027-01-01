import { useEffect, useState } from 'react';
import api from '../api/client';

const PRESETS = [['Negative', 'Positive'], ['Non-Reactive', 'Reactive'], ['Absent', 'Present'], ['Nil', 'Trace', '+', '++', '+++']];

/** The values worth saving: trimmed, no blanks. */
export const filledSuggestions = (list) => list.map((v) => v.trim()).filter(Boolean);

/**
 * "Give suggestions" tick box and, when ticked, the list of results to offer.
 * list: null = unticked, else the values being typed.
 */
export function SuggestionFields({ list, onChange }) {
  const set = (i, v) => onChange(list.map((x, n) => (n === i ? v : x)));
  function addPreset(values) {
    const have = new Set(filledSuggestions(list).map((v) => v.toLowerCase()));
    onChange([...filledSuggestions(list), ...values.filter((v) => !have.has(v.toLowerCase()))]);
  }
  return (
    <>
      <label className="suggestion-tick">
        <input type="checkbox" checked={!!list} onChange={(e) => onChange(e.target.checked ? ['', ''] : null)} />
        <span>Give suggestions for this parameter (e.g. HIV: Negative, Positive) - picked from a list at result entry</span>
      </label>
      {list && (
        <div className="suggestion-list">
          {list.map((v, i) => (
            <div key={i} className="suggestion-row">
              <span>{i + 1}.</span>
              <input value={v} maxLength={500} onChange={(e) => set(i, e.target.value)} placeholder="e.g. Negative" aria-label={`Suggestion ${i + 1}`} />
              <button type="button" className="icon-btn danger-icon" title="Remove this suggestion" aria-label={`Remove suggestion ${i + 1}`} onClick={() => onChange(list.filter((_, n) => n !== i))}>×</button>
            </div>
          ))}
          <div className="suggestion-presets">
            <button type="button" className="secondary" onClick={() => onChange([...list, ''])}>+ Add Suggestion</button>
            <small>Quick add:</small>
            {PRESETS.map((p) => <button type="button" key={p[0]} className="secondary" onClick={() => addPreset(p)}>{p.join(' / ')}</button>)}
          </div>
        </div>
      )}
    </>
  );
}

/** Edit Parameter (client): this lab's suggestions, saved on their own. */
export function SuggestionSettings({ param, onSaved }) {
  const saved = param.suggestions || [];
  const savedKey = JSON.stringify(saved);
  const [list, setList] = useState(saved.length ? saved : null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { setList(saved.length ? saved : null); }, [param.id, savedKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setMessage(''); setError(''); }, [param.id]);

  const values = list ? filledSuggestions(list) : [];
  const changed = !!list !== saved.length > 0 || JSON.stringify(values) !== savedKey;

  async function save(e) {
    e.preventDefault();
    setMessage(''); setError('');
    if (list && !values.length) { setError('Enter at least one suggestion, or untick the box'); return; }
    setSaving(true);
    try {
      const { data } = await api.put(`/test-config/parameters/${param.id}/suggestions`, { enabled: !!list, suggestions: values });
      setMessage(data.message);
      await onSaved();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the suggestions');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="suggestion-box">
      <h4>Result Suggestions <small>(your lab only, on every test with this parameter)</small></h4>
      <SuggestionFields list={list} onChange={(v) => { setList(v); setMessage(''); setError(''); }} />
      <button type="submit" disabled={saving || !changed}>{saving ? 'Saving…' : 'Save Suggestions'}</button>
      {message && <p className="suggestion-saved">{message}</p>}
      {error && <p className="error-text" style={{ margin: '6px 0 0' }}>{error}</p>}
    </form>
  );
}

const OTHER = '__other__';

/** Result entry for a parameter with suggestions: pick one, or "Other" to type. */
export function SuggestionSelect({ value, suggestions, onChange, className, label }) {
  const [typing, setTyping] = useState(false);
  if (typing) {
    return (
      <>
        <input className={`${className} rt-typed`} value={value} autoFocus onChange={(e) => onChange(e.target.value)} aria-label={label} />
        <button type="button" className="rt-list-btn" title="Back to the list" aria-label="Back to the list" onClick={() => setTyping(false)}>▾</button>
      </>
    );
  }
  return (
    <select
      className={className}
      value={value}
      aria-label={label}
      onChange={(e) => { if (e.target.value === OTHER) setTyping(true); else onChange(e.target.value); }}
    >
      <option value="">Select…</option>
      {/* A value from an analyzer, an earlier entry or typed under Other. */}
      {value && !suggestions.includes(value) && <option value={value}>{value}</option>}
      {suggestions.map((s) => <option key={s} value={s}>{s}</option>)}
      <option value={OTHER}>Other (type)…</option>
    </select>
  );
}
