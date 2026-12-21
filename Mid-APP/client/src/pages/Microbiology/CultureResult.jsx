import { useEffect, useMemo, useState } from 'react';
import api from '../../api/client';
import LabReport from '../Lab/LabReport';
import {
  GROWTH, SIR, useCultureList, ListFilters, CultureTable, SpecimenHead, Modal, CultureImages, useMasters, interpret, when, StagePill, Progress,
} from './common';

const ID_METHODS = ['Conventional (Biochemical)', 'VITEK 2 (Automated)', 'MALDI-TOF', 'Gram Stain & Biochemical', 'Serotyping'];
const COUNTS = ['>10^5', '10^4 - 10^5', '10^3 - 10^4', '<10^3'];
const UNITS = ['CFU/mL', 'CFU/g', 'CFU/swab', 'Colonies'];
const AST_METHODS = ['Kirby-Bauer (Disc Diffusion)', 'MIC (Broth Microdilution)', 'VITEK 2 (Automated)', 'E-test (Gradient Diffusion)'];
const STANDARDS = ['CLSI 2025', 'CLSI 2024', 'EUCAST 2025'];
const GROWTH_TYPES = ['Pure Growth', 'Predominant Growth', 'Heavy Growth', 'Moderate Growth', 'Scanty Growth', 'Mixed Growth (2 organisms)', 'Mixed Growth (>2 organisms)'];
const NO_GROWTH_TEXTS = [
  'No growth after 24 hours of aerobic incubation.',
  'No growth after 48 hours of aerobic incubation.',
  'No growth after 5 days of incubation.',
  'Sterile after 7 days of incubation.',
];
const STEPS = [['RESULTS', 'All to enter'], ['INCUBATION', 'Incubation'], ['IDENTIFICATION', 'Identification'], ['AST', 'AST']];

/** ">10^5" -> >10<sup>5</sup> */
export function Pow({ text }) {
  const parts = String(text || '').split(/\^(\d+)/);
  return <>{parts.map((p, i) => (i % 2 ? <sup key={i}>{p}</sup> : p))}</>;
}

const newOrganism = (n) => ({ id: `o${Date.now().toString(36)}${n}`, name: '', colonyCount: '', unit: 'CFU/mL', method: '', remarks: '', ast: { method: AST_METHODS[0], standard: STANDARDS[0], panel: '', rows: [] } });

/**
 * Culture & Antibiotic Sensitivity - Result Entry: culture result, organisms
 * identified, and per organism its antibiotic sensitivity. Save as Draft keeps
 * working on it; Submit sends it for verification.
 */
