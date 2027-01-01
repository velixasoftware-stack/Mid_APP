const crypto = require('crypto');
const { Op } = require('sequelize');
const {
  Client, Sample, BillItem, Bill, Patient, TestMaster, ParameterMaster, Report,
  LabIntegrationConfig, LabInstrument, LabInstrumentCode, LabInterfaceLog,
} = require('../models');
const { runWithActor } = require('../utils/auditContext');
const { parseResults, buildOrder, buildAck } = require('../utils/hl7');

/**
 * Analyzer interface API for the lab's middleware (Mirth Connect / vendor
 * interface server). The middleware sits next to the analyzers (serial / LAN)
 * and talks to LIMS over HTTPS with the client's API key:
 *   GET  /api/interface/v1/orders?instrument=XN350        pending orders (JSON)
 *   GET  /api/interface/v1/orders/:barcode[?format=hl7]   host query when a tube is scanned
 *   POST /api/interface/v1/results                        results (JSON)
 *   POST /api/interface/v1/hl7                            results as HL7 ORU^R01 -> HL7 ACK
 * Results are saved as RESULT_ENTERED for the technician's review (Verify)
 * and the doctor's authentication (Release); a verified/released report is
 * never overwritten by the machine.
 */

const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const PENDING = ['COLLECTED', 'RECEIVED'];
const ACCEPTS_RESULTS = ['COLLECTED', 'RECEIVED', 'RESULT_ENTERED'];

/** API-key auth: X-API-Key header (or Authorization: Bearer). Sets req.lab = { clientId, config }. */
async function requireInterfaceKey(req, res, next) {
  const key = String(req.get('x-api-key') || (req.get('authorization') || '').replace(/^Bearer\s+/i, '')).trim();
  if (!key) return res.status(401).json({ message: 'API key required (X-API-Key header)' });
  const config = await LabIntegrationConfig.findOne({ where: { apiKeyHash: sha256(key) } });
  if (!config) return res.status(401).json({ message: 'Invalid API key' });
  if (!config.interfaceEnabled) return res.status(403).json({ message: 'The analyzer interface is switched off for this lab' });
  // The Analyser Interface module is switched per lab by Chief Admin.
  const lab = await Client.findByPk(config.clientId, { attributes: ['id', 'active', 'analyzerEnabled'] });
  if (!lab || !lab.active) return res.status(403).json({ message: 'This lab is inactive' });
  if (!lab.analyzerEnabled) return res.status(403).json({ message: 'The Analyser Interface module is not enabled for this lab' });
  // Remember when the middleware last called in (at most once a minute).
  if (!config.lastContactAt || Date.now() - new Date(config.lastContactAt).getTime() > 60 * 1000) {
    config.update({ lastContactAt: new Date() }, { hooks: false }).catch(() => {});
  }
  req.lab = { clientId: config.clientId, config };
  return runWithActor('analyzer interface', next);
}

const log = (clientId, entry) => LabInterfaceLog.create({ clientId, ...entry, detail: String(entry.detail || '').slice(0, 2000) })
  .catch((e) => console.error('LabInterfaceLog write failed:', e.message));

async function findInstrument(clientId, code) {
  if (!code) return null;
  return LabInstrument.findOne({ where: { clientId, code: String(code).trim(), active: true } });
}

/** testId -> analyzer test code, parameterId -> analyzer code, analyzer code -> parameterId (for one instrument). */
async function codeMaps(instrumentId) {
  const rows = await LabInstrumentCode.findAll({ where: { instrumentId } });
  const testCode = new Map(); const paramCode = new Map(); const paramByCode = new Map();
  for (const r of rows) {
    if (r.kind === 'TEST' && r.testId) testCode.set(r.testId, r.analyzerCode);
    if (r.kind === 'PARAMETER' && r.parameterId) { paramCode.set(r.parameterId, r.analyzerCode); paramByCode.set(r.analyzerCode.toUpperCase(), r.parameterId); }
  }
  return { testCode, paramCode, paramByCode };
}

const sampleInclude = [
  Report,
  {
    model: BillItem,
    include: [
      { model: TestMaster, include: [{ model: ParameterMaster, where: { active: true }, required: false, separate: true }] },
      { model: Bill, include: [Patient] },
    ],
  },
];

