import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import QRCode from 'qrcode';
import { useParams, Link } from 'react-router-dom';
import api from '../../api/client';
import ShareButton from '../../components/ShareButton';
import OutsourceReport from '../../components/OutsourceReport';
import { ReportRemarks } from '../../components/Remarks';
import { doctorLabel, patientLabel, formatDateDMY } from '../../utils/format';
import Sparkline from '../../components/Sparkline';
import { rangeLabel } from '../../components/NormalRangeText';
import { analyzeLetterhead, DEFAULT_LETTERHEAD_TOP_MM, DEFAULT_LETTERHEAD_BOTTOM_MM } from '../../utils/letterhead';

/** Day-Month-Year and time, e.g. "16-OCT-2026 05:11 PM". */
function formatDateTime(d) {
  if (!d) return '—';
  const date = new Date(d);
  const time = date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  return `${formatDateDMY(date)} ${time}`;
}

/** Letterhead (or its reserved blank space) + title + patient details - printed identically at the top of every page. */
function ReportHeader({ report, includeHeader, releasedAt, onImageLoad, pageLetterhead, qr }) {
  const { patient, client } = report;
  // When the first sample on this report was collected.
  const collectedAt = (report.tests || []).map((t) => t.collectedAt).filter(Boolean).sort()[0];
  return (
    <>
      {/* A full-page letterhead is the page's own background (see LabReport) -
          its header design already sits in the page's top margin, so no
          header slot here at all. */}
      {!pageLetterhead && (<>
      {/* Always reserves the same space here, header shown or not - so a
          report printed without the digital header (onto paper that
          already has the lab's letterhead pre-printed on it) leaves that
          same blank area at the top instead of the content shifting up
          and colliding with the physical letterhead. */}
      {/* With the letterhead image shown, the slot is exactly the image's height (no empty band under a wide letterhead). */}
      <div className={`report-header-slot${includeHeader && client.letterheadUrl ? ' has-letterhead' : ''}`}>
        {includeHeader && (client.letterheadUrl ? (
          <img src={client.letterheadUrl} alt="Letterhead" className="report-letterhead" onLoad={onImageLoad} />
        ) : (
          <div className="report-header">
            {client.logoUrl && <img src={client.logoUrl} alt="Logo" className="report-logo" />}
            <div>
              <h2 style={{ margin: 0 }}>{client.clientName}</h2>
              <p style={{ margin: 0, color: '#64748b', fontSize: 13 }}>
                {[client.address, client.mobile, client.email].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>
        ))}
      </div>
      </>)}

      {/* Two columns of "Label : Value" rows (left: patient, right: order) -
          compact, so the results start higher up the page. Read row by row:
          each pair below is one row, left then right. */}
      {/* The report's QR code sits at the right of the patient details box (on
          every page) - scanning it opens this report online. qr = '' while the
          image is being made: an empty box of the same size keeps the layout. */}
      <div className={`lab-report-info-box${qr != null ? ' has-qr' : ''}`}>
      <div className="lab-report-info">
        <div><span>Patient Name</span><strong>{patientLabel(patient)}</strong></div>
        <div><span>Order ID</span><strong>{report.bill.billNo}</strong></div>
        <div><span>Age / Gender</span><strong>{patient?.age ? `${patient.age} Yrs` : '—'} / {patient?.gender || '—'}</strong></div>
        <div><span>Order Date</span><strong>{formatDateTime(report.bill.createdAt)}</strong></div>
        <div><span>UMR</span><strong>{patient?.umr}</strong></div>
        <div><span>Collection Date</span><strong>{formatDateTime(collectedAt)}</strong></div>
        <div><span>Referred By</span><strong>{doctorLabel(report.bill.referredDoctor) || 'Self'}</strong></div>
        <div><span>Report Date</span><strong>{formatDateTime(releasedAt)}</strong></div>
      </div>
      {qr != null && (
        <div className="report-qr" title="Scan to view this report">
          {qr ? <img src={qr} alt="QR code - scan to view this report" /> : <span className="report-qr-box" />}
        </div>
      )}
      </div>
    </>
  );
}

/**
 * The reference interval with the unit after it, e.g. "12 - 15 g/dL". A range
 * text of several lines gets the unit on each line ending in a number, unless
 * the text already says the unit.
 */
function rangeWithUnit(p) {
  const range = rangeLabel(p);
  const unit = (p.unit || '').trim();
  if (!unit) return range || '—';
  if (!range) return unit;
  return range.split('\n')
    .map((line) => (/\d\s*$/.test(line) && !line.includes(unit) ? `${line.trimEnd()} ${unit}` : line))
    .join('\n');
}

function ParamTableHead() {
  return <thead><tr><th>Parameter</th><th>Result</th><th>Bio. Ref. Interval</th><th>Method</th></tr></thead>;
}

/**
 * The report body as a flat list of the smallest pieces a page may break
 * between: a test's title, each result row, and each block below it
 * (interpretation, remarks), then the trend rows, signature and disclaimer.
 * testIdx ties a piece to its test, so a page can regroup its pieces into
 * that test's title + table + notes (and repeat the table head / mark it
 * "contd." when the test carries on from the previous page).
 */
/** The accreditation (NABL etc.) logos, printed beside the signature. */
function AccrLogos({ accreditations }) {
  // An empty cell when there are none, so the signature keeps its right-hand column.
  if (!accreditations?.length) return <div />;
  return (
    <div className="report-accreditations">
      {accreditations.map((a) => <img key={a.logoUrl} src={a.logoUrl} alt={`${a.name} accredited`} title={a.name} />)}
    </div>
  );
}

/**
 * The signing doctor (right), the accreditation logos (middle) and - on a
 * histopathology report - the co-doctor chosen at authentication (left).
 * compact: the smaller size used on histopathology reports.
 */
/** Histopathology: Reported By / Verified By (and Authenticated By only when a different doctor authenticated). */
function histoSigners(h) {
  if (!h) return [];
  const authOther = h.authenticatedBy && ![h.reportedBy, h.verifiedBy].includes(h.authenticatedBy);
  return [['Reported By', h.reportedBy], ['Verified By', h.verifiedBy], ['Authenticated By', authOther ? h.authenticatedBy : null]].filter(([, v]) => v);
}

// by: [label, name] pairs printed on the same line as the signature (histopathology).
function SignatureBlock({ doctor, coDoctor = null, compact = false, by = [], accreditations }) {
  const sign = (d, side) => (
    <div style={{ textAlign: 'center', justifySelf: side }}>
      {d.signatureUrl && (
        <img src={d.signatureUrl} alt="Signature" style={compact ? { height: 36, maxWidth: 140, objectFit: 'contain', display: 'block', margin: '0 auto 3px' } : { height: 50, display: 'block', margin: '0 auto 4px' }} />
      )}
      <div style={{ minWidth: compact ? 140 : 160 }}>
        <strong style={{ fontSize: compact ? 13 : 16 }}>{d.name}</strong>
        {d.qualification && <div style={{ fontSize: compact ? 12 : 14, color: '#334155', marginTop: 2 }}>{d.qualification}</div>}
        {d.designation && <div style={{ fontSize: compact ? 12 : 14, color: '#475569', marginTop: 2 }}>{d.designation}</div>}
      </div>
    </div>
  );
  if (by.length) {
    return (
      <div className="report-sign-row report-sign-line">
        {by.map(([k, v]) => <div key={k} className="report-sign-by"><span>{k}</span><b>{v}</b></div>)}
        {accreditations?.length ? <AccrLogos accreditations={accreditations} /> : null}
        {doctor && coDoctor && sign(coDoctor, 'auto')}
        {doctor && sign(doctor, 'auto')}
      </div>
    );
  }
  return (
    <div className="report-sign-row">
      {doctor && coDoctor ? sign(coDoctor, 'start') : <div />}
      <AccrLogos accreditations={accreditations} />
      {doctor ? sign(doctor, 'end') : <div />}
    </div>
  );
}

/**
 * Tests are laid out service group by service group (server order:
 * Haematology, Biochemistry, then the rest): each group after the first starts
 * on a new page, with its name above its tests and its own signature after them.
 * When the AI trend is included, each test's trend rows print right under
 * that test - so they stay inside its service group, before the signature.
 *
 * layout 'test' (test-wise): every test starts on its own page instead, under
 * its service group's name, with its own signature (whoever released it).
 */
/**
 * Accreditation (NABL etc.), fixed on each test at release: with accredited
 * tests on the report, the other tests' titles get a * and a note explains it.
 */
function withAccreditationMarks(data) {
  const accr = data?.accreditations || [];
  if (!data || !accr.length) return data;
  const mark = (t) => ({ ...t, displayTitle: t.accreditationLogoPath ? t.testName : `${t.testName} *` });
  const groups = (data.groups || []).map((g) => ({ ...g, tests: g.tests.map(mark) }));
  const anyMarked = groups.some((g) => g.tests.some((t) => !t.accreditationLogoPath));
  const names = [...new Set(accr.map((a) => a.name))].join(' / ');
  return { ...data, groups, tests: groups.flatMap((g) => g.tests), accreditationNote: anyMarked ? `* Test not under the scope of ${names} accreditation.` : null };
}

function buildUnits({ groups, trend, includeTrend, layout = 'department', accreditationNote = null, accreditations = [] }) {
  const units = [];
  const trendRows = includeTrend && trend ? trend.parameters : [];
  const trendByBarcode = new Map();
  for (const p of trendRows) trendByBarcode.set(p.barcode, [...(trendByBarcode.get(p.barcode) || []), p]);
  const placed = new Set();

  // One section = a group's name, its tests, then a signature. Department-wise
  // a section is a whole service group; test-wise it is one test.
  const sections = layout === 'test'
    ? groups.flatMap((g, gi) => g.tests.map((t, ti) => ({
      id: `g${gi}-t${ti}`, name: g.name, tests: [t], doctor: t.doctor || g.doctor, coDoctor: t.doctor ? t.coDoctor : g.coDoctor, compactSign: !!t.compactSign,
    })))
    : groups.map((g, gi) => ({ id: `g${gi}`, name: g.name, tests: g.tests, doctor: g.doctor, coDoctor: g.coDoctor, compactSign: !!g.compactSign }));

  let testIdx = 0;
  sections.forEach((sec, si) => {
    const start = units.length;
    const headKey = `${sec.id}-head`;
    // The service group's name heads its tests.
    units.push({
      key: headKey, kind: 'block', testIdx: null, keepWithNext: true, pageBreakBefore: si > 0, groupHead: true,
      node: (
        <div className={`report-group-head${si > 0 ? ' report-group-break' : ''}`}>
          {sec.name && <div className="report-group-title">{sec.name}</div>}
        </div>
      ),
    });
    // Histopathology with a signature: the signers print on the signature's line, not under the case.
    const sigBy = sec.compactSign && sec.doctor ? histoSigners([...sec.tests].reverse().find((t) => t.histo)?.histo) : [];
    sec.tests.forEach((t) => {
      const rows = (t.barcode && trendByBarcode.get(t.barcode)) || [];
      rows.forEach((r) => placed.add(r));
      addTestUnits(units, sigBy.length && t.histo ? { ...t, histo: { ...t.histo, signersInSign: true } } : t, testIdx++, rows);
    });
    // The signature, with the accreditation logos beside it (logos alone when no one signed).
    if (sec.doctor || accreditations.length) {
      units.push({ key: `${sec.id}-sig`, kind: 'block', testIdx: null, keepWithPrevious: true, node: <SignatureBlock doctor={sec.doctor} coDoctor={sec.coDoctor} compact={sec.compactSign} by={sigBy} accreditations={accreditations} /> });
    }
    // Tag the section's pieces, so a page its tests carry over onto repeats the group name at its top.
    units.slice(start).forEach((u) => { u.headKey = headKey; u.groupName = sec.name || null; });
  });
  // No numeric values on the report (radiology / culture only): no 'highlighted values' note.
  const onlyRadiology = groups.every((g) => g.tests.every((t) => t.radiology || t.culture || t.histo));
  const onlyHisto = groups.every((g) => g.tests.every((t) => t.histo));
  addTrailingUnits(units, { unplacedTrend: trendRows.filter((r) => !placed.has(r)), hasTrend: trendRows.length > 0, accreditationNote, onlyRadiology, onlyHisto });
  return units;
}

/** One trend row: parameter + insight on the left, sparkline with values on the right. */
function TrendRow({ p, showTest = false }) {
  return (
    <div className="trend-row">
      <div className="trend-row-main">
        <strong>{p.parameterName}</strong>
        {showTest && <span style={{ color: '#94a3b8', fontSize: 12 }}> · {p.testName}</span>}
        <p style={{ margin: '4px 0 0', fontSize: 13 }}>{p.insight}</p>
      </div>
      {/* The last few visits (server sends up to 3, this one last), each
          point labelled with its result value. */}
      <div className="trend-row-chart">
        <Sparkline points={p.history} showValues />
        <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
          {p.history.length} recorded value{p.history.length === 1 ? '' : 's'}
        </div>
      </div>
    </div>
  );
}

const AI_BADGE = <span className="trend-ai-badge">AI</span>;

/**
 * Report text from the radiology editor, cut into its top-level paragraphs /
 * lists / tables / pictures, so a long report can run on to the next page
 * between them. (The server keeps only plain formatting in it.)
 */
function htmlPieces(html) {
  const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
  const pieces = [];
  let inline = '';
  const flush = () => { if (inline.replace(/<br\s*\/?>/gi, '').replace(/&nbsp;/g, ' ').trim()) pieces.push(`<p>${inline}</p>`); inline = ''; };
  doc.body.firstChild.childNodes.forEach((n) => {
    const block = n.nodeType === 1 && /^(P|DIV|UL|OL|TABLE|H[1-6]|BLOCKQUOTE|HR|IMG)$/.test(n.nodeName);
    if (!block) { inline += n.nodeType === 1 ? n.outerHTML : (n.textContent || '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); return; }
    flush();
    const empty = n.nodeName !== 'IMG' && n.nodeName !== 'HR' && !n.textContent.trim() && !n.querySelector('img');
    if (!empty) pieces.push(n.outerHTML);
  });
  flush();
  return pieces;
}

/** A radiology exam on the report: Findings and Impression, as the radiologist wrote them. */
function addRadiologyUnits(units, t, testIdx) {
  [['Findings', t.radiology.findings, ''], ['Impression', t.radiology.impression, ' rad-impression']].forEach(([label, html, cls]) => {
    const pieces = htmlPieces(html);
    if (!pieces.length) return;
    pieces.forEach((p, i) => units.push({
      key: `t${testIdx}-${label}-${i}`, kind: 'block', testIdx, keepWithNext: false,
      node: (
        <div className="report-unit-pad report-rad">
          {i === 0 && <div className="report-rad-label">{label.toUpperCase()}:</div>}
          <div className={`rad-body${cls}`} dangerouslySetInnerHTML={{ __html: p }} />
        </div>
      ),
    }));
  });
}

/** ">10^5" -> >10<sup>5</sup> */
function Pow({ text }) {
  const parts = String(text || '').split(/\^(\d+)/);
  return <>{parts.map((p, i) => (i % 2 ? <sup key={i}>{p}</sup> : p))}</>;
}
const SIR_TEXT = { S: 'S - Susceptible', I: 'I - Intermediate', R: 'R - Resistant' };

/**
 * A culture & sensitivity test on the report: culture examination, organisms,
 * antibiotic sensitivity per organism (two columns), remarks, S/I/R key and
 * who prepared / verified / authenticated it. Long AST lists are cut into
 * pieces so the report can run on to the next page between them.
 */
function addCultureUnits(units, t, testIdx) {
  const c = t.culture;
  const first = c.organisms[0];
  const rows = [
    ['Specimen', t.sampleType],
    ['Culture Result', c.growthLabel, c.growth && c.growth !== 'NO_GROWTH' ? 'report-cul-red' : ''],
    c.growthType && ['Growth Type', c.growthType],
    first?.colonyCount && ['Colony Count', <><Pow text={first.colonyCount} /> {first.unit}</>],
    c.organisms.length > 0 && ['Organism Identified', <i>{c.organisms.map((o) => o.name).join(', ')}</i>, 'report-cul-org'],
    first?.method && ['Identification Method', [...new Set(c.organisms.map((o) => o.method).filter(Boolean))].join(', ')],
    c.noGrowthText && ['Remarks', c.noGrowthText],
    c.media && ['Media Used', c.media],
    c.incubation && ['Incubation', c.incubation],
  ].filter(Boolean).filter((r) => r[1]);
  if (c.critical) {
    units.push({ key: `t${testIdx}-cul-crit`, kind: 'block', testIdx, keepWithNext: true, node: <div className="report-cul-critical">⚠ Critical Result: {c.critical}</div> });
  }
  units.push({
    key: `t${testIdx}-cul-exam`, kind: 'block', testIdx,
    node: (
      <div className="report-cul-box">
        <div className="report-cul-head">Culture Examination</div>
        <div className="report-cul-exam">
          <table className="report-cul-kv"><tbody>{rows.map(([k, v, cls]) => <tr key={k}><td>{k}</td><td>:</td><td className={cls || undefined}>{v}</td></tr>)}</tbody></table>
          {c.images?.[0] && <img className="report-cul-img" src={c.images[0]} alt="Culture plate" />}
        </div>
      </div>
    ),
  });
  if (c.organisms.length > 0) {
    units.push({
      key: `t${testIdx}-cul-orgs`, kind: 'block', testIdx,
      node: (
        <div className="report-cul-box">
          <div className="report-cul-head">Organism Identification</div>
          <table className="report-cul-table">
            <thead><tr><th style={{ width: 50 }}>S.No.</th><th>Organism</th><th>Result</th></tr></thead>
            <tbody>{c.organisms.map((o, i) => (
              <tr key={i}><td>{i + 1}</td><td><i><b>{o.name}</b></i>{o.remarks ? <div className="report-cul-sub">{o.remarks}</div> : null}</td>
                <td>{c.growthLabel}{o.colonyCount ? <> (<Pow text={o.colonyCount} /> {o.unit})</> : null}</td></tr>
            ))}</tbody>
          </table>
        </div>
      ),
    });
  }
  const sirCell = (r) => (
    <td><span className={`report-sir report-sir-${r.interp || 'x'}`}>{SIR_TEXT[r.interp] || '—'}</span>{r.comment ? <div className="report-cul-sub">{r.comment}</div> : null}</td>
  );
  const astTable = (list, offset, showMic) => (
    <table className="report-cul-table report-cul-ast">
      <thead><tr><th style={{ width: 38 }}>S.No.</th><th>Antibiotic</th><th style={{ width: 62 }}>Zone (mm)</th>{showMic && <th style={{ width: 62 }}>MIC</th>}<th>Interpretation</th></tr></thead>
      <tbody>{list.map((r, i) => (
        <tr key={i}><td>{offset + i + 1}</td><td>{r.antibiotic}{r.code ? ` (${r.code})` : ''}</td><td>{r.zone || '—'}</td>{showMic && <td>{r.mic || '—'}</td>}{sirCell(r)}</tr>
      ))}</tbody>
    </table>
  );
  c.organisms.filter((o) => o.ast.length).forEach((o, oi) => {
    const showMic = o.ast.some((r) => r.mic);
    // Up to 20 antibiotics per piece, shown in two columns side by side.
    for (let start = 0; start < o.ast.length; start += 20) {
      const piece = o.ast.slice(start, start + 20);
      const half = Math.ceil(piece.length / 2);
      units.push({
        key: `t${testIdx}-cul-ast-${oi}-${start}`, kind: 'block', testIdx,
        node: (
          <div className="report-cul-box">
            {start === 0 && (
              <div className="report-cul-head">Antibiotic Sensitivity (AST) – Organism: <i>{o.name}</i>
                {(o.astMethod || o.astStandard) && <span className="report-cul-method"> · {[o.astMethod, o.astStandard].filter(Boolean).join(', ')}</span>}
              </div>
            )}
            <div className={piece.length > 5 ? 'report-cul-cols' : undefined}>
              {piece.length > 5 ? <>{astTable(piece.slice(0, half), start, showMic)}{astTable(piece.slice(half), start + half, showMic)}</> : astTable(piece, start, showMic)}
            </div>
          </div>
        ),
      });
    }
  });
  const remarks = [c.interpretation, c.comment].filter(Boolean);
  const anyAst = c.organisms.some((o) => o.ast.length);
  if (remarks.length || anyAst) {
    units.push({
      key: `t${testIdx}-cul-rem`, kind: 'block', testIdx,
      node: (
        <div className="report-cul-foot">
          {remarks.length > 0 && (
            <div className="report-cul-box">
              <div className="report-cul-head">Laboratory Remarks</div>
              <ul className="report-cul-list">{remarks.flatMap((r) => String(r).split(/\n+/)).filter((x) => x.trim()).map((x, i) => <li key={i}><Pow text={x} /></li>)}</ul>
            </div>
          )}
          {anyAst && (
            <div className="report-cul-box">
              <div className="report-cul-head">Interpretation</div>
              <table className="report-cul-kv report-cul-legend"><tbody>
                <tr><td><b>S – Susceptible</b></td><td>:</td><td>Organism is likely to be inhibited by the antibiotic at standard dose.</td></tr>
                <tr><td><b>I – Intermediate</b></td><td>:</td><td>Response may be achieved with higher dose / increased exposure.</td></tr>
                <tr><td><b>R – Resistant</b></td><td>:</td><td>Organism is not inhibited by the antibiotic at standard dose.</td></tr>
              </tbody></table>
            </div>
          )}
        </div>
      ),
    });
  }
  const by = [['Prepared By', c.preparedBy], ['Verified By', c.verifiedBy], ['Authenticated By', c.authenticatedBy]].filter(([, v]) => v);
  if (by.length) {
    units.push({
      key: `t${testIdx}-cul-by`, kind: 'block', testIdx, keepWithPrevious: true,
      node: <div className="report-cul-by">{by.map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}</div>,
    });
  }
}

/**
 * A histopathology case on the report: specimen details, gross, microscopy,
 * synoptic summary, ancillary tests, diagnosis, comments, amendments and who
 * reported / verified / authenticated it. Long rich text is cut into pieces so
 * it can run on to the next page.
 */
function addHistoUnits(units, t, testIdx) {
  const h = t.histo;
  const kv = (rows) => <table className="report-cul-kv"><tbody>{rows.filter((r) => r[1]).map(([k, v]) => <tr key={k}><td>{k}</td><td>:</td><td>{v}</td></tr>)}</tbody></table>;
  const box = (key, head, node) => units.push({ key: `t${testIdx}-hp-${key}`, kind: 'block', testIdx, node: <div className="report-cul-box">{head && <div className="report-cul-head">{head}</div>}<div className="report-hp-body">{node}</div></div> });
  box('spec', 'Specimen Details', kv([
    ['Accession No.', h.accessionNo], ['Specimen', [h.specimenType, h.site].filter(Boolean).join(' – ')], ['Description', h.description],
    ['Fixation', h.fixation], ['Clinical History', h.clinicalHistory], ['Provisional Diagnosis', h.provisionalDiagnosis],
  ]));
  if (h.gross) {
    const g = h.gross;
    box('gross', 'Gross Examination', (
      <div>
        <p className="report-hp-p">{g.description}</p>
        {kv([['Size', g.size], ['Colour', g.color], ['Consistency', g.consistency], ['Other Findings', g.otherFindings],
          ['Blocks', g.blocks.length ? g.blocks.map((b) => `${b.id}${b.tissue ? ` – ${b.tissue}` : ''}`).join('; ') : null], ['Stains', h.stains]])}
      </div>
    ));
  }
  const rich = (label, html, cls = '') => htmlPieces(html).forEach((p, i) => units.push({
    key: `t${testIdx}-hp-${label}-${i}`, kind: 'block', testIdx,
    node: (
      <div className="report-unit-pad report-rad">
        {i === 0 && <div className="report-rad-label">{label.toUpperCase()}:</div>}
        <div className={`rad-body${cls}`} dangerouslySetInnerHTML={{ __html: p }} />
      </div>
    ),
  }));
  rich('Microscopic Description', h.microscopic);
  if (h.images?.length) {
    units.push({ key: `t${testIdx}-hp-img`, kind: 'block', testIdx, node: <div className="report-hp-imgs">{h.images.map((u) => <img key={u} src={u} alt="Photomicrograph" />)}</div> });
  }
  if (h.synoptic?.length) box('syn', 'Synoptic Summary', kv(h.synoptic.map((x) => [x.label, x.value])));
  if (h.ancillary?.length) {
    box('anc', 'Ancillary Tests', (
      <table className="report-cul-table"><thead><tr><th>Test</th><th>Result</th><th>Method</th></tr></thead>
        <tbody>{h.ancillary.map((a, i) => <tr key={i}><td>{a.test}</td><td>{a.result}</td><td>{a.method || '—'}</td></tr>)}</tbody></table>
    ));
  }
  rich('Diagnosis', h.diagnosis, ' rad-impression');
  if (h.comments) box('com', 'Comments', <p className="report-hp-p">{h.comments}</p>);
  if (h.amendments?.length) {
    box('amd', 'Amendment', <ul className="report-cul-list">{h.amendments.map((a, i) => <li key={i}>{a.text}{a.at ? ` (${new Date(a.at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })})` : ''}</li>)}</ul>);
  }
  const by = h.signersInSign ? [] : histoSigners(h);
  if (by.length) {
    units.push({ key: `t${testIdx}-hp-by`, kind: 'block', testIdx, keepWithPrevious: true, node: <div className="report-cul-by">{by.map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}</div> });
  }
}

function addTestUnits(units, t, testIdx, trendRows = []) {
  if (t.histo) {
    units.push({ key: `t${testIdx}`, kind: 'title', testIdx, title: t.displayTitle || t.testName });
    addHistoUnits(units, t, testIdx);
    return;
  }
  if (t.culture) {
    units.push({ key: `t${testIdx}`, kind: 'title', testIdx, title: t.displayTitle || t.testName });
    addCultureUnits(units, t, testIdx);
    return;
  }
  if (t.radiology) {
    units.push({ key: `t${testIdx}`, kind: 'title', testIdx, title: t.displayTitle || t.testName });
    addRadiologyUnits(units, t, testIdx);
    return;
  }
  const hasValue = (p) => p.value != null && p.value.toString().trim() !== '';
  // Parameters left empty at result entry are optional and not printed.
  const numericParams = t.parameters.filter((p) => !p.isInterpretation && hasValue(p));
  const interpretationParams = t.parameters.filter((p) => p.isInterpretation && hasValue(p));
  units.push({ key: `t${testIdx}`, kind: 'title', testIdx, title: t.displayTitle || t.testName });
  // Workflow steps (histopathology etc.): accession number and gross description.
  if (t.accessionNo || t.grossing?.description) {
    const g = t.grossing || {};
    const grossExtra = [g.pieces != null && `Pieces: ${g.pieces}`, g.cassettes != null && `Cassettes: ${g.cassettes}`, g.sizeWeight && `Size/Weight: ${g.sizeWeight}`].filter(Boolean).join(' · ');
    units.push({
      key: `t${testIdx}-wf`, kind: 'block', testIdx,
      node: (
        <div>
          {t.accessionNo && <p className="report-wf-line"><strong>Accession No:</strong> {t.accessionNo}</p>}
          {t.grossing?.description && (
            <p className="report-wf-gross">
              <strong>Gross Description:</strong> {t.grossing.description}
              {grossExtra && <><br />{grossExtra}</>}
            </p>
          )}
        </div>
      ),
    });
  }
  numericParams.forEach((p) => {
    // This lab's sub headings (e.g. "Differential Count") just above the row, never left at a page foot without it.
    (p.subHeadings || []).forEach((name) => units.push({
      key: `t${testIdx}-h-${name}`, kind: 'row', testIdx, keepWithNext: true,
      node: <tr className="report-sub-heading"><td colSpan={4}>{name}</td></tr>,
    }));
    units.push({
      key: `t${testIdx}-r-${p.parameterName}`, kind: 'row', testIdx,
      node: (
        <tr>
          <td>{p.parameterName}</td>
          <td style={p.isAbnormal ? { color: '#a21caf', fontWeight: 700 } : undefined}>{p.value}</td>
          {/* The printed Normal Range text when set (may be several lines), else low - high - with the unit after it. */}
          <td className="report-ref-range">{rangeWithUnit(p)}</td>
          <td className="report-param-method">{(p.method && p.method.trim()) || '—'}</td>
        </tr>
      ),
    });
  });
  interpretationParams.forEach((p) => units.push({
    key: `t${testIdx}-i-${p.parameterName}`, kind: 'block', testIdx,
    node: (
      <div className="report-unit-pad">
        <strong>{p.parameterName}</strong>
        <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{p.value}</p>
      </div>
    ),
  }));
  // "Sample Type: Serum" in bold right after the test's results - kept on the
  // same page as its last result row.
  if (t.sampleType && t.sampleType.trim()) {
    units.push({
      key: `t${testIdx}-sample`, kind: 'block', testIdx, keepWithPrevious: true,
      node: <div className="report-sample-type"><strong>Sample Type: {t.sampleType}</strong></div>,
    });
  }
  if (t.interpretation) {
    units.push({
      key: `t${testIdx}-interp`, kind: 'block', testIdx,
      node: (
        <div className="report-unit-pad">
          <strong>Interpretation</strong>
          <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0', color: '#475569' }}>{t.interpretation}</p>
        </div>
      ),
    });
  }
  if (t.remarks && t.remarks.trim()) {
    units.push({ key: `t${testIdx}-rem`, kind: 'block', testIdx, node: <ReportRemarks text={t.remarks} /> });
  }
  if (trendRows.length > 0) {
    // Label kept with the first trend row so it's never stranded at a page foot.
    units.push({
      key: `t${testIdx}-trend-head`, kind: 'block', testIdx, keepWithNext: true,
      node: <div className="trend-test-head">{AI_BADGE} Trend</div>,
    });
    trendRows.forEach((p) => units.push({
      key: `t${testIdx}-trend-${p.parameterName}`, kind: 'block', testIdx,
      node: <TrendRow p={p} />,
    }));
  }
}

// After every group: any trend row not matched to a test on the report (e.g.
// from an older server without barcodes), then the disclaimer.
function addTrailingUnits(units, { unplacedTrend, hasTrend, accreditationNote, onlyRadiology = false, onlyHisto = false }) {
  if (unplacedTrend.length > 0) {
    units.push({
      key: 'trend-head', kind: 'block', testIdx: null, keepWithNext: true,
      node: <div className="trend-test-head" style={{ paddingTop: 24 }}>{AI_BADGE} AI Trend Report</div>,
    });
    unplacedTrend.forEach((p) => units.push({
      key: `trend-${p.testName}-${p.parameterName}`, kind: 'block', testIdx: null,
      node: <TrendRow p={p} showTest />,
    }));
  }

  // Histopathology-only reports print no system-generated note (an accreditation note still prints).
  if (onlyHisto && !accreditationNote) return;
  if (onlyHisto) {
    units.push({ key: 'disclaimer', kind: 'block', testIdx: null, keepWithPrevious: true, node: <p style={{ paddingTop: 18, margin: 0, fontSize: 12, color: '#64748b' }}>{accreditationNote}</p> });
    return;
  }
  units.push({
    key: 'disclaimer', kind: 'block', testIdx: null, keepWithPrevious: true,
    node: (
      <p style={{ paddingTop: 18, margin: 0, fontSize: 12, color: '#64748b' }}>
        {accreditationNote && <span style={{ display: 'block', marginBottom: 4 }}>{accreditationNote}</span>}
        This is a system-generated report.{onlyRadiology ? ' ' : <> <span style={{ color: '#a21caf', fontWeight: 700 }}>Highlighted</span> values are
        outside the normal reference range. </>}Please correlate clinically.
        {hasTrend && ' AI Trend compares against this patient\'s own past results for the same parameter - it is not a clinical diagnosis.'}
      </p>
    ),
  });
}

/**
 * Renders a run of units, regrouping consecutive pieces of one test into its
 * title + one table + its notes. contdTitle marks a test whose title was on
 * an earlier page.
 */
function UnitRun({ units }) {
  const out = [];
  let i = 0;
  while (i < units.length) {
    const u = units[i];
    if (u.testIdx == null) {
      out.push(<div key={u.key} className="report-unit">{u.node}</div>);
      i += 1;
      continue;
    }
    const group = [];
    while (i < units.length && units[i].testIdx === u.testIdx) group.push(units[i++]);
    const title = group.find((g) => g.kind === 'title');
    const rows = group.filter((g) => g.kind === 'row');
    const blocks = group.filter((g) => g.kind === 'block');
    out.push(
      <div key={`g-${u.key}`} className="report-test-block">
        <h4 className="report-test-title">{title ? title.title : `${u.contdTitle} (contd.)`}</h4>
        {rows.length > 0 && (
          <table className="report-param-table">
            <ParamTableHead />
            <tbody>{rows.map((r) => <Fragment key={r.key}>{r.node}</Fragment>)}</tbody>
          </table>
        )}
        {blocks.map((b) => <div key={b.key} className="report-unit">{b.node}</div>)}
      </div>,
    );
  }
  return out;
}

/**
 * Packs units onto A4 pages, given each unit's measured height and the room
 * left on a page under the repeated header. A test that carries over to a new
 * page costs an extra "(contd.)" title there, plus a table head if its rows
 * continue.
 */
function paginate(units, h) {
  const pages = [];
  let page = null;
  const newPage = () => { page = { units: [], used: 0, titled: new Set(), tabled: new Set() }; pages.push(page); };
  newPage();

  const costOf = (u, pg) => {
    let cost = h.units[u.key] || 0;
    if (u.testIdx != null && u.kind !== 'title' && !pg.titled.has(u.testIdx)) cost += h.contdTitle;
    if (u.kind === 'row' && !pg.tabled.has(u.testIdx)) cost += h.tableHead;
    return cost;
  };

  // Height of the start of a test (title + table head + first row/note), so a
  // heading is never stranded at a page foot without it.
  const testStartNeed = (i) => {
    const title = units[i];
    const first = units[i + 1];
    let need = h.units[title.key] || 0;
    if (first && first.testIdx === title.testIdx) {
      need += (h.units[first.key] || 0) + (first.kind === 'row' ? h.tableHead : 0);
      // Pieces that must stay with that first row (its Sample Type, the
      // group's signature, the disclaimer - e.g. a one-row test at a group's
      // end) move with it, so the title must have room for them too - else
      // the title is left alone at the page foot and its rows go over.
      let k = i + 2;
      // Sub headings above the first row: the row itself must fit too.
      for (; units[k - 1]?.keepWithNext && units[k]?.testIdx === title.testIdx; k += 1) need += h.units[units[k].key] || 0;
      for (let j = k; units[j]?.keepWithPrevious; j += 1) need += h.units[units[j].key] || 0;
    }
    return need;
  };

  units.forEach((u, i) => {
    // A new service group always starts on a fresh page.
    if (u.pageBreakBefore && page.units.length > 0) newPage();
    let cost = costOf(u, page);
    // Keep a test's title with its table head and first row (or first note),
    // a group heading with its first test's start, and the trend heading with
    // its first row - never stranded at a page foot.
    let need = cost;
    const next = units[i + 1];
    if (u.kind === 'title') {
      need = testStartNeed(i);
    } else if (u.keepWithNext && next) {
      need += next.kind === 'title' ? testStartNeed(i + 1) : (h.units[next.key] || 0);
    }
    // A group's signature and the closing disclaimer never sit alone on a
    // page - the piece before them (the last result row/note) moves over
    // with the whole chain if it doesn't all fit.
    for (let j = i + 1; units[j]?.keepWithPrevious; j += 1) need += h.units[units[j].key] || 0;
    if (page.units.length > 0 && page.used + need > h.available) {
      newPage();
      // The service group carries on from the previous page: repeat its name
      // at the top, as on the group's first page.
      if (u.groupName && !u.groupHead) {
        const { headKey } = u;
        page.units.push({
          key: `${headKey}-p${pages.length}`, kind: 'block', testIdx: null,
          node: <div className="report-group-head"><div className="report-group-title">{u.groupName}</div></div>,
        });
        page.used += h.units[headKey] || 0;
      }
      cost = costOf(u, page);
    }
    if (u.testIdx != null && u.kind !== 'title' && !page.titled.has(u.testIdx)) {
      const titleUnit = units.find((x) => x.kind === 'title' && x.testIdx === u.testIdx);
      page.units.push({ ...u, contdTitle: titleUnit?.title });
    } else {
      page.units.push(u);
    }
    if (u.testIdx != null) page.titled.add(u.testIdx);
    if (u.kind === 'row') page.tabled.add(u.testIdx);
    page.used += cost;
  });
  return pages.map((p) => p.units);
}

/**
 * A whole A4 page letterhead (portrait) is printed as each page's background
 * with the report on top of it; a header strip stays a header image above the
 * patient details. Also returns where the page letterhead's own header and
 * footer end, so the report fits between them (see utils/letterhead.js).
 */
function usePageLetterhead(url) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    setInfo(null);
    let alive = true;
    analyzeLetterhead(url).then((r) => { if (alive) setInfo(r); });
    return () => { alive = false; };
  }, [url]);
  return info?.isPage ? info : null;
}

