import { useEffect, useMemo, useState } from 'react';
import api from '../../api/client';
import {
  SPECIMEN_TYPES, FIXATIONS, useCaseList, ListFilters, CaseTable, CaseHead, LifeCycle, StagePill, CaseFiles, HistoryTable, Modal, useCan, when, who, printLabels, localInput,
  PathologistPicker,
} from './common';

const FILTERS = [['TODO', 'All to do'], ['ACCESSION', 'To Accession'], ['GROSSING', 'Grossing']];
const blankBlock = (id) => ({ id, tissue: '', pieces: '', remarks: '' });
const toLocal = (iso) => localInput(iso ? new Date(iso) : new Date());

/** The next block ids: A1, A2, … (or a different letter per part). */
function autoBlocks(n, letter, existing) {
  const used = new Set(existing.map((b) => b.id));
  const out = [];
  for (let i = 1; out.length < n && i < 100; i += 1) { const id = `${letter}${i}`; if (!used.has(id)) out.push(blankBlock(id)); }
  return out;
}

/**
 * Histopathology - Accessioning & Gross Examination: the specimen is
 * accessioned (case number, fixation, clinical history), then grossed -
 * the description, size and the blocks (cassettes) cut - and sent to
 * tissue processing. Block labels print with a barcode.
 */