/** One sample as an order for an instrument (null if that instrument runs none of its test). */
function orderJson(s, maps) {
  const test = s.BillItem?.TestMaster;
  const patient = s.BillItem?.Bill?.Patient || {};
  const params = (test?.ParameterMasters || []).filter((p) => !maps || maps.paramCode.has(p.id));
  const testCode = maps ? maps.testCode.get(test?.id) : test?.testCode;
  if (maps && !testCode && params.length === 0) return null;
  return {
    barcode: s.barcode,
    sampleId: s.id,
    status: s.status,
    billNo: s.BillItem?.Bill?.billNo,
    orderedAt: s.BillItem?.Bill?.createdAt,
    collectedAt: s.collectedAt,
    patient: { umr: patient.umr, name: patient.name, gender: patient.gender, age: patient.age, ageUnit: patient.ageUnit },
    test: { code: testCode || test?.testCode, name: test?.testName, limsCode: test?.testCode },
    parameters: params.map((p) => ({ code: maps ? maps.paramCode.get(p.id) : p.parameterCode, name: p.parameterName, unit: p.unit })),
  };
}

// GET /api/interface/v1/orders?instrument=CODE
async function listOrders(req, res) {
  const { clientId } = req.lab;
  const instrument = await findInstrument(clientId, req.query.instrument);
  if (req.query.instrument && !instrument) return res.status(404).json({ message: `Unknown instrument "${req.query.instrument}"` });
  const maps = instrument ? await codeMaps(instrument.id) : null;
  const samples = await Sample.findAll({
    where: { clientId, status: PENDING, createdAt: { [Op.gte]: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } },
    include: sampleInclude, order: [['id', 'ASC']], limit: 500,
  });
  const orders = samples.filter((s) => s.BillItem?.status !== 'CANCELLED' && !s.BillItem?.outsourceLabId).map((s) => orderJson(s, maps)).filter(Boolean);
  log(clientId, { instrumentCode: instrument?.code, direction: 'ORDER_OUT', status: 'OK', detail: `${orders.length} pending order(s) listed` });
  return res.json({ instrument: instrument?.code || null, count: orders.length, orders });
}

// GET /api/interface/v1/orders/:barcode?instrument=CODE&format=hl7  (host query)
async function getOrder(req, res) {
  const { clientId } = req.lab;
  const barcode = String(req.params.barcode || '').trim();
  const instrument = await findInstrument(clientId, req.query.instrument);
  if (req.query.instrument && !instrument) return res.status(404).json({ message: `Unknown instrument "${req.query.instrument}"` });
  const s = await Sample.findOne({ where: { clientId, barcode }, include: sampleInclude });
  const fail = (code, message) => {
    log(clientId, { instrumentCode: instrument?.code, direction: 'ORDER_OUT', barcode, status: 'REJECTED', detail: message });
    return res.status(code).json({ message });
  };
  if (!s) return fail(404, 'No sample with this barcode');
  if (s.status === 'PENDING_COLLECTION') return fail(409, 'Sample not collected yet');
  if (s.status === 'CANCELLED' || s.BillItem?.status === 'CANCELLED') return fail(409, 'Test was cancelled');
  if (s.BillItem?.outsourceLabId) return fail(409, 'Test was sent to an outside lab');
  if (['VERIFIED', 'RELEASED'].includes(s.status)) return fail(409, `Already ${s.status.toLowerCase()} - not sent again`);
  const order = orderJson(s, instrument ? await codeMaps(instrument.id) : null);
  if (!order) return fail(404, `${instrument.code} runs none of this sample's tests (no code mapping)`);
  log(clientId, { instrumentCode: instrument?.code, direction: 'ORDER_OUT', barcode, status: 'OK', detail: `${order.test.name}: ${order.parameters.length} parameter(s)` });
  if (String(req.query.format).toLowerCase() === 'hl7') {
    res.type('application/hl7-v2');
    return res.send(buildOrder({
      barcode, patient: order.patient, receivingApp: instrument?.code,
      tests: [{ code: order.test.code, name: order.test.name }],
    }));
  }
  return res.json(order);
}

/**
 * Saves one sample's results from an instrument: { barcode, results: [{ code, value, unit?, flag? }] }.
 * Returns { status: OK|PARTIAL|REJECTED, saved, unmapped, message }.
 */
