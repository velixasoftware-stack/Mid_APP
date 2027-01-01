const PDFDocument = require('pdfkit');
const { StoredFile } = require('../models');
const { htmlToText, htmlImages } = require('./radiology');

/**
 * The released lab report as a PDF (A4), built on the server so it can be
 * sent on WhatsApp / email and downloaded from the patient's report link.
 * Mirrors the printed report (client/src/pages/Lab/LabReport.jsx): the lab's
 * letterhead (a full A4 page as each page's background, or a header strip),
 * the patient details box on every page, each service group's name, tests
 * with Parameter | Result | Bio. Ref. Interval | Method (abnormal in red),
 * interpretation / sample type / remarks, signatures and page numbers.
 */

const MM = 72 / 25.4;
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const SIDE = 12 * MM;
const IST_OFFSET_MS = 330 * 60 * 1000;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DARK = '#0f172a';
const MUTED = '#64748b';
const LINE = '#e2e8f0';

function fmtDateTime(d) {
  if (!d) return '—';
  const t = new Date(new Date(d).getTime() + IST_OFFSET_MS);
  const h = t.getUTCHours();
  const hh = String(((h + 11) % 12) + 1).padStart(2, '0');
  return `${String(t.getUTCDate()).padStart(2, '0')}-${MONTHS[t.getUTCMonth()]}-${t.getUTCFullYear()} ${hh}:${String(t.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
// Histopathology: Reported By / Verified By, and Authenticated By only when a different doctor authenticated.
const histoSigners = (h) => {
  const authOther = h.authenticatedBy && ![h.reportedBy, h.verifiedBy].includes(h.authenticatedBy);
  return [['Reported By', h.reportedBy], ['Verified By', h.verifiedBy], ['Authenticated By', authOther ? h.authenticatedBy : null]].filter(([, v]) => v);
};
const doctorLabel = (n) => {
  const s = String(n || '').trim();
  if (!s || /^(dr\.?\s*)?self$/i.test(s)) return 'Self';
  return /^dr\b\.?/i.test(s) ? s : `Dr. ${s}`;
};
const rangeLabel = (p) => {
  if (p.normalRangeText && String(p.normalRangeText).trim()) return String(p.normalRangeText);
  const has = p.normalRangeLow != null && p.normalRangeLow !== '' && p.normalRangeHigh != null && p.normalRangeHigh !== '';
  return has ? `${p.normalRangeLow} - ${p.normalRangeHigh}` : '';
};
/** Range with the unit after each line that ends in a number (as the printed report). */
function rangeWithUnit(p) {
  const range = rangeLabel(p);
  const unit = String(p.unit || '').trim();
  if (!unit) return range || '—';
  if (!range) return unit;
  return range.split('\n').map((l) => (/\d\s*$/.test(l) && !l.includes(unit) ? `${l.trimEnd()} ${unit}` : l)).join('\n');
}
const hasValue = (p) => p.value != null && String(p.value).trim() !== '';

/** A stored upload ("/uploads/<path>?v=...") as image bytes, if PDFKit can draw it (PNG / JPEG). */
async function loadImage(url) {
  if (!url) return null;
  const rel = decodeURIComponent(String(url).replace(/^.*\/uploads\//, '').replace(/\?.*$/, ''));
  if (!rel || rel.includes('..')) return null;
  const file = await StoredFile.findOne({ where: { path: rel } });
  if (!file?.data) return null;
  const buf = Buffer.from(file.data);
  const isPng = buf[0] === 0x89 && buf[1] === 0x50;
  const isJpg = buf[0] === 0xff && buf[1] === 0xd8;
  return isPng || isJpg ? buf : null;
}

async function buildReportPdf(report) {
  const { patient, client, bill } = report;
  const groups = report.groups || [{ name: null, tests: report.tests, doctor: report.doctor }];
  const tests = groups.flatMap((g) => g.tests);
  const collectedAt = tests.map((t) => t.collectedAt).filter(Boolean).sort()[0];
  const releasedAt = tests.map((t) => t.releasedAt).filter(Boolean).sort().slice(-1)[0];

  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, info: { Title: `Lab Report ${bill.billNo}`, Author: client.clientName } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  // Letterhead: a portrait image is a whole page (drawn behind each page, the
  // report fits between its header and footer); a wide one is a header strip.
  const letterhead = await loadImage(client.letterheadUrl);
  let fullPage = false;
  let stripH = 0;
  if (letterhead) {
    const img = doc.openImage(letterhead);
    fullPage = img.height / img.width >= 1;
    if (!fullPage) stripH = Math.min(150, (PAGE_W - 2 * SIDE) * (img.height / img.width));
  }
  const topMargin = fullPage ? (Number(client.letterheadTopMm) || 45) * MM : (letterhead ? 4 * MM + stripH + 8 : 14 * MM + 34);
  const bottomMargin = fullPage ? (Number(client.letterheadBottomMm) || 25) * MM : 14 * MM;
  const usableBottom = PAGE_H - bottomMargin - 14; // keep room for the page number

  // Accreditation logos (NABL etc.) the released tests were approved under -
  // fixed on each report at release, printed at the top right of every page.
  const accreditations = report.accreditations || [];
  const accrImages = (await Promise.all(accreditations.map((a) => loadImage(a.logoUrl)))).filter(Boolean);
  // With accredited tests on the report, the others are marked * (outside the scope).
  const titleOf = (t) => (accreditations.length && !t.accreditationLogoPath ? `${t.testName} *` : t.testName);

  const sigCache = new Map();
  const signature = async (url) => {
    if (!sigCache.has(url)) sigCache.set(url, await loadImage(url));
    return sigCache.get(url);
  };

  let y = 0;
  const pageDecor = () => {
    if (letterhead && fullPage) doc.image(letterhead, 0, 0, { width: PAGE_W, height: PAGE_H });
    else if (letterhead) doc.image(letterhead, SIDE, 4 * MM, { width: PAGE_W - 2 * SIDE, height: stripH });
    else {
      doc.fillColor(DARK).font('Helvetica-Bold').fontSize(15).text(client.clientName || '', SIDE, 12 * MM, { width: PAGE_W - 2 * SIDE });
      const line = [client.address, client.mobile, client.email].filter(Boolean).join(' · ');
      if (line) doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(line, SIDE, doc.y + 2, { width: PAGE_W - 2 * SIDE });
    }
    y = topMargin;
    // Patient details box - two columns, as on the printed report.
    const rows = [
      ['Patient Name', `${patient?.title ? `${patient.title} ` : ''}${patient?.name || ''}`, 'Order ID', bill.billNo],
      ['Age / Gender', `${patient?.age ? `${patient.age} ${patient.ageUnit === 'Months' ? 'Mths' : patient.ageUnit === 'Days' ? 'Days' : 'Yrs'}` : '—'} / ${patient?.gender || '—'}`, 'Order Date', fmtDateTime(bill.createdAt)],
      ['UMR', patient?.umr || '—', 'Collection Date', fmtDateTime(collectedAt)],
      ['Referred By', doctorLabel(bill.referredDoctor), 'Report Date', fmtDateTime(releasedAt)],
    ];
    const boxH = rows.length * 13 + 8;
    doc.save().roundedRect(SIDE, y, PAGE_W - 2 * SIDE, boxH, 4).fillOpacity(0.85).fill('#ffffff').restore();
    doc.roundedRect(SIDE, y, PAGE_W - 2 * SIDE, boxH, 4).lineWidth(0.6).strokeColor(LINE).stroke();
    const colW = (PAGE_W - 2 * SIDE) / 2;
    rows.forEach((r, i) => {
      const ry = y + 5 + i * 13;
      [[r[0], r[1], 0], [r[2], r[3], 1]].forEach(([label, value, c]) => {
        const x = SIDE + 8 + c * colW;
        doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(label, x, ry, { width: 80, lineBreak: false });
        doc.text(':', x + 80, ry, { lineBreak: false });
        doc.fillColor(DARK).font('Helvetica-Bold').fontSize(8.5).text(String(value), x + 88, ry, { width: colW - 100, lineBreak: false, ellipsis: true });
      });
    });
    y += boxH + 8;
  };
  const newPage = () => { doc.addPage(); pageDecor(); };
  const ensure = (h) => { if (y + h > usableBottom) { newPage(); return true; } return false; };

  // Columns: Parameter | Result | Bio. Ref. Interval | Method (34 / 16 / 28 / 22 %)
  const tw = PAGE_W - 2 * SIDE;
  const cols = [{ x: SIDE, w: tw * 0.34 }, { x: SIDE + tw * 0.34, w: tw * 0.16 }, { x: SIDE + tw * 0.5, w: tw * 0.28 }, { x: SIDE + tw * 0.78, w: tw * 0.22 }];
  const tableHead = () => {
    doc.save().rect(SIDE, y, tw, 15).fill('#f8fafc').restore();
    ['Parameter', 'Result', 'Bio. Ref. Interval', 'Method'].forEach((h, i) => doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(h, cols[i].x + 5, y + 4, { width: cols[i].w - 8 }));
    y += 16;
  };
  const testTitle = (name, contd) => {
    doc.save().roundedRect(SIDE, y, tw, 18, 3).fill('#f1f5f9').restore();
    doc.fillColor(DARK).font('Helvetica-Bold').fontSize(10).text(contd ? `${name} (contd.)` : name, SIDE + 7, y + 5, { width: tw - 14 });
    y += 21;
  };
  const textHeight = (text, font, size, width) => { doc.font(font).fontSize(size); return doc.heightOfString(String(text || ''), { width }); };

  pageDecor();
  for (let gi = 0; gi < groups.length; gi += 1) {
    const g = groups[gi];
    if (gi > 0) newPage(); // each service group on its own page, as printed
    if (g.name) {
      ensure(30);
      doc.fillColor('#1e3a8a').font('Helvetica-Bold').fontSize(12).text(String(g.name).toUpperCase(), SIDE, y, { width: tw, align: 'center' });
      y = doc.y + 3;
      doc.moveTo(SIDE, y).lineTo(PAGE_W - SIDE, y).lineWidth(1.4).strokeColor('#1e3a8a').stroke();
      y += 8;
    }
    for (const t of g.tests) {
      const rows = (t.parameters || []).filter((p) => !p.isInterpretation && hasValue(p));
      const notes = (t.parameters || []).filter((p) => p.isInterpretation && hasValue(p));
      // Title + head + first row stay together.
      ensure(21 + 16 + 18);
      testTitle(titleOf(t), false);
      // Workflow steps (histopathology etc.): accession number and gross description.
      if (t.accessionNo) {
        doc.fillColor(DARK).font('Helvetica-Bold').fontSize(9).text(`Accession No: ${t.accessionNo}`, SIDE, y + 1, { width: tw });
        y = doc.y + 3;
      }
      if (t.grossing?.description) {
        const extra = [t.grossing.pieces != null && `Pieces: ${t.grossing.pieces}`, t.grossing.cassettes != null && `Cassettes: ${t.grossing.cassettes}`, t.grossing.sizeWeight && `Size/Weight: ${t.grossing.sizeWeight}`].filter(Boolean).join(' · ');
        const body = extra ? `${t.grossing.description}\n${extra}` : t.grossing.description;
        ensure(textHeight(body, 'Helvetica', 9, tw) + 16);
        doc.fillColor(DARK).font('Helvetica-Bold').fontSize(9).text('Gross Description', SIDE, y + 2, { width: tw });
        doc.fillColor(DARK).font('Helvetica').fontSize(9).text(body, SIDE, doc.y + 1, { width: tw });
        y = doc.y + 6;
      }
      // Histopathology: case details, gross, microscopic description, diagnosis, synoptic, ancillary.
      if (t.histo) {
        const hc = t.histo;
        const kv = (label, value, bold = false) => {
          if (!value) return;
          const h = textHeight(String(value), 'Helvetica', 9, tw - 140) + 4;
          if (ensure(h)) testTitle(titleOf(t), true);
          doc.fillColor(DARK).font('Helvetica-Bold').fontSize(9).text(`${label}:`, SIDE, y + 2, { width: 136 });
          doc.fillColor(DARK).font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).text(String(value), SIDE + 140, y + 2, { width: tw - 140 });
          y = Math.max(doc.y, y + 12) + 1;
        };
        const section = (label, body, bold = false) => {
          if (!body) return;
          for (const [pi, para] of String(body).split(/\n/).entries()) {
            const hh = textHeight(para || ' ', bold ? 'Helvetica-Bold' : 'Helvetica', 9.5, tw) + (pi === 0 ? 18 : 3);
            if (ensure(hh)) testTitle(titleOf(t), true);
            if (pi === 0) { doc.fillColor('#1e3a8a').font('Helvetica-Bold').fontSize(10).text(label, SIDE, y + 5, { width: tw }); y = doc.y + 2; }
            doc.fillColor(DARK).font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5).text(para || ' ', SIDE, y, { width: tw });
            y = doc.y + 1;
          }
          y += 3;
        };
        kv('Accession No', hc.accessionNo, true);
        kv('Specimen', [hc.specimenType, hc.site].filter(Boolean).join(' - '));
        kv('Specimen Description', hc.description);
        kv('Fixation', hc.fixation);
        kv('Clinical History', hc.clinicalHistory);
        kv('Provisional Diagnosis', hc.provisionalDiagnosis);
        if (hc.gross) {
          const extra = [hc.gross.size && `Size: ${hc.gross.size}`, hc.gross.color && `Color: ${hc.gross.color}`, hc.gross.consistency && `Consistency: ${hc.gross.consistency}`].filter(Boolean).join(' · ');
          const blocks = hc.gross.blocks.length ? `Blocks: ${hc.gross.blocks.map((b) => `${b.id}${b.tissue ? ` - ${b.tissue}` : ''}${b.pieces != null ? ` (${b.pieces} pc)` : ''}`).join('; ')}` : '';
          section('GROSS EXAMINATION', [hc.gross.description, extra, hc.gross.otherFindings, blocks].filter(Boolean).join('\n'));
        }
        section('MICROSCOPIC DESCRIPTION', htmlToText(hc.microscopic));
        if (hc.stains) kv('Stains', hc.stains);
        section('DIAGNOSIS', htmlToText(hc.diagnosis), true);
        if (hc.synoptic.length) section('SYNOPTIC REPORT', hc.synoptic.map((x) => `${x.label}: ${x.value}`).join('\n'));
        if (hc.ancillary.length) section('ANCILLARY TESTS', hc.ancillary.map((x) => `${x.test}: ${x.result}${x.method ? ` (${x.method})` : ''}`).join('\n'));
        section('COMMENTS', hc.comments);
        if (hc.amendments.length) section('AMENDMENT', hc.amendments.map((x) => x.text).join('\n'));
        // With a signature the signers print on its line (below); without one, here.
        const by = g.doctor && g.compactSign ? '' : histoSigners(hc).map(([k, v]) => `${k}: ${v}`).join('     ');
        if (by) { ensure(14); doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(by, SIDE, y + 6, { width: tw }); y = doc.y + 2; }
        y += 8;
        continue; // eslint-disable-line no-continue
      }
      // Culture & sensitivity: growth, organisms, antibiotic sensitivity per organism, remarks.
      if (t.culture) {
        const c = t.culture;
        const line = (label, value, color = DARK) => {
          if (!value) return;
          if (ensure(14)) testTitle(titleOf(t), true);
          doc.fillColor(DARK).font('Helvetica-Bold').fontSize(9).text(`${label}:`, SIDE, y + 2, { width: 130 });
          doc.fillColor(color).font('Helvetica').fontSize(9).text(String(value), SIDE + 132, y + 2, { width: tw - 132 });
          y = Math.max(doc.y, y + 12) + 1;
        };
        if (c.critical) line('Critical', c.critical, '#b91c1c');
        line('Specimen', t.sampleType);
        line('Culture Result', c.growthLabel, c.growth === 'NO_GROWTH' ? DARK : '#b91c1c');
        if (c.growthType) line('Growth Type', c.growthType);
        if (c.noGrowthText) line('Remarks', c.noGrowthText);
        if (c.media) line('Media Used', c.media);
        if (c.incubation) line('Incubation', c.incubation);
        const sir = { S: 'S - Susceptible', I: 'I - Intermediate', R: 'R - Resistant' };
        const sirColor = { S: '#15803d', I: '#b45309', R: '#b91c1c' };
        for (const o of c.organisms) {
          y += 4;
          if (ensure(30)) testTitle(titleOf(t), true);
          doc.fillColor('#1e3a8a').font('Helvetica-BoldOblique').fontSize(10).text(o.name, SIDE, y + 2, { width: tw });
          y = doc.y + 1;
          const meta = [o.colonyCount && `Colony count: ${o.colonyCount} ${o.unit || ''}`.trim(), o.method && `Identification: ${o.method}`].filter(Boolean).join('   ·   ');
          if (meta) { doc.fillColor(DARK).font('Helvetica').fontSize(9).text(meta, SIDE, y + 1, { width: tw }); y = doc.y + 1; }
          if (o.remarks) { doc.fillColor('#475569').font('Helvetica').fontSize(9).text(o.remarks, SIDE, y + 1, { width: tw }); y = doc.y + 1; }
          if (o.ast.length) {
            y += 3;
            const ac = [{ x: SIDE, w: tw * 0.06 }, { x: SIDE + tw * 0.06, w: tw * 0.38 }, { x: SIDE + tw * 0.44, w: tw * 0.14 }, { x: SIDE + tw * 0.58, w: tw * 0.12 }, { x: SIDE + tw * 0.70, w: tw * 0.30 }];
            const astHead = () => {
              doc.save().rect(SIDE, y, tw, 15).fill('#f8fafc').restore();
              ['#', `Antibiotic${o.astMethod ? ` (${o.astMethod})` : ''}`, 'Zone (mm)', 'MIC', 'Interpretation'].forEach((h, i) => doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(h, ac[i].x + 4, y + 4, { width: ac[i].w - 6 }));
              y += 16;
            };
            if (ensure(16 + 14)) testTitle(titleOf(t), true);
            astHead();
            o.ast.forEach((r, i) => {
              const name = `${r.antibiotic}${r.code ? ` (${r.code})` : ''}`;
              const h = Math.max(textHeight(name, 'Helvetica', 9, ac[1].w - 6), textHeight(r.comment ? `${sir[r.interp] || ''} - ${r.comment}` : (sir[r.interp] || ''), 'Helvetica-Bold', 9, ac[4].w - 6)) + 6;
              if (ensure(h)) { testTitle(titleOf(t), true); astHead(); }
              doc.fillColor(DARK).font('Helvetica').fontSize(9).text(String(i + 1), ac[0].x + 4, y + 3, { width: ac[0].w - 6 });
              doc.text(name, ac[1].x + 4, y + 3, { width: ac[1].w - 6 });
              doc.text(r.zone || '—', ac[2].x + 4, y + 3, { width: ac[2].w - 6 });
              doc.text(r.mic || '—', ac[3].x + 4, y + 3, { width: ac[3].w - 6 });
              doc.fillColor(sirColor[r.interp] || DARK).font('Helvetica-Bold').fontSize(9).text(r.comment ? `${sir[r.interp] || '—'}  ${r.comment}` : (sir[r.interp] || '—'), ac[4].x + 4, y + 3, { width: ac[4].w - 6 });
              y += h;
              doc.moveTo(SIDE, y).lineTo(PAGE_W - SIDE, y).lineWidth(0.5).strokeColor(LINE).stroke();
            });
            if (o.astStandard) { doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(`As per ${o.astStandard}`, SIDE, y + 2, { width: tw }); y = doc.y + 1; }
          }
        }
        const para = (label, body) => {
          if (!body) return;
          const h = textHeight(body, 'Helvetica', 9, tw) + 16;
          if (ensure(h)) testTitle(titleOf(t), true);
          doc.fillColor(DARK).font('Helvetica-Bold').fontSize(9).text(label, SIDE, y + 6, { width: tw });
          doc.fillColor(DARK).font('Helvetica').fontSize(9).text(String(body), SIDE, doc.y + 1, { width: tw });
          y = doc.y + 2;
        };
        para('Interpretation', c.interpretation);
        para('Microbiologist Comment', c.comment);
        if (c.organisms.some((o) => o.ast.length)) {
          ensure(14);
          doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('S - Susceptible: likely to be inhibited at standard dose.  I - Intermediate: may respond at higher dose / exposure.  R - Resistant: not inhibited at standard dose.', SIDE, y + 6, { width: tw });
          y = doc.y + 2;
        }
        const by = [c.preparedBy && `Prepared by: ${c.preparedBy}`, c.verifiedBy && `Verified by: ${c.verifiedBy}`, c.authenticatedBy && `Authenticated by: ${c.authenticatedBy}`].filter(Boolean).join('     ');
        if (by) { ensure(14); doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(by, SIDE, y + 6, { width: tw }); y = doc.y + 2; }
        y += 8;
        continue; // eslint-disable-line no-continue
      }
      // Radiology exam: Findings and Impression (text), then its pictures.
      if (t.radiology) {
        for (const [label, html] of [['FINDINGS', t.radiology.findings], ['IMPRESSION', t.radiology.impression]]) {
          const body = htmlToText(html);
          if (!body) continue; // eslint-disable-line no-continue
          for (const [pi, para] of body.split(/\n/).entries()) {
            const h = textHeight(para || ' ', label === 'IMPRESSION' ? 'Helvetica-Bold' : 'Helvetica', 9.5, tw) + (pi === 0 ? 18 : 3);
            if (ensure(h)) testTitle(titleOf(t), true);
            if (pi === 0) { doc.fillColor(DARK).font('Helvetica-Bold').fontSize(10).text(label, SIDE, y + 4, { width: tw }); y = doc.y + 2; }
            doc.fillColor(DARK).font(label === 'IMPRESSION' ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5).text(para || ' ', SIDE, y, { width: tw });
            y = doc.y + 1;
          }
          y += 6;
        }
        for (const url of [...htmlImages(t.radiology.findings), ...htmlImages(t.radiology.impression)]) {
          const img = await loadImage(url); // eslint-disable-line no-await-in-loop
          if (!img) continue; // eslint-disable-line no-continue
          if (ensure(190)) testTitle(titleOf(t), true);
          try { doc.image(img, SIDE, y, { fit: [tw, 180], align: 'center' }); y += 186; } catch { /* unreadable image */ }
        }
        y += 8;
        continue; // eslint-disable-line no-continue
      }
      if (rows.length) tableHead();
      for (const p of rows) {
        const cells = [p.parameterName, String(p.value), rangeWithUnit(p), p.method || '—'];
        const h = Math.max(...cells.map((c, i) => textHeight(c, i === 1 && p.isAbnormal ? 'Helvetica-Bold' : 'Helvetica', i === 3 ? 8.5 : 9, cols[i].w - 8))) + 7;
        // This lab's sub headings (e.g. "Differential Count") just above the row, on the same page as it.
        const heads = (p.subHeadings || []).map((name) => [name, Math.max(16, textHeight(name, 'Helvetica-Bold', 9, tw - 10) + 6)]);
        if (ensure(h + heads.reduce((sum, [, hh]) => sum + hh, 0))) { testTitle(titleOf(t), true); tableHead(); }
        for (const [name, hh] of heads) {
          doc.fillColor(DARK).font('Helvetica-Bold').fontSize(9).text(name, SIDE + 5, y + 4, { width: tw - 10, underline: true });
          y += hh;
        }
        cells.forEach((c, i) => {
          const abnormal = i === 1 && p.isAbnormal;
          doc.fillColor(abnormal ? '#a21caf' : (i === 3 ? '#475569' : DARK)).font(abnormal ? 'Helvetica-Bold' : 'Helvetica').fontSize(i === 3 ? 8.5 : 9)
            .text(c, cols[i].x + 5, y + 3.5, { width: cols[i].w - 8 });
        });
        y += h;
        doc.moveTo(SIDE, y).lineTo(PAGE_W - SIDE, y).lineWidth(0.5).strokeColor(LINE).stroke();
      }
      const block = (label, body, color = DARK) => {
        const h = textHeight(body, 'Helvetica', 9, tw) + 16;
        if (ensure(h)) testTitle(titleOf(t), true);
        doc.fillColor(DARK).font('Helvetica-Bold').fontSize(9).text(label, SIDE, y + 4, { width: tw });
        doc.fillColor(color).font('Helvetica').fontSize(9).text(String(body), SIDE, doc.y + 1, { width: tw });
        y = doc.y + 4;
      };
      notes.forEach((p) => block(p.parameterName, p.value));
      if (t.sampleType && String(t.sampleType).trim()) {
        ensure(14);
        doc.fillColor(DARK).font('Helvetica-Bold').fontSize(9).text(`Sample Type: ${t.sampleType}`, SIDE, y + 4, { width: tw });
        y = doc.y + 2;
      }
      if (t.interpretation) block('Interpretation', t.interpretation, '#475569');
      if (t.remarks && String(t.remarks).trim()) block('Remarks', t.remarks);
      y += 8;
    }
    // The group's signature, bottom right of its last page section - with the
    // accreditation (NABL etc.) logos beside it, in the middle of that row.
    const drawAccr = (top, h) => {
      if (!accrImages.length) return;
      const w = accrImages.length * 62 + (accrImages.length - 1) * 6;
      let ax = (PAGE_W - w) / 2;
      for (const img of accrImages) {
        try { doc.image(img, ax, top + Math.max(0, h - 40), { fit: [62, 40], align: 'center', valign: 'bottom' }); } catch { /* unreadable logo */ }
        ax += 68;
      }
    };
    if (!g.doctor && accrImages.length) {
      ensure(50);
      drawAccr(y + 8, 40);
      y += 52;
    }
    if (g.doctor) {
      // The signing doctor on the right; a histopathology co-doctor, when there is one, beside it
      // (on the left of the row when there are no Reported / Verified By names there).
      const lastHisto = g.compactSign ? [...g.tests].reverse().find((t) => t.histo)?.histo : null;
      const byLine = lastHisto ? histoSigners(lastHisto) : [];
      const signers = [{ d: g.doctor, x: PAGE_W - SIDE - 170 }, ...(g.coDoctor ? [{ d: g.coDoctor, x: byLine.length ? PAGE_W - SIDE - 340 : SIDE }] : [])];
      const imgs = [];
      for (const sg of signers) imgs.push(await signature(sg.d.signatureUrl)); // eslint-disable-line no-await-in-loop
      const anyImg = imgs.some(Boolean);
      const h = (anyImg ? 40 : 0) + 34 + (signers.some((sg) => sg.d.qualification) ? 12 : 0);
      ensure(Math.max(h, 44) + 10);
      y += 8;
      drawAccr(y, h);
      let bottom = y;
      signers.forEach((sg, i) => {
        let yy = y;
        if (anyImg) { if (imgs[i]) { try { doc.image(imgs[i], sg.x + 35, yy, { fit: [100, 38], align: 'center' }); } catch { /* unreadable signature image */ } } yy += 40; }
        doc.fillColor(DARK).font('Helvetica-Bold').fontSize(11).text(sg.d.name || '', sg.x, yy, { width: 170, align: 'center' });
        if (sg.d.qualification) doc.fillColor('#334155').font('Helvetica').fontSize(9.5).text(sg.d.qualification, sg.x, doc.y + 1, { width: 170, align: 'center' });
        if (sg.d.designation) doc.fillColor('#475569').font('Helvetica').fontSize(9.5).text(sg.d.designation, sg.x, doc.y + 1, { width: 170, align: 'center' });
        bottom = Math.max(bottom, doc.y);
      });
      // Reported By / Verified By on the same line, bottom-aligned with the signature.
      byLine.forEach(([k, v], i) => {
        const bx = SIDE + i * 120;
        doc.fillColor('#64748b').font('Helvetica').fontSize(8).text(k, bx, bottom - 22, { width: 115 });
        doc.fillColor(DARK).font('Helvetica-Bold').fontSize(9).text(v, bx, bottom - 12, { width: 115 });
      });
      y = bottom + 6;
    }
  }
  if (accreditations.length && tests.some((t) => !t.accreditationLogoPath)) {
    ensure(16);
    const names = [...new Set(accreditations.map((a) => a.name))].join(' / ');
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(`* Test not under the scope of ${names} accreditation.`, SIDE, y + 6, { width: tw });
    y = doc.y + 2;
  }
  // No numeric values (radiology / culture only): no 'highlighted values' note.
  const noValues = tests.every((t) => t.radiology || t.culture || t.histo);
  const disclaimer = noValues ? 'This is a system-generated report. Please correlate clinically.' : 'This is a system-generated report. Highlighted values are outside the normal reference range. Please correlate clinically.';
  // Histopathology-only reports print no system-generated note.
  if (!tests.every((t) => t.histo)) {
    ensure(24);
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(disclaimer, SIDE, y + 8, { width: tw });
  }

  // Page numbers.
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    doc.fillColor('#94a3b8').font('Helvetica').fontSize(8).text(`Page ${i + 1} of ${range.count}`, SIDE, PAGE_H - bottomMargin - 10, { width: tw, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}

module.exports = { buildReportPdf };