export default function HistoAccession({ initialId, openStep }) {
  const can = useCan();
  const [filter, setFilter] = useState('TODO');
  const list = useCaseList('PENDING');
  const [sel, setSel] = useState(initialId ? { id: initialId } : null);
  const [d, setD] = useState(null);
  const [acc, setAcc] = useState(null);
  const [gross, setGross] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [auto, setAuto] = useState({ n: 2, letter: 'A' });
  const editable = can('hp-accession');

  const rows = useMemo(() => list.shown.filter((r) => (filter === 'TODO' ? ['ACCESSION', 'GROSSING'].includes(r.stage) : r.stage === filter)), [list.shown, filter]);
  const counts = useMemo(() => ({
    TODO: list.rows.filter((r) => ['ACCESSION', 'GROSSING'].includes(r.stage)).length,
    ACCESSION: list.rows.filter((r) => r.stage === 'ACCESSION').length,
    GROSSING: list.rows.filter((r) => r.stage === 'GROSSING').length,
  }), [list.rows]);

  async function loadDetail(id) {
    try {
      const { data } = await api.get(`/histo/cases/${id}`);
      setD(data);
      const a = data.histo.accession || {};
      setAcc({
        specimenType: a.specimenType || '', site: a.site || '', description: a.description || '', fixation: a.fixation || FIXATIONS[0], fixationDuration: a.fixationDuration || '',
        containers: a.containers ?? 1, clinicalHistory: a.clinicalHistory || data.clinicalNotes || '', provisionalDiagnosis: a.provisionalDiagnosis || '',
        priority: a.priority || data.priority, tatDays: a.tatDays || 4, receivedAt: toLocal(a.receivedAt || data.receivedAt), assignedTo: data.histo.assignedTo || data.assignedTo || '', pathologistId: data.histo.assignedPathologistId || null,
      });
      const g = data.histo.gross || {};
      setGross({
        description: g.description || '', size: { l: g.size?.l || '', w: g.size?.w || '', h: g.size?.h || '' }, color: g.color || '', consistency: g.consistency || '',
        otherFindings: g.otherFindings || '', blocks: g.blocks?.length ? g.blocks.map((b) => ({ ...b, pieces: b.pieces ?? '' })) : [blankBlock('A1')],
      });
    } catch { setD(null); }
  }
  useEffect(() => { setMsg(null); if (sel) loadDetail(sel.id); else setD(null); }, [sel]);

  async function post(path, body, after) {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post(`/histo/cases/${d.id}/${path}`, body);
      setMsg({ ok: true, text: data.message });
      await list.load();
      if (after === 'close') setSel(null); else await loadDetail(d.id);
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); } finally { setBusy(false); }
  }
  const accBody = (action) => {
    const { assignedTo, pathologistId, ...rest } = acc;
    // Keep an older name-only assignment unless a doctor is picked from the list.
    return { ...rest, pathologistId: pathologistId || (assignedTo ? undefined : ''), receivedAt: acc.receivedAt ? new Date(acc.receivedAt).toISOString() : undefined, action };
  };
  const grossBody = (action) => ({ ...gross, action });

  const setBlock = (i, k, v) => setGross((g) => ({ ...g, blocks: g.blocks.map((b, j) => (j === i ? { ...b, [k]: v } : b)) }));
  const atAcc = d?.stage === 'ACCESSION';
  const atGross = d?.stage === 'GROSSING';
  const lockedAcc = !editable || !(atAcc || atGross);
  const lockedGross = !editable || !atGross;
  return (
    <div className="mb-page">
      <div className="mb-title">
        <h2>🧾 Histopathology – Accessioning &amp; Gross Examination</h2>
        <div className="mb-chips mb-chips-top">
          {FILTERS.map(([k, label]) => <button key={k} type="button" className={filter === k ? 'on' : ''} onClick={() => { setFilter(k); setSel(null); }}>{label}<b>{counts[k]}</b></button>)}
        </div>
      </div>
      <div className="mb-grid mb-grid-narrow">
        <div className="card mb-list">
          <h3 className="mb-sec">📋 {FILTERS.find(([k]) => k === filter)[1]} ({rows.length})</h3>
          <ListFilters list={list} />
          <CaseTable list={list} rows={rows} selectedId={sel?.id} onSelect={setSel} columns="short" empty="No specimens waiting. A histopathology case comes here once its specimen is collected." />
        </div>
        <div className="card mb-detail">
          {msg && <p className={msg.ok ? 'mb-ok' : 'error-text'}>{msg.text}</p>}
          {!d && <p className="cell-sub">Select a case on the left to accession it or record the gross examination.</p>}
          {d && acc && gross && (
            <>
              <div className="mb-detail-head">
                <h3 className="mb-sec">{d.accessionNo ? `Case ${d.accessionNo}` : `Specimen ${d.sid}`}</h3>
                <StagePill stage={d.stage} />
              </div>
              <CaseHead d={d} />
              <LifeCycle stage={d.stage} />

              <div className="mb-form">
                <h4>① Specimen Accessioning {d.accessionNo && <span className="hp-acc-no">Accession No. {d.accessionNo}</span>}</h4>
                <div className="mb-fields">
                  <label><span>Specimen Type *</span>
                    <input list="hp-spec-types" disabled={lockedAcc} value={acc.specimenType} onChange={(e) => setAcc({ ...acc, specimenType: e.target.value })} placeholder="e.g. Core Biopsy" />
                    <datalist id="hp-spec-types">{SPECIMEN_TYPES.map((x) => <option key={x} value={x} />)}</datalist>
                  </label>
                  <label><span>Specimen Site *</span><input disabled={lockedAcc} value={acc.site} onChange={(e) => setAcc({ ...acc, site: e.target.value })} placeholder="e.g. Breast, Left" /></label>
                  <label className="mb-span2"><span>Specimen Description *</span><input disabled={lockedAcc} value={acc.description} onChange={(e) => setAcc({ ...acc, description: e.target.value })} placeholder="e.g. 3 linear cores in formalin" /></label>
                  <label><span>Fixation Status *</span>
                    <select disabled={lockedAcc} value={acc.fixation} onChange={(e) => setAcc({ ...acc, fixation: e.target.value })}>
                      {[...new Set([...FIXATIONS, acc.fixation])].filter(Boolean).map((x) => <option key={x}>{x}</option>)}
                    </select>
                  </label>
                  <label><span>Fixation Duration</span><input disabled={lockedAcc} value={acc.fixationDuration} onChange={(e) => setAcc({ ...acc, fixationDuration: e.target.value })} placeholder="e.g. 8 hrs" /></label>
                  <label><span>Containers</span><input type="number" min={0} max={99} disabled={lockedAcc} value={acc.containers} onChange={(e) => setAcc({ ...acc, containers: e.target.value })} /></label>
                  <label><span>Received</span><input type="datetime-local" disabled={lockedAcc} value={acc.receivedAt} max={localInput()} onChange={(e) => setAcc({ ...acc, receivedAt: e.target.value })} /></label>
                  <label><span>Priority</span>
                    <select disabled={lockedAcc} value={acc.priority} onChange={(e) => setAcc({ ...acc, priority: e.target.value })}><option value="ROUTINE">Routine</option><option value="URGENT">Urgent</option></select>
                  </label>
                  <label><span>TAT (days)</span><input type="number" min={1} max={60} disabled={lockedAcc} value={acc.tatDays} onChange={(e) => setAcc({ ...acc, tatDays: e.target.value })} /></label>
                  <div className="mb-span2 mb-field"><span>Pathologist *</span><PathologistPicker disabled={lockedAcc} value={acc.assignedTo} pathologistId={acc.pathologistId} onChange={(name, id) => setAcc({ ...acc, assignedTo: name, pathologistId: id })} /></div>
                  <label className="mb-span2"><span>Clinical History *</span><textarea rows={2} disabled={lockedAcc} value={acc.clinicalHistory} onChange={(e) => setAcc({ ...acc, clinicalHistory: e.target.value })} /></label>
                  <label className="mb-span2"><span>Provisional Diagnosis</span><textarea rows={2} disabled={lockedAcc} value={acc.provisionalDiagnosis} onChange={(e) => setAcc({ ...acc, provisionalDiagnosis: e.target.value })} /></label>
                </div>
                {!lockedAcc && (
                  <div className="mb-actions">
                    <button type="button" className="secondary" disabled={busy} onClick={() => post('accession', accBody('draft'), 'stay')}>💾 {atGross ? 'Save changes' : 'Save Draft'}</button>
                    {atAcc && <button type="button" disabled={busy} onClick={() => post('accession', accBody('accession'), 'stay')}>✓ Accession &amp; go to Grossing</button>}
                  </div>
                )}
              </div>

              {(atGross || d.histo.gross) && (
                <div className="mb-form">
                  <h4>② Gross Examination</h4>
                  <label className="mb-full"><span>Gross Description *</span>
                    <textarea rows={4} maxLength={2000} disabled={lockedGross} value={gross.description} onChange={(e) => setGross({ ...gross, description: e.target.value })} placeholder="e.g. Received three grey-white linear cores, the largest measuring 1.5 cm. All embedded." />
                  </label>
                  <div className="mb-fields">
                    <label><span>Size (cm) L × W × H</span>
                      <span className="hp-size">
                        {['l', 'w', 'h'].map((k) => <input key={k} disabled={lockedGross} aria-label={k} value={gross.size[k]} onChange={(e) => setGross({ ...gross, size: { ...gross.size, [k]: e.target.value } })} />)}
                      </span>
                    </label>
                    <label><span>Colour</span><input disabled={lockedGross} value={gross.color} onChange={(e) => setGross({ ...gross, color: e.target.value })} placeholder="e.g. Grey-white" /></label>
                    <label><span>Consistency</span>
                      <select disabled={lockedGross} value={gross.consistency} onChange={(e) => setGross({ ...gross, consistency: e.target.value })}>
                        {['', 'Soft', 'Firm', 'Hard', 'Friable', 'Cystic', 'Gritty'].map((x) => <option key={x} value={x}>{x || '—'}</option>)}
                      </select>
                    </label>
                    <label className="mb-span3"><span>Other Findings</span><input disabled={lockedGross} value={gross.otherFindings} onChange={(e) => setGross({ ...gross, otherFindings: e.target.value })} placeholder="e.g. Cut surface shows a well-circumscribed nodule" /></label>
                  </div>
                  <div className="hp-blocks-head">
                    <b>Blocks / Cassettes ({gross.blocks.filter((b) => b.id).length})</b>
                    {!lockedGross && (
                      <span className="hp-auto">
                        Auto-generate <input type="number" min={1} max={30} value={auto.n} onChange={(e) => setAuto({ ...auto, n: e.target.value })} aria-label="Number of blocks" />
                        block(s), part <input maxLength={2} value={auto.letter} onChange={(e) => setAuto({ ...auto, letter: e.target.value.toUpperCase() })} aria-label="Part letter" />
                        <button type="button" className="secondary" onClick={() => setGross((g) => ({ ...g, blocks: [...g.blocks.filter((b) => b.id || b.tissue), ...autoBlocks(Math.min(30, Number(auto.n) || 1), auto.letter || 'A', g.blocks)] }))}>Generate</button>
                      </span>
                    )}
                  </div>
                  <table className="mb-mini-table hp-blocks">
                    <thead><tr><th>Block ID</th><th>Tissue / Section</th><th>Pieces</th><th>Remarks</th>{!lockedGross && <th />}</tr></thead>
                    <tbody>
                      {gross.blocks.map((b, i) => (
                        <tr key={i}>
                          <td><input disabled={lockedGross} value={b.id} maxLength={12} onChange={(e) => setBlock(i, 'id', e.target.value.toUpperCase())} /></td>
                          <td><input disabled={lockedGross} value={b.tissue} onChange={(e) => setBlock(i, 'tissue', e.target.value)} placeholder="e.g. Tumour with closest margin" /></td>
                          <td><input disabled={lockedGross} type="number" min={0} max={99} value={b.pieces} onChange={(e) => setBlock(i, 'pieces', e.target.value)} /></td>
                          <td><input disabled={lockedGross} value={b.remarks} onChange={(e) => setBlock(i, 'remarks', e.target.value)} /></td>
                          {!lockedGross && <td><button type="button" className="mb-x" title="Remove" onClick={() => setGross((g) => ({ ...g, blocks: g.blocks.filter((_, j) => j !== i) }))}>×</button></td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!lockedGross && <button type="button" className="secondary hp-add" onClick={() => setGross((g) => ({ ...g, blocks: [...g.blocks, ...autoBlocks(1, auto.letter || 'A', g.blocks)] }))}>＋ Add Block</button>}
                  <h4 style={{ marginTop: 12 }}>📎 Gross photos &amp; documents</h4>
                  <CaseFiles d={d} kind="gross" label="Photo / document" editable={editable && d.stage !== 'DONE'} onChange={() => loadDetail(d.id)} />
                  {d.histo.gross?.by && <p className="cell-sub">Grossed by {who(d.histo.gross.by)} · {when(d.histo.gross.at)}</p>}
                </div>
              )}

              <div className="mb-actions mb-bottom">
                <button type="button" className="secondary" onClick={() => setShowHistory(true)}>⟲ View History</button>
                {d.accessionNo && <button type="button" className="secondary" onClick={() => printLabels(d, gross.blocks.filter((b) => b.id))}>🏷 Print {gross.blocks.some((b) => b.id) ? 'Block' : 'Case'} Labels</button>}
                <span className="mb-spacer" />
                {atGross && !lockedGross && (
                  <>
                    <button type="button" className="secondary" disabled={busy} onClick={() => post('gross', grossBody('draft'), 'stay')}>💾 Save Draft</button>
                    <button type="button" disabled={busy} onClick={() => post('gross', grossBody('submit'), 'close')}>✓ Complete Grossing → Processing</button>
                  </>
                )}
                {!atAcc && !atGross && d.stage !== 'WAITING' && <button type="button" onClick={() => openStep('WORKLIST', d.id)}>Back to worklist</button>}
              </div>
            </>
          )}
        </div>
      </div>
      {showHistory && d && <Modal title={`History – ${d.accessionNo || d.sid}`} onClose={() => setShowHistory(false)} wide><HistoryTable history={d.histo.history} /></Modal>}
    </div>
  );
}
