import { useEffect, useRef, useState } from 'react';
import api from '../api/client';

/** Older plain-text reports open with their line breaks kept. */
export function toHtml(text) {
  const s = String(text || '');
  if (/<[a-z][^>]*>/i.test(s)) return s;
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/\n/g, '<br>');
}

const TOOLS = [
  { cmd: 'bold', label: <b>B</b>, title: 'Bold (Ctrl+B)' },
  { cmd: 'italic', label: <i>I</i>, title: 'Italic (Ctrl+I)' },
  { cmd: 'underline', label: <u>U</u>, title: 'Underline (Ctrl+U)' },
  { sep: true },
  { cmd: 'formatBlock', arg: 'H3', label: 'H', title: 'Heading' },
  { cmd: 'formatBlock', arg: 'P', label: '¶', title: 'Normal text' },
  { cmd: 'insertUnorderedList', label: '• List', title: 'Bullet list' },
  { cmd: 'insertOrderedList', label: '1. List', title: 'Numbered list' },
  { sep: true },
  { cmd: 'justifyLeft', label: '⯇', title: 'Align left' },
  { cmd: 'justifyCenter', label: '≡', title: 'Centre' },
  { cmd: 'justifyRight', label: '⯈', title: 'Align right' },
  { sep: true },
  { cmd: 'table', label: '▦ Table', title: 'Insert a table' },
  { cmd: 'image', label: '🖼 Image', title: 'Insert an image' },
  { sep: true },
  { cmd: 'removeFormat', label: 'Tx', title: 'Clear formatting' },
  { cmd: 'undo', label: '↶', title: 'Undo' },
  { cmd: 'redo', label: '↷', title: 'Redo' },
];

/**
 * A small word-processor box for report text: bold / italic / underline,
 * headings, lists, alignment, tables and pictures (uploaded to the lab's
 * files). value is HTML; resetKey reloads the box with value (another exam,
 * a template picked).
 */
export default function RichEditor({ value, onChange, resetKey, minHeight = 180, placeholder = '', uploadUrl = '/radiology/images' }) {
  const box = useRef(null);
  const range = useRef(null);
  const fileInput = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (box.current) box.current.innerHTML = toHtml(value);
  }, [resetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const remember = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && box.current?.contains(sel.anchorNode)) range.current = sel.getRangeAt(0).cloneRange();
  };
  const restore = () => {
    box.current?.focus();
    if (range.current) { const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range.current); }
  };
  const changed = () => onChange(box.current?.innerHTML || '');

  function run(t) {
    setError('');
    if (t.cmd === 'image') { remember(); fileInput.current?.click(); return; }
    restore();
    if (t.cmd === 'table') {
      const rows = Math.min(20, Math.max(1, Number(window.prompt('Rows?', '3')) || 0));
      const cols = Math.min(8, Math.max(1, Number(window.prompt('Columns?', '2')) || 0));
      if (!rows || !cols) return;
      const cell = '<td>&nbsp;</td>'.repeat(cols);
      document.execCommand('insertHTML', false, `<table border="1" style="width: 100%"><tbody>${`<tr>${cell}</tr>`.repeat(rows)}</tbody></table><p><br></p>`);
    } else {
      document.execCommand(t.cmd, false, t.arg);
    }
    changed();
  }

  async function addImage(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setError('');
    try {
      const form = new FormData();
      form.append('image', file);
      const { data } = await api.post(uploadUrl, form, { headers: { 'Content-Type': 'multipart/form-data' } });
      restore();
      document.execCommand('insertHTML', false, `<img src="${data.url}" alt="" style="max-width: 100%"><p><br></p>`);
      changed();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not upload the image');
    } finally { setBusy(false); }
  }

  return (
    <div className="rich-ed">
      <div className="rich-ed-bar">
        {TOOLS.map((t, i) => (t.sep
          ? <span key={i} className="rich-ed-sep" />
          : <button key={i} type="button" title={t.title} disabled={busy && t.cmd === 'image'} onMouseDown={(e) => e.preventDefault()} onClick={() => run(t)}>{t.cmd === 'image' && busy ? 'Uploading…' : t.label}</button>))}
        <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={addImage} />
      </div>
      <div
        ref={box}
        className="rich-ed-box rad-body"
        contentEditable
        suppressContentEditableWarning
        data-placeholder={placeholder}
        style={{ minHeight }}
        onInput={changed}
        onBlur={() => { remember(); changed(); }}
        onKeyUp={remember}
        onMouseUp={remember}
      />
      {error && <p className="error-text" style={{ margin: '4px 0 0' }}>{error}</p>}
    </div>
  );
}
