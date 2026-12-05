#!/usr/bin/env node
/**
 * Analyzer simulator - plays the lab's middleware + analyzer for testing the
 * two-way interface without a real machine.
 *
 *   node tools/analyzer-simulator.js            -> runs every pending order for the instrument
 *   node tools/analyzer-simulator.js BARCODE    -> runs one sample (host query, like a scanned tube)
 *
 * For each sample it: asks LIMS for the order (GET /orders/BARCODE, HL7 ORM),
 * "runs" the test with realistic random values for the mapped codes, and sends
 * them back as an HL7 ORU^R01 message (POST /hl7), printing LIMS's HL7 ACK.
 * Settings: tools/simulator.local.json { apiBase, apiKey, instrument } (git-ignored).
 * Needs Node 18+ (built-in fetch).
 */
const fs = require('fs');
const path = require('path');

const cfgPath = path.join(__dirname, 'simulator.local.json');
if (!fs.existsSync(cfgPath)) {
  console.error(`Missing ${cfgPath} - create it with { "apiBase": "...", "apiKey": "...", "instrument": "SIM01" }`);
  process.exit(1);
}
const { apiBase, apiKey, instrument } = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const headers = { 'X-API-Key': apiKey };

// Typical adult ranges per analyzer code - values are drawn around them, now and then a bit outside.
const RANGES = {
  HGB: [11.5, 16.5, 1], HCT: [36, 48, 1], RBC: [3.9, 5.6, 2], MCV: [80, 100, 1], MCH: [27, 33, 1], MCHC: [31.5, 35, 1],
  RDW: [11.5, 14.5, 1], MPV: [7.5, 11, 1], WBC: [4000, 11000, 0], PLT: [1.5, 4.1, 2], 'NEU%': [40, 75, 1], 'LYM%': [20, 40, 1],
  'EOS%': [1, 6, 1], 'MON%': [2, 10, 1], 'BAS%': [0, 1.5, 1], GLUF: [70, 110, 0], GLUPP: [90, 150, 0], GLUR: [70, 160, 0],
  CHOL: [130, 240, 0], HDL: [35, 65, 0], LDL: [60, 160, 0], TG: [60, 200, 0], TBIL: [0.3, 1.3, 2], DBIL: [0.05, 0.3, 2],
  ALT: [8, 45, 0], AST: [10, 40, 0], ALP: [40, 130, 0], UREA: [15, 45, 0], CREA: [0.6, 1.3, 2], UA: [3, 7.5, 1],
  T3: [0.8, 2, 2], T4: [5, 12, 1], TSH: [0.4, 4.5, 2], HBA1C: [4.5, 7.5, 1],
};
function valueFor(code) {
  const [lo, hi, dp] = RANGES[code.toUpperCase()] || [1, 100, 1];
  const span = hi - lo;
  const v = lo - span * 0.1 + Math.random() * span * 1.2; // ~10% chance each side of being abnormal
  return Math.max(0, v).toFixed(dp);
}
const ts = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);

async function runSample(barcode) {
  console.log(`\n=== Tube ${barcode} scanned on ${instrument} ===`);
  const q = await fetch(`${apiBase}/orders/${encodeURIComponent(barcode)}?instrument=${instrument}`, { headers });
  const order = await q.json().catch(() => ({}));
  if (!q.ok) { console.log(`LIMS: ${q.status} ${order.message || ''}`); return; }
  console.log(`Order from LIMS: ${order.patient?.name} (${order.patient?.umr}) - ${order.test?.name} [${order.parameters.map((p) => p.code).join(', ')}]`);

  const results = order.parameters.map((p) => ({ code: p.code, name: p.name, unit: p.unit || '', value: valueFor(p.code) }));
  const msg = [
    `MSH|^~\\&|${instrument}|LAB|VELIXA-LIMS|LAB|${ts()}||ORU^R01|SIM${Date.now()}|P|2.5`,
    `PID|1||${order.patient?.umr || ''}||${order.patient?.name || ''}`,
    `OBR|1|${barcode}|${barcode}|${order.test?.code}^${order.test?.name}`,
    ...results.map((r, i) => `OBX|${i + 1}|NM|${r.code}^${r.name}||${r.value}|${r.unit}|||||F`),
  ].join('\r');
  console.log('Analyzer results:', results.map((r) => `${r.code}=${r.value}`).join('  '));

  const res = await fetch(`${apiBase}/hl7?instrument=${instrument}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/hl7-v2' }, body: `${msg}\r` });
  const ack = await res.text();
  const msa = ack.split(/\r|\n/).find((l) => l.startsWith('MSA')) || ack;
  console.log(`LIMS ACK: ${msa}`);
}

(async () => {
  const barcode = process.argv[2];
  if (barcode) { await runSample(barcode); return; }
  const r = await fetch(`${apiBase}/orders?instrument=${instrument}`, { headers });
  const list = await r.json().catch(() => ({}));
  if (!r.ok) { console.log(`LIMS: ${r.status} ${list.message || ''}`); return; }
  console.log(`${list.count} pending order(s) for ${instrument}`);
  for (const o of list.orders) await runSample(o.barcode); // eslint-disable-line no-await-in-loop
})().catch((e) => { console.error('Simulator error:', e.message); process.exit(1); });