async function acceptResults(clientId, instrument, barcode, results) {
  const { saveSampleResults } = require('./lab.controller'); // eslint-disable-line global-require
  const out = { barcode, saved: 0, unmapped: [] };
  const reject = (message) => ({ ...out, status: 'REJECTED', message });
  if (!barcode) return reject('No barcode in the result');
  const sample = await Sample.findOne({ where: { clientId, barcode: String(barcode).trim() }, include: sampleInclude });
  if (!sample) return reject('No sample with this barcode');
  if (sample.BillItem?.status === 'CANCELLED' || sample.status === 'CANCELLED') return reject('Test was cancelled');
  if (sample.BillItem?.outsourceLabId) return reject('Test was sent to an outside lab');
  if (sample.status === 'PENDING_COLLECTION') return reject('Sample not collected yet');
  if (sample.isHisto) return reject('Histopathology test - it is reported in Histopathology, not from a machine');
  if (sample.isCulture) return reject('Culture test - its result is entered in Microbiology, not from a machine');
  if (!ACCEPTS_RESULTS.includes(sample.status)) return reject(`Report already ${sample.status.toLowerCase()} - machine result not applied (re-open it in LIMS to change)`);

  const { paramByCode } = await codeMaps(instrument.id);
  const testParamIds = new Set((sample.BillItem?.TestMaster?.ParameterMasters || []).map((p) => p.id));
  const values = [];
  for (const r of results || []) {
    const code = String(r.code || '').trim();
    const parameterId = paramByCode.get(code.toUpperCase());
    const value = r.value == null ? '' : String(r.value).trim();
    if (!parameterId || !testParamIds.has(parameterId)) { if (code) out.unmapped.push(code); continue; }
    if (value === '') continue;
    values.push({ parameterId, value });
  }
  if (values.length === 0) return reject(`No mapped values (codes received: ${(results || []).map((r) => r.code).join(', ') || 'none'})`);

  // The analyzer has the tube, so a collected sample counts as received too.
  const extraUpdate = sample.status === 'COLLECTED' ? { receivedAt: new Date(), receivedBy: `${instrument.code} (analyzer)` } : {};
  await saveSampleResults(sample, clientId, values, { extraUpdate });
  out.saved = values.length;
  return { ...out, status: out.unmapped.length ? 'PARTIAL' : 'OK', message: `${values.length} value(s) saved for ${sample.BillItem?.TestMaster?.testName}${out.unmapped.length ? `; not mapped: ${out.unmapped.join(', ')}` : ''}` };
}

async function acceptAndLog(clientId, instrument, barcode, results) {
  let r;
  try { r = await acceptResults(clientId, instrument, barcode, results); } catch (err) { r = { barcode, status: 'ERROR', message: err.message, saved: 0, unmapped: [] }; }
  log(clientId, { instrumentCode: instrument.code, direction: 'RESULT_IN', barcode, status: r.status, detail: r.message });
  return r;
}

// POST /api/interface/v1/results  { instrument, barcode, results: [...] }  or  { instrument, samples: [{ barcode, results }] }
async function postResults(req, res) {
  const { clientId } = req.lab;
  const instrument = await findInstrument(clientId, req.body.instrument);
  if (!instrument) return res.status(404).json({ message: `Unknown instrument "${req.body.instrument || ''}" - add it on the Lab Integration screen` });
  const batch = Array.isArray(req.body.samples) ? req.body.samples : [{ barcode: req.body.barcode, results: req.body.results }];
  const out = [];
  for (const s of batch.slice(0, 200)) out.push(await acceptAndLog(clientId, instrument, s.barcode, s.results)); // eslint-disable-line no-await-in-loop
  const ok = out.some((r) => r.status === 'OK' || r.status === 'PARTIAL');
  return res.status(ok ? 200 : 422).json({ results: out });
}

// POST /api/interface/v1/hl7?instrument=CODE   body: HL7 v2 ORU^R01 (text)  -> HL7 ACK
async function postHl7(req, res) {
  const { clientId } = req.lab;
  const text = typeof req.body === 'string' ? req.body : '';
  res.type('application/hl7-v2');
  let msg;
  try { msg = parseResults(text); } catch (err) {
    log(clientId, { direction: 'RESULT_IN', status: 'REJECTED', detail: `HL7: ${err.message}` });
    return res.status(400).send(buildAck(null, false, err.message));
  }
  // The instrument: ?instrument=, else the message's sending application (MSH-3).
  const instrument = await findInstrument(clientId, req.query.instrument || msg.sendingApp);
  if (!instrument) {
    const m = `Unknown instrument "${req.query.instrument || msg.sendingApp}"`;
    log(clientId, { direction: 'RESULT_IN', status: 'REJECTED', detail: `HL7: ${m}` });
    return res.status(404).send(buildAck(msg, false, m));
  }
  const out = [];
  for (const o of msg.orders) out.push(await acceptAndLog(clientId, instrument, o.barcode, o.results.filter((r) => r.status !== 'X'))); // eslint-disable-line no-await-in-loop
  const ok = out.some((r) => r.status === 'OK' || r.status === 'PARTIAL');
  return res.status(ok ? 200 : 422).send(buildAck(msg, ok, out.map((r) => `${r.barcode}: ${r.message}`).join('; ').slice(0, 400)));
}

module.exports = { requireInterfaceKey, listOrders, getOrder, postResults, postHl7, sha256, acceptResults };
