/**
 * Minimal HL7 v2 for the analyzer interface (middleware <-> LIMS):
 *  - parseResults: ORU^R01 result message -> { controlId, sendingApp, orders: [{ barcode, results: [{ code, value, unit, flag }] }] }
 *  - buildOrder:   one sample's tests as an ORM^O01 order message
 *  - buildAck:     ACK (AA accepted / AE error) for a received message
 * Segments are separated by CR (LF / CRLF also accepted); fields by "|",
 * components by "^". Only the fields LIMS needs are read.
 */

const pad = (n) => String(n).padStart(2, '0');
function hl7Time(d = new Date()) {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}
// HL7 delimiters can't appear inside a value - escape them.
const esc = (v) => String(v ?? '').replace(/\\/g, '\\E\\').replace(/\|/g, '\\F\\').replace(/\^/g, '\\S\\').replace(/&/g, '\\T\\').replace(/~/g, '\\R\\').replace(/[\r\n]+/g, ' ');
const unesc = (v) => String(v ?? '').replace(/\\F\\/g, '|').replace(/\\S\\/g, '^').replace(/\\T\\/g, '&').replace(/\\R\\/g, '~').replace(/\\E\\/g, '\\');

function segments(text) {
  return String(text || '').replace(/^﻿/, '').replace(/^\x0b|\x1c\r?$/g, '') // MLLP framing, if a middleware forwards it as-is
    .split(/\r\n|\r|\n/).map((s) => s.trim()).filter(Boolean).map((s) => s.split('|'));
}
// HL7 field n (1-based after the segment name); MSH counts its own "|" as field 1.
const field = (seg, n) => (seg[0] === 'MSH' ? seg[n - 1] : seg[n]) || '';
const comp = (value, i = 0) => unesc(String(value || '').split('^')[i] || '');

function parseResults(text) {
  const segs = segments(text);
  const msh = segs.find((s) => s[0] === 'MSH');
  if (!msh) throw new Error('Not an HL7 message (no MSH segment)');
  const type = field(msh, 9);
  const out = {
    controlId: field(msh, 10), sendingApp: comp(field(msh, 3)), sendingFacility: comp(field(msh, 4)), messageType: type, orders: [],
  };
  let current = null;
  for (const s of segs) {
    if (s[0] === 'OBR') {
      // The sample barcode: filler order number (OBR-3), else placer (OBR-2).
      const barcode = comp(field(s, 3)) || comp(field(s, 2));
      current = { barcode, testCode: comp(field(s, 4)), results: [] };
      out.orders.push(current);
    } else if (s[0] === 'ORC' && !current) {
      // Some middleware put the barcode only on ORC (ORC-3 / ORC-2).
      out.orcBarcode = comp(field(s, 3)) || comp(field(s, 2));
    } else if (s[0] === 'OBX') {
      if (!current) { current = { barcode: out.orcBarcode || '', results: [] }; out.orders.push(current); }
      current.results.push({
        code: comp(field(s, 3)),
        value: comp(field(s, 5)),
        unit: comp(field(s, 6)),
        flag: comp(field(s, 8)),
        status: comp(field(s, 11)), // F final, P preliminary, X cannot be obtained ...
      });
    }
  }
  for (const o of out.orders) if (!o.barcode && out.orcBarcode) o.barcode = out.orcBarcode;
  return out;
}

/** ORM^O01 new order for one sample: { barcode, patient: { umr, name, gender, age, ageUnit }, tests: [{ code, name }] }. */
function buildOrder({ barcode, patient = {}, tests = [], receivingApp = '' }) {
  const now = hl7Time();
  const sex = /^m/i.test(patient.gender || '') ? 'M' : /^f/i.test(patient.gender || '') ? 'F' : 'U';
  const lines = [
    `MSH|^~\\&|VELIXA-LIMS|LAB|${esc(receivingApp)}||${now}||ORM^O01|${esc(barcode)}-${now}|P|2.5`,
    `PID|1||${esc(patient.umr)}||${esc(patient.name)}||||${sex}|||||||||||||||||||||||${esc(patient.age ? `${patient.age} ${patient.ageUnit || 'Years'}` : '')}`,
    `ORC|NW|${esc(barcode)}|${esc(barcode)}||||||${now}`,
    ...tests.map((t, i) => `OBR|${i + 1}|${esc(barcode)}|${esc(barcode)}|${esc(t.code)}^${esc(t.name)}|||${now}`),
  ];
  return `${lines.join('\r')}\r`;
}

function buildAck(received, ok, text) {
  const now = hl7Time();
  return `${[
    `MSH|^~\\&|VELIXA-LIMS|LAB|${esc(received?.sendingApp)}|${esc(received?.sendingFacility)}|${now}||ACK^R01|ACK-${now}|P|2.5`,
    `MSA|${ok ? 'AA' : 'AE'}|${esc(received?.controlId)}|${esc(text)}`,
  ].join('\r')}\r`;
}

module.exports = { parseResults, buildOrder, buildAck };