export default function CultureResult({ initialId }) {
  const list = useCultureList('PENDING');
  const [step, setStep] = useState('RESULTS');
  const [sel, setSel] = useState(initialId ? { id: initialId } : null);
  const [d, setD] = useState(null);
  const [form, setForm] = useState(null);
  const [orgIdx, setOrgIdx] = useState(0);
  const [astIdx, setAstIdx] = useState(0);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [showPrev, setShowPrev] = useState(false);
  const [showImages, setShowImages] = useState(false);
  const masters = useMasters();
  const abByName = useMemo(() => new Map(masters.antibiotics.map((a) => [a.name.toLowerCase(), a])), [masters.antibiotics]);

  // Only cultures at incubation / identification / AST are entered here.
  const shown = useMemo(() => list.shown.filter((r) => (step === 'RESULTS' ? ['INCUBATION', 'IDENTIFICATION', 'AST'].includes(r.stage) : r.stage === step)), [list.shown, step]);
  const view = { ...list, shown };

  async function loadDetail(id) {
    try {
      const { data } = await api.get(`/culture/samples/${id}`);
      setD(data);
      const c = data.culture;
      setForm({
        growth: c.growth || '', growthType: c.growthType || '', noGrowthText: c.noGrowthText || '', interpretation: c.interpretation || '',
        organisms: (c.organisms || []).map((o) => ({ ...o, ast: { method: AST_METHODS[0], standard: STANDARDS[0], panel: '', rows: [], ...(o.ast || {}) } })),
      });
      setOrgIdx(0); setAstIdx(0);
    } catch { setD(null); setForm(null); }
  }
  useEffect(() => { setMsg(null); if (sel) loadDetail(sel.id); else { setD(null); setForm(null); } }, [sel]);

  const editable = d && ['INCUBATION', 'IDENTIFICATION', 'AST'].includes(d.stage);
  const orgs = form?.organisms || [];
  const org = orgs[orgIdx];
  const astOrg = orgs[astIdx];
  const setOrgs = (fn) => setForm((f) => ({ ...f, organisms: fn(f.organisms) }));
  const setOrg = (i, patch) => setOrgs((os) => os.map((o, k) => (k === i ? { ...o, ...patch } : o)));
  const setAst = (i, patch) => setOrgs((os) => os.map((o, k) => (k === i ? { ...o, ast: { ...o.ast, ...patch } } : o)));
  const setRow = (i, r, patch) => setOrgs((os) => os.map((o, k) => {
    if (k !== i) return o;
    const rows = o.ast.rows.map((x, j) => {
      if (j !== r) return x;
      const next = { ...x, ...patch };
      // Zone / MIC typed: S / I / R from the antibiotic's breakpoints (Culture Setup), when it has them.
      if (('zone' in patch || 'mic' in patch || 'antibiotic' in patch) && !('interp' in patch)) {
        const auto = interpret(abByName.get(String(next.antibiotic).toLowerCase()), next.zone, next.mic);
        if (auto) next.interp = auto;
      }
      return next;
    });
    return { ...o, ast: { ...o.ast, rows } };
  }));

  function addOrganism() {
    setOrgs((os) => [...os, newOrganism(os.length)]);
    setOrgIdx(orgs.length); setAstIdx(orgs.length);
    if (!form.growth || form.growth === 'NO_GROWTH') setForm((f) => ({ ...f, growth: 'SIGNIFICANT' }));
  }
  function removeOrganism(i) {
    if (!window.confirm(`Remove ${orgs[i]?.name || 'this organism'} and its AST?`)) return;
    setOrgs((os) => os.filter((_, k) => k !== i));
    setOrgIdx(0); setAstIdx(0);
  }
  function loadPanel(i, panelName) {
    const p = masters.panels.find((x) => x.name === panelName);
    setAst(i, { panel: panelName });
    if (!p) return;
    setOrgs((os) => os.map((o, k) => {
      if (k !== i) return o;
      const have = new Map(o.ast.rows.map((r) => [r.antibiotic.toLowerCase(), r]));
      const rows = p.antibiotics.map((name) => have.get(name.toLowerCase()) || { antibiotic: name, code: abByName.get(name.toLowerCase())?.code || '', disc: abByName.get(name.toLowerCase())?.disc || '', zone: '', mic: '', interp: '', comment: '', report: true });
      // Antibiotics added by hand that are not in the panel stay at the end.
      o.ast.rows.forEach((r) => { if (!p.antibiotics.some((n) => n.toLowerCase() === r.antibiotic.toLowerCase())) rows.push(r); });
      return { ...o, ast: { ...o.ast, panel: panelName, rows } };
    }));
  }
  function addAntibiotic(i) {
    setOrgs((os) => os.map((o, k) => (k === i ? { ...o, ast: { ...o.ast, rows: [...o.ast.rows, { antibiotic: '', code: '', disc: '', zone: '', mic: '', interp: '', comment: '', report: true }] } } : o)));
  }
  function pickAntibiotic(i, r, name) {
    const ab = abByName.get(String(name).toLowerCase());
    setRow(i, r, { antibiotic: name, ...(ab ? { code: ab.code || '', disc: ab.disc || '' } : {}) });
  }
  function autoText() {
    if (form.growth === 'NO_GROWTH') return setForm((f) => ({ ...f, interpretation: f.noGrowthText || 'No growth.' }));
    const parts = orgs.filter((o) => o.name).map((o) => {
      const rep = o.ast.rows.filter((r) => r.report && r.interp);
      const s = rep.filter((r) => r.interp === 'S').map((r) => r.antibiotic);
      const res = rep.filter((r) => r.interp === 'R').map((r) => r.antibiotic);
      const im = rep.filter((r) => r.interp === 'I').map((r) => r.antibiotic);
      return [`${GROWTH[form.growth] || 'Growth'} of ${o.name}${o.colonyCount ? ` (${o.colonyCount} ${o.unit || ''})`.replace(/\s+\)/, ')') : ''}.`,
        s.length ? `Sensitive to ${s.join(', ')}.` : '', res.length ? `Resistant to ${res.join(', ')}.` : '', im.length ? `Intermediate to ${im.join(', ')}.` : ''].filter(Boolean).join(' ');
    });
    return setForm((f) => ({ ...f, interpretation: parts.join('\n') }));
  }

  async function save(action) {
    setBusy(true); setMsg(null);
    try {
      const { data } = await api.post(`/culture/samples/${d.id}/result`, { ...form, growth: form.growth || null, action });
      setMsg({ ok: true, text: data.message });
      await list.load();
      if (action === 'submit') { setSel(null); } else await loadDetail(d.id);
    } catch (err) { setMsg({ ok: false, text: err.response?.data?.message || 'Could not save' }); } finally { setBusy(false); }
  }

  const growing = form && form.growth && form.growth !== 'NO_GROWTH';
  return (
    <div className="mb-page">
      <div className="mb-title"><h2>🧫 Culture &amp; Antibiotic Sensitivity – Result Entry</h2></div>
      <div className="mb-grid mb-grid-narrow">
        <div className="card mb-list">
          <div className="mb-chips">
            {STEPS.map(([k, label]) => <button key={k} type="button" className={step === k ? 'on' : ''} onClick={() => setStep(k)}>{label}</button>)}
          </div>
          <ListFilters list={list} showDates={false} />
          <CultureTable list={view} selectedId={sel?.id} onSelect={setSel} columns="short" empty="No cultures waiting for results." />
        </div>
        <div className="card mb-detail">
          {msg && <p className={msg.ok ? 'mb-ok' : 'error-text'}>{msg.text}</p>}
          {!d && <p className="cell-sub">Select a culture on the left to enter its result.</p>}
          {d && form && (
            <>
              <div className="mb-detail-head"><h3 className="mb-sec">{d.testName} – {d.sid}</h3><StagePill stage={d.stage} /></div>
              <SpecimenHead d={d} />
              {!editable && <div className="mb-warn">This culture is at {d.stageLabel} – results are entered at Incubation, Identification or AST.</div>}
              <Progress d={d} />

              <fieldset className="mb-fieldset" disabled={!editable || busy}>
                <div className="mb-box">
                  <h4>Culture Result</h4>
                  <div className="mb-radios">
                    {Object.entries(GROWTH).map(([k, label]) => (
                      <label key={k} className={form.growth === k ? 'on' : ''}><input type="radio" name="growth" checked={form.growth === k} onChange={() => setForm({ ...form, growth: k })} />{label}</label>
                    ))}
                  </div>
                  {growing && (
                    <label className="mb-inline"><span>Growth type</span>
                      <select value={form.growthType} onChange={(e) => setForm({ ...form, growthType: e.target.value })}>
                        <option value="">—</option>
                        {[...new Set([...GROWTH_TYPES, form.growthType].filter(Boolean))].map((x) => <option key={x}>{x}</option>)}
                      </select>
                    </label>
                  )}
                  {form.growth === 'NO_GROWTH' && (
                    <label className="mb-full"><span>No growth remark (printed)</span>
                      <input list="mb-nogrowth" value={form.noGrowthText} onChange={(e) => setForm({ ...form, noGrowthText: e.target.value })} placeholder="No growth after 48 hours of aerobic incubation." />
                      <datalist id="mb-nogrowth">{NO_GROWTH_TEXTS.map((t) => <option key={t} value={t} />)}</datalist>
                    </label>
                  )}
                </div>

                {growing && (
                  <div className="mb-box">
                    <div className="mb-box-head">
                      <h4>🔬 Organism Identification</h4>
                      <button type="button" className="secondary" onClick={addOrganism} disabled={orgs.length >= 6}>＋ Add Organism</button>
                    </div>
                    <table className="mb-mini-table">
                      <thead><tr><th>#</th><th>Organism Identified</th><th>Colony Count</th><th>Method</th><th>AST</th><th /></tr></thead>
                      <tbody>
                        {orgs.map((o, i) => (
                          <tr key={o.id} className={i === orgIdx ? 'sel' : undefined} onClick={() => { setOrgIdx(i); setAstIdx(i); }}>
                            <td>{i + 1}</td>
                            <td><i>{o.name || <span className="cell-sub">(choose)</span>}</i></td>
                            <td><Pow text={o.colonyCount} /> {o.colonyCount ? o.unit : ''}</td>
                            <td>{o.method || '—'}</td>
                            <td>{o.ast.rows.length ? <span className={`mb-pill ${o.ast.rows.some((r) => r.report && !r.interp) ? 'mb-st-ast' : 'mb-st-done'}`}>{o.ast.rows.filter((r) => r.interp).length}/{o.ast.rows.length}</span> : '—'}</td>
                            <td><button type="button" className="mb-x" title="Remove" onClick={(e) => { e.stopPropagation(); removeOrganism(i); }}>🗑</button></td>
                          </tr>
                        ))}
                        {orgs.length === 0 && <tr><td colSpan={6} className="cell-sub">No organism yet – Add Organism once it is identified.</td></tr>}
                      </tbody>
                    </table>
                    {org && (
                      <div className="mb-fields mb-org">
                        <label className="mb-span2"><span>Organism *</span>
                          <input list="mb-organisms" value={org.name} onChange={(e) => setOrg(orgIdx, { name: e.target.value })} placeholder="Type or choose" />
                          <datalist id="mb-organisms">{masters.organisms.map((x) => <option key={x.id} value={x.name} />)}</datalist>
                        </label>
                        <label><span>Colony count</span>
                          <input list="mb-counts" value={org.colonyCount} onChange={(e) => setOrg(orgIdx, { colonyCount: e.target.value })} placeholder=">10^5" />
                          <datalist id="mb-counts">{COUNTS.map((x) => <option key={x} value={x} />)}</datalist>
                        </label>
                        <label><span>Unit</span><select value={org.unit} onChange={(e) => setOrg(orgIdx, { unit: e.target.value })}>{UNITS.map((x) => <option key={x}>{x}</option>)}</select></label>
                        <label className="mb-span2"><span>Identification method</span>
                          <select value={org.method} onChange={(e) => setOrg(orgIdx, { method: e.target.value })}>
                            <option value="">—</option>
                            {[...new Set([...ID_METHODS, org.method].filter(Boolean))].map((x) => <option key={x}>{x}</option>)}
                          </select>
                        </label>
                        <label className="mb-span2"><span>Remarks (organism)</span><input maxLength={250} value={org.remarks} onChange={(e) => setOrg(orgIdx, { remarks: e.target.value })} placeholder="e.g. Pure growth of Escherichia coli isolated." /></label>
                      </div>
                    )}
                  </div>
                )}

                {growing && orgs.length > 0 && (
                  <div className="mb-box">
                    <div className="mb-ast-tabs">
                      {orgs.map((o, i) => <button key={o.id} type="button" className={i === astIdx ? 'on' : ''} onClick={() => setAstIdx(i)}>Antibiotic Sensitivity (<i>{o.name || `Organism ${i + 1}`}</i>)</button>)}
                    </div>
                    {astOrg && (
                      <>
                        <div className="mb-fields">
                          <label><span>Method</span><select value={astOrg.ast.method} onChange={(e) => setAst(astIdx, { method: e.target.value })}>{[...new Set([...AST_METHODS, astOrg.ast.method].filter(Boolean))].map((x) => <option key={x}>{x}</option>)}</select></label>
                          <label><span>AST Standard</span><select value={astOrg.ast.standard} onChange={(e) => setAst(astIdx, { standard: e.target.value })}>{[...new Set([...STANDARDS, astOrg.ast.standard].filter(Boolean))].map((x) => <option key={x}>{x}</option>)}</select></label>
                          <label className="mb-span2"><span>Panel</span>
                            <select value={astOrg.ast.panel} onChange={(e) => loadPanel(astIdx, e.target.value)}>
                              <option value="">{masters.panels.length ? '- Choose a panel -' : 'No panels (Culture Setup)'}</option>
                              {masters.panels.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
                            </select>
                          </label>
                        </div>
                        <div className="mb-ast-wrap">
                          <table className="mb-ast">
                            <thead><tr><th title="Print on the report">Report</th><th>#</th><th>Antibiotic</th><th>Disc (µg)</th><th>Zone (mm)</th><th>MIC (µg/mL)</th><th>Interpretation</th><th>Comments</th><th /></tr></thead>
                            <tbody>
                              {astOrg.ast.rows.map((r, j) => (
                                <tr key={j} className={r.report ? undefined : 'off'}>
                                  <td><input type="checkbox" checked={r.report} onChange={(e) => setRow(astIdx, j, { report: e.target.checked })} /></td>
                                  <td>{j + 1}</td>
                                  <td><input className="mb-ab" list="mb-antibiotics" value={r.antibiotic} onChange={(e) => pickAntibiotic(astIdx, j, e.target.value)} /></td>
                                  <td><input className="mb-sm" value={r.disc} onChange={(e) => setRow(astIdx, j, { disc: e.target.value })} /></td>
                                  <td><input className="mb-sm" inputMode="decimal" value={r.zone} onChange={(e) => setRow(astIdx, j, { zone: e.target.value })} /></td>
                                  <td><input className="mb-sm" value={r.mic} onChange={(e) => setRow(astIdx, j, { mic: e.target.value })} /></td>
                                  <td>
                                    <select className={`mb-sir-sel mb-sir-${r.interp || 'x'}`} value={r.interp} onChange={(e) => setRow(astIdx, j, { interp: e.target.value })}>
                                      <option value="">—</option>
                                      {Object.entries(SIR).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                                    </select>
                                  </td>
                                  <td><input value={r.comment} maxLength={120} onChange={(e) => setRow(astIdx, j, { comment: e.target.value })} /></td>
                                  <td><button type="button" className="mb-x" title="Remove" onClick={() => setOrgs((os) => os.map((o, k) => (k === astIdx ? { ...o, ast: { ...o.ast, rows: o.ast.rows.filter((_, x) => x !== j) } } : o)))}>×</button></td>
                                </tr>
                              ))}
                              {astOrg.ast.rows.length === 0 && <tr><td colSpan={9} className="cell-sub">Choose a panel above, or add antibiotics one by one.</td></tr>}
                            </tbody>
                          </table>
                          <datalist id="mb-antibiotics">{masters.antibiotics.map((a) => <option key={a.id} value={a.name} />)}</datalist>
                        </div>
                        <div className="mb-ast-foot">
                          <button type="button" className="secondary" onClick={() => addAntibiotic(astIdx)}>＋ Add Antibiotic</button>
                          <span className="cell-sub">S / I / R fills in from the zone or MIC when the antibiotic has breakpoints in Culture Setup. Untick “Report” to keep an antibiotic off the report.</span>
                        </div>
                      </>
                    )}
                  </div>
                )}

                <div className="mb-box">
                  <div className="mb-box-head">
                    <h4>💬 Result Interpretation / Remarks</h4>
                    <button type="button" className="secondary" onClick={autoText}>Write from result</button>
                  </div>
                  <textarea rows={3} maxLength={1000} value={form.interpretation} onChange={(e) => setForm({ ...form, interpretation: e.target.value })} placeholder="e.g. Significant growth of Escherichia coli (>10^5 CFU/mL). Sensitive to Amikacin… Resistant to Ciprofloxacin…" />
                  <div className="cell-sub" style={{ textAlign: 'right' }}>{form.interpretation.length} / 1000</div>
                </div>
              </fieldset>

              <div className="mb-actions mb-bottom">
                <button type="button" className="secondary" onClick={() => setShowPrev(true)}>⟲ Previous Result{d.previous?.length ? ` (${d.previous.length})` : ''}</button>
                <button type="button" className="secondary" onClick={() => setShowImages(true)}>🖼 Culture Images{d.culture.images?.length ? ` (${d.culture.images.length})` : ''}</button>
                <button type="button" className="secondary" onClick={() => setPreview({ billId: d.billId, ids: String(d.id) })}>🖨 Print Preview</button>
                <span className="mb-spacer" />
                {editable && <button type="button" className="secondary" disabled={busy} onClick={() => save('draft')}>💾 Save as Draft</button>}
                {editable && <button type="button" className="mb-green" disabled={busy} onClick={() => save('submit')}>✓ Submit for Verification</button>}
                <button type="button" className="secondary" onClick={() => setSel(null)}>✕ Close</button>
              </div>
            </>
          )}
        </div>
      </div>
      {showPrev && d && (
        <Modal title={`Previous cultures – ${d.patient}`} onClose={() => setShowPrev(false)} wide>
          {d.previous.length === 0 ? <p className="cell-sub">No earlier released culture for this patient.</p> : (
            <table className="mb-mini-table">
              <thead><tr><th>Date</th><th>Order</th><th>Test</th><th>Result</th><th /></tr></thead>
              <tbody>
                {d.previous.map((p) => (
                  <tr key={p.id}><td>{when(p.date)}</td><td>{p.billNo}</td><td>{p.testName}</td><td>{p.growth || '—'}{p.organisms.length ? ` · ${p.organisms.join(', ')}` : ''}</td>
                    <td><button type="button" className="secondary" onClick={() => window.open(`/app/report/${p.billId}`, '_blank')}>Open report</button></td></tr>
                ))}
              </tbody>
            </table>
          )}
        </Modal>
      )}
      {showImages && d && <Modal title="Culture Images" onClose={() => setShowImages(false)} wide><CultureImages d={d} onChange={() => loadDetail(d.id)} editable={editable} /></Modal>}
      {preview && (
        <div className="rd-report-window" role="dialog" aria-label="Report preview">
          <button type="button" className="rd-report-window-x no-print" onClick={() => setPreview(null)} aria-label="Close preview">×</button>
          <div className="rd-report-window-inner"><LabReport embedded={{ ...preview, onClose: () => setPreview(null) }} /></div>
        </div>
      )}
    </div>
  );
}