/**
 * The lab report. Opened from Orders by bill (logged in), or - with
 * `publicToken` - from the QR code printed on a report (/r/<token>, no login,
 * view and print only).
 */
/**
 * embedded: { billId, ids, onClose } - shown inside Result Entry's Preview
 * window (same tab) as a provisional report, instead of as its own page.
 */
export default function LabReport({ publicToken, embedded } = {}) {
  const params = useParams();
  const billId = embedded?.billId ?? params.billId;
  // ?provisional=1&ids=… - the chosen tests as entered so far (Result Entry's Preview), not released yet.
  const query = new URLSearchParams(window.location.search);
  const provisional = !!embedded || (!publicToken && query.get('provisional') === '1');
  const provisionalIds = embedded ? embedded.ids : (query.get('ids') || '');
  const [report, setReport] = useState(null);
  const [trend, setTrend] = useState(null);
  const [error, setError] = useState('');
  const [includeHeader, setIncludeHeader] = useState(true);
  const [includeTrend, setIncludeTrend] = useState(false); // trend prints only once this is ticked
  // 'department': each service group continues page to page (default).
  // 'test': every test on its own page with its own signature. Remembered on this device.
  const [layout, setLayoutState] = useState(() => {
    try { return localStorage.getItem('reportLayout') === 'test' ? 'test' : 'department'; } catch { return 'department'; }
  });
  const setLayout = (v) => {
    setLayoutState(v);
    try { localStorage.setItem('reportLayout', v); } catch { /* storage unavailable - just not remembered */ }
  };
  const [heights, setHeights] = useState(null);
  const [qrImage, setQrImage] = useState('');
  const measureRef = useRef(null);

  useEffect(() => {
    if (publicToken) {
      api.get(`/public/reports/${publicToken}`)
        .then((r) => setReport(withAccreditationMarks(r.data)))
        .catch((err) => setError(err.response?.status === 404 ? 'This report link is not valid, or the report is not available any more.' : (err.response?.data?.message || 'Failed to load report')));
      return;
    }
    if (provisional) {
      api.get(`/report-view/bills/${billId}/provisional`, { params: { ids: provisionalIds } })
        .then((r) => setReport(withAccreditationMarks(r.data)))
        .catch((err) => setError(err.response?.data?.message || 'Failed to load the provisional report'));
      return;
    }
    api.get(`/report-view/bills/${billId}/report`)
      .then((r) => setReport(withAccreditationMarks(r.data)))
      .catch((err) => setError(err.response?.data?.message || 'Failed to load report'));
    // The AI trend report is a bonus add-on - if it fails for any reason, the
    // main report above still renders fine without it.
    api.get(`/report-view/bills/${billId}/trend`)
      // Only parameters the lab ticked "Trend" for come back - none ticked, no section.
      .then((r) => setTrend(r.data?.parameters?.length ? r.data : null))
      .catch(() => setTrend(null));
  }, [billId, publicToken, provisional, provisionalIds]);

  // QR code (in the patient details box on every page) opening this report's
  // public link - patient details and results, no login needed. Only for
  // clients Chief Admin enabled it for (Client.reportQrEnabled).
  const reportLink = report?.showQr && report.reportToken ? `${window.location.origin}/r/${report.reportToken}` : '';
  useEffect(() => {
    if (!reportLink) return undefined;
    let alive = true;
    QRCode.toDataURL(reportLink, { margin: 1, width: 240, errorCorrectionLevel: 'M' })
      .then((url) => { if (alive) setQrImage(url); })
      .catch(() => {});
    return () => { alive = false; };
  }, [reportLink]);

  // Older server responses have no groups - treat them as one unnamed group.
  const units = useMemo(() => (report && !report.outsource ? buildUnits({
    groups: report.groups || [{ name: null, tests: report.tests, doctor: report.doctor }],
    trend,
    includeTrend,
    layout,
    accreditationNote: report.accreditationNote,
    accreditations: report.accreditations || [],
  }) : []), [report, trend, includeTrend, layout]);

  // Measures every unit at the printed page's exact width (in a hidden copy)
  // so the print pages can be packed without anything spilling past a page.
  const measure = useCallback(() => {
    const root = measureRef.current;
    if (!root) return;
    const px = (sel) => root.querySelector(sel)?.getBoundingClientRect().height || 0;
    const unitHeights = {};
    root.querySelectorAll('[data-unit]').forEach((el) => { unitHeights[el.dataset.unit] = el.getBoundingClientRect().height; });
    const pageBody = px('[data-probe="body"]');
    if (!pageBody) return; // not laid out (e.g. already in print media) - keep the last measurement
    setHeights({
      units: unitHeights,
      tableHead: px('[data-probe="thead"]'),
      contdTitle: px('[data-probe="title"]'),
      // A few px of slack absorbs sub-pixel rounding between measure and print.
      available: pageBody - px('[data-probe="header"]') - px('[data-probe="footer"]') - 6,
    });
  }, []);

  useLayoutEffect(() => { measure(); }, [measure, units, includeHeader]);
  // Pictures inside report text (radiology) change heights once loaded - re-measure then.
  useEffect(() => {
    const root = measureRef.current;
    if (!root) return undefined;
    const onLoad = (e) => { if (e.target?.tagName === 'IMG') measure(); };
    root.addEventListener('load', onLoad, true);
    return () => root.removeEventListener('load', onLoad, true);
  }, [measure, report]);
  useEffect(() => { document.fonts?.ready.then(measure); }, [measure]);

  // Images (letterhead, signature) can change heights once loaded, and fonts
  // may settle late - re-measure right before printing, synchronously.
  useEffect(() => {
    const onBeforePrint = () => flushSync(() => measure());
    window.addEventListener('beforeprint', onBeforePrint);
    return () => window.removeEventListener('beforeprint', onBeforePrint);
  }, [measure]);

  const pageLetterheadInfo = usePageLetterhead(report?.client?.letterheadUrl);
  const pageLetterhead = !!pageLetterheadInfo;
  useLayoutEffect(() => { measure(); }, [measure, pageLetterhead]);

  const pages = useMemo(() => (heights ? paginate(units, heights) : [units]), [units, heights]);

  // Phones: the A4 pages shrink to the screen width (like a PDF viewer) instead
  // of being cut off - CSS reads --report-zoom (screen only, never print).
  useEffect(() => {
    const fit = () => {
      const a4 = 794; // 210 mm in CSS pixels
      document.documentElement.style.setProperty('--report-zoom', String(Math.min(1, (window.innerWidth - 20) / a4)));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  if (error) return <div className="card"><p className="error-text">{error}</p></div>;
  if (!report) return <p>Loading…</p>;
  // Everything reported by outside labs: their uploaded reports, on their letterheads.
  if (report.outsource) return <OutsourceReport info={report.outsource} />;

  const { tests } = report;
  const releasedAt = tests.map((t) => t.releasedAt).filter(Boolean).sort().slice(-1)[0];
  // The letterhead's height is only known once its image loads - re-measure then so pages split correctly.
  const header = (
    <>
      <ReportHeader report={report} includeHeader={includeHeader} releasedAt={releasedAt} onImageLoad={measure} pageLetterhead={pageLetterhead} qr={reportLink ? qrImage : null} />
      {/* On every page of a provisional preview. */}
      {provisional && <div className="report-provisional-title">PROVISIONAL REPORT</div>}
    </>
  );
  // Full-page letterhead: the report prints inside its blank middle - just
  // below its header, just above its footer (a lab's own Report Branding
  // values win over the detected ones). The same space is kept with the
  // header unticked, for printing onto pre-printed letterhead paper.
  const pageClass = pageLetterhead ? ' has-page-letterhead' : '';
  const pageStyle = pageLetterhead ? {
    paddingTop: `${report.client.letterheadTopMm ?? pageLetterheadInfo.topMm ?? DEFAULT_LETTERHEAD_TOP_MM}mm`,
    paddingBottom: `${report.client.letterheadBottomMm ?? pageLetterheadInfo.bottomMm ?? DEFAULT_LETTERHEAD_BOTTOM_MM}mm`,
  } : undefined;
  // An <img>, not a CSS background - browsers skip backgrounds when printing by default.
  const pageBackground = pageLetterhead && includeHeader
    ? <img src={report.client.letterheadUrl} alt="" className="report-page-bg" onLoad={measure} />
    : null;
  // Page footer: the page number.
  const footer = (label, probe = false) => (
    <div className="report-print-footer" {...(probe ? { 'data-probe': 'footer' } : {})}>{label}</div>
  );

  return (
    <div className={provisional ? 'report-is-provisional' : undefined}>
      {provisional && <div className="report-provisional-banner no-print">PROVISIONAL REPORT - results as entered, not yet approved or released.</div>}
      <div className="no-print report-toolbar">
        {publicToken ? (
          <strong className="public-report-title">{report.client.clientName} — Lab Report</strong>
        ) : (
          embedded
            ? <button type="button" className="secondary" onClick={embedded.onClose}>&larr; Close preview</button>
            : <Link to="/app/orders">&larr; Back to Orders</Link>
        )}
        {/* The Preview window shows the report as it will print - no layout options there. */}
        {!embedded && (
          <>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 0, fontWeight: 'normal' }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={includeHeader} onChange={(e) => setIncludeHeader(e.target.checked)} />
          Include letterhead/logo header
        </label>
        <div role="radiogroup" aria-label="Report layout" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {[['department', 'Department-wise'], ['test', 'Test-wise']].map(([value, label]) => (
            <label key={value} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 0, fontWeight: 'normal' }}>
              <input type="radio" name="reportLayout" style={{ width: 'auto' }} value={value} checked={layout === value} onChange={() => setLayout(value)} />
              {label}
            </label>
          ))}
        </div>
          </>
        )}
        {/* Always offered; ticking it adds the trend for the parameters the
            lab ticked "Trend" for in Test Parameters. */}
        {!publicToken && !embedded && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 0, fontWeight: 'normal' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={includeTrend} onChange={(e) => setIncludeTrend(e.target.checked)} />
            Include AI Trend Report
          </label>
        )}
        {includeTrend && !trend && (
          <span style={{ fontSize: 12, color: '#c2410c' }}>
            No trend parameters on this report - tick "Trend" against parameters in Test Parameters.
          </span>
        )}
        <div className="report-toolbar-actions">
          {!publicToken && !provisional && <ShareButton apiPath={`/report-view/bills/${billId}/report/share`} />}
          {/* The server-made PDF (the one sent on WhatsApp/email) - opened by the
              report's own random token, so it works on the patient's link too. */}
          {report.reportToken && !provisional && (
            <a
              className="button secondary"
              href={`${api.defaults.baseURL}/public/reports/${report.reportToken}/pdf`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ display: 'inline-flex', alignItems: 'center', padding: '8px 14px', borderRadius: 8, border: '1px solid #cbd5e1', textDecoration: 'none', color: '#0f172a', fontWeight: 600, fontSize: 14 }}
            >
              Download PDF
            </a>
          )}
          <button onClick={() => window.print()}>Print Report</button>
        </div>
      </div>

      {/* Some tests were sent to an outside lab - their own reports (staff only). */}
      {report.outsourced && <OutsourceReport info={report.outsourced} beside />}

      {/* On screen: one continuous sheet - unless the letterhead is a full A4
          page. Its footer artwork would then land in the middle of a long
          report, so the screen shows the real A4 pages instead (below). */}
      {!pageLetterhead && (
        <div className="report-sheet report-screen-only">
          {header}
          <UnitRun units={units} />
        </div>
      )}

      {/* The report prints on A4 - set only while this page is open, so bills
          and other printouts keep the printer's own paper size. */}
      <style>{'@page { size: A4; margin: 0; }'}</style>

      {/* Printed: real A4 pages, each starting with the same letterhead +
          patient details as page 1. */}
      <div className={`report-print-pages${pageLetterhead ? ' report-screen-paged' : ''}`}>
        {pages.map((pageUnits, i) => (
          <div className={`report-print-page${pageClass}`} style={pageStyle} key={i}>
            {pageBackground}
            <div className="report-print-header">{header}</div>
            <div className="report-print-body"><UnitRun units={pageUnits} /></div>
            {footer(`Page ${i + 1} of ${pages.length}`)}
          </div>
        ))}
      </div>

      {/* Hidden measuring copy at the printed page's width. */}
      <div className="report-measure" ref={measureRef} aria-hidden="true">
        <div className={`report-print-page${pageClass}`} style={{ ...pageStyle, height: 'auto' }}>
          <div className="report-print-header" data-probe="header">{header}</div>
          {footer('Page 1 of 1', true)}
        </div>
        <div className={`report-print-page report-measure-body${pageClass}`} style={pageStyle}><div data-probe="body" style={{ height: '100%' }} /></div>
        <div className="report-print-page" style={{ height: 'auto' }}>
          <div className="report-test-block" data-probe="title"><h4 className="report-test-title">Title (contd.)</h4></div>
          <table className="report-param-table"><thead data-probe="thead"><tr><th>Parameter</th><th>Result</th><th>Bio. Ref. Interval</th><th>Method</th></tr></thead></table>
          {units.map((u) => {
            if (u.kind === 'title') {
              return <div key={u.key} data-unit={u.key} className="report-test-block"><h4 className="report-test-title">{u.title}</h4></div>;
            }
            if (u.kind === 'row') {
              return <table key={u.key} className="report-param-table"><tbody data-unit={u.key}>{u.node}</tbody></table>;
            }
            return <div key={u.key} data-unit={u.key} className="report-unit">{u.node}</div>;
          })}
        </div>
      </div>
    </div>
  );
}
