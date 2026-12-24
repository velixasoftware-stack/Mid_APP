const crypto = require('crypto');
const { Op } = require('sequelize');
const {
  sequelize, Client, ClientTestPrice, TestMaster, ParameterMaster,
  LabIntegrationConfig, LabInstrument, LabInstrumentCode, LabInterfaceLog,
} = require('../models');
const { sha256 } = require('./labInterface.controller');

/**
 * Chief Admin (Admin) / Marketing Lead: a client's analyzer interface
 * (middleware API key, instruments, LIMS <-> analyzer code map, log) and its
 * barcode label printer settings. Routes check the client is the user's own
 * for a Marketing Lead.
 */

const LABEL_DEFAULTS = {
  enabled: false, printerName: '', language: 'ZPL', widthMm: 50, heightMm: 25, dpi: 203, copies: 1, autoPrint: true,
  fields: { patientName: true, ageGender: true, umr: false, testName: true, billNo: true, date: true, labName: false },
};
const labelsOf = (cfg) => ({ ...LABEL_DEFAULTS, ...(cfg?.labels || {}), fields: { ...LABEL_DEFAULTS.fields, ...(cfg?.labels?.fields || {}) } });

async function getOrCreate(clientId) {
  const [cfg] = await LabIntegrationConfig.findOrCreate({ where: { clientId }, defaults: { clientId } });
  return cfg;
}
async function clientOr404(req, res) {
  const client = await Client.findByPk(req.params.clientId, { attributes: ['id', 'clientCode', 'clientName', 'analyzerEnabled'] });
  if (!client) { res.status(404).json({ message: 'Client not found' }); return null; }
  return client;
}

// GET /api/admin/lab-integration/:clientId
async function getConfig(req, res) {
  const client = await clientOr404(req, res); if (!client) return undefined;
  const cfg = await LabIntegrationConfig.findOne({ where: { clientId: client.id } });
  const instruments = await LabInstrument.findAll({ where: { clientId: client.id }, order: [['name', 'ASC']] });
  const counts = instruments.length
    ? await LabInstrumentCode.findAll({ where: { instrumentId: instruments.map((i) => i.id) }, attributes: ['instrumentId', [sequelize.fn('COUNT', sequelize.col('id')), 'n']], group: ['instrumentId'], raw: true })
    : [];
  const countBy = new Map(counts.map((c) => [c.instrumentId, Number(c.n)]));
  return res.json({
    client,
    interface: {
      enabled: !!cfg?.interfaceEnabled,
      apiKeyHint: cfg?.apiKeyHint || '',
      apiKeyCreatedAt: cfg?.apiKeyCreatedAt || null,
      lastContactAt: cfg?.lastContactAt || null,
    },
    labels: labelsOf(cfg),
    instruments: instruments.map((i) => ({ ...i.toJSON(), codeCount: countBy.get(i.id) || 0 })),
  });
}

// PUT /api/admin/lab-integration/:clientId  { interfaceEnabled?, labels? }
async function saveConfig(req, res) {
  const client = await clientOr404(req, res); if (!client) return undefined;
  const cfg = await getOrCreate(client.id);
  const update = {};
  if (req.body.interfaceEnabled !== undefined) update.interfaceEnabled = !!req.body.interfaceEnabled;
  if (req.body.labels) {
    const l = req.body.labels;
    const num = (v, min, max, def) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
    update.labels = {
      enabled: !!l.enabled,
      printerName: String(l.printerName || '').trim().slice(0, 200),
      language: l.language === 'TSPL' ? 'TSPL' : 'ZPL',
      widthMm: num(l.widthMm, 20, 120, 50),
      heightMm: num(l.heightMm, 10, 100, 25),
      dpi: [203, 300, 600].includes(Number(l.dpi)) ? Number(l.dpi) : 203,
      copies: Math.round(num(l.copies, 1, 5, 1)),
      autoPrint: l.autoPrint !== false,
      fields: Object.fromEntries(Object.keys(LABEL_DEFAULTS.fields).map((k) => [k, !!(l.fields || {})[k]])),
    };
  }
  await cfg.update(update);
  return res.json({ message: 'Saved', interface: { enabled: cfg.interfaceEnabled }, labels: labelsOf(cfg) });
}

// POST /api/admin/lab-integration/:clientId/api-key - a new key for the middleware, shown once.
async function generateKey(req, res) {
  const client = await clientOr404(req, res); if (!client) return undefined;
  const cfg = await getOrCreate(client.id);
  const key = `vlx_${crypto.randomBytes(24).toString('hex')}`;
  await cfg.update({ apiKeyHash: sha256(key), apiKeyHint: key.slice(-4), apiKeyCreatedAt: new Date() });
  return res.json({ apiKey: key, message: 'Copy this key into the middleware now - it is not shown again. Any previous key stops working.' });
}

// POST /api/admin/lab-integration/:clientId/instruments  { name, code, protocol, connection }
async function saveInstrument(req, res) {
  const client = await clientOr404(req, res); if (!client) return undefined;
  const name = String(req.body.name || '').trim();
  const code = String(req.body.code || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!name || !code) return res.status(400).json({ message: 'Instrument name and code are required' });
  if (!/^[A-Z0-9_.-]{1,40}$/.test(code)) return res.status(400).json({ message: 'Code: letters, numbers, _ . - only (e.g. XN350)' });
  const values = {
    name, code, protocol: req.body.protocol === 'HL7' ? 'HL7' : 'ASTM',
    connection: String(req.body.connection || '').trim().slice(0, 200) || null,
    active: req.body.active !== false,
  };
  const clash = await LabInstrument.findOne({ where: { clientId: client.id, code, ...(req.params.instrumentId ? { id: { [Op.ne]: req.params.instrumentId } } : {}) } });
  if (clash) return res.status(409).json({ message: `Code ${code} is already used by ${clash.name}` });
  if (req.params.instrumentId) {
    const inst = await LabInstrument.findOne({ where: { id: req.params.instrumentId, clientId: client.id } });
    if (!inst) return res.status(404).json({ message: 'Instrument not found' });
    await inst.update(values);
    return res.json(inst);
  }
  return res.status(201).json(await LabInstrument.create({ clientId: client.id, ...values }));
}

// DELETE /api/admin/lab-integration/:clientId/instruments/:instrumentId
async function deleteInstrument(req, res) {
  const client = await clientOr404(req, res); if (!client) return undefined;
  const inst = await LabInstrument.findOne({ where: { id: req.params.instrumentId, clientId: client.id } });
  if (!inst) return res.status(404).json({ message: 'Instrument not found' });
  await sequelize.transaction(async (transaction) => {
    await LabInstrumentCode.destroy({ where: { instrumentId: inst.id }, transaction });
    await inst.destroy({ transaction });
  });
  return res.json({ message: `${inst.name} removed` });
}

// GET /api/admin/lab-integration/:clientId/instruments/:instrumentId/codes
// The client's billed tests with their parameters, and this instrument's codes for them.
async function getCodes(req, res) {
  const client = await clientOr404(req, res); if (!client) return undefined;
  const inst = await LabInstrument.findOne({ where: { id: req.params.instrumentId, clientId: client.id } });
  if (!inst) return res.status(404).json({ message: 'Instrument not found' });
  const priced = await ClientTestPrice.findAll({ where: { clientId: client.id }, attributes: ['testId'] });
  const testIds = priced.map((p) => p.testId);
  const tests = testIds.length ? await TestMaster.findAll({ where: { id: testIds }, attributes: ['id', 'testCode', 'testName', 'category'], order: [['testName', 'ASC']] }) : [];
  const params = testIds.length ? await ParameterMaster.findAll({
    where: { testId: testIds, active: true, isInterpretation: false, [Op.or]: [{ clientId: null }, { clientId: client.id }] },
    attributes: ['id', 'testId', 'parameterCode', 'parameterName', 'unit', 'sequence'], order: [['sequence', 'ASC'], ['id', 'ASC']],
  }) : [];
  const codes = await LabInstrumentCode.findAll({ where: { instrumentId: inst.id } });
  const testCode = new Map(codes.filter((c) => c.kind === 'TEST').map((c) => [c.testId, c.analyzerCode]));
  const paramCode = new Map(codes.filter((c) => c.kind === 'PARAMETER').map((c) => [c.parameterId, c.analyzerCode]));
  const byTest = new Map();
  for (const p of params) { if (!byTest.has(p.testId)) byTest.set(p.testId, []); byTest.get(p.testId).push(p); }
  return res.json({
    instrument: inst,
    tests: tests.map((t) => ({
      id: t.id, testCode: t.testCode, testName: t.testName, category: t.category, analyzerCode: testCode.get(t.id) || '',
      parameters: (byTest.get(t.id) || []).map((p) => ({ id: p.id, parameterCode: p.parameterCode, parameterName: p.parameterName, unit: p.unit, analyzerCode: paramCode.get(p.id) || '' })),
    })),
  });
}

// PUT /api/admin/lab-integration/:clientId/instruments/:instrumentId/codes
// { tests: [{ id, analyzerCode }], parameters: [{ id, analyzerCode }] } - replaces the map.
async function saveCodes(req, res) {
  const client = await clientOr404(req, res); if (!client) return undefined;
  const inst = await LabInstrument.findOne({ where: { id: req.params.instrumentId, clientId: client.id } });
  if (!inst) return res.status(404).json({ message: 'Instrument not found' });
  const clean = (v) => String(v || '').trim().slice(0, 60);
  const rows = [
    ...(req.body.tests || []).filter((t) => clean(t.analyzerCode)).map((t) => ({ instrumentId: inst.id, kind: 'TEST', testId: Number(t.id), analyzerCode: clean(t.analyzerCode) })),
    ...(req.body.parameters || []).filter((p) => clean(p.analyzerCode)).map((p) => ({ instrumentId: inst.id, kind: 'PARAMETER', parameterId: Number(p.id), analyzerCode: clean(p.analyzerCode) })),
  ];
  // An analyzer result code must point to one parameter only.
  const seen = new Map();
  for (const r of rows.filter((x) => x.kind === 'PARAMETER')) {
    const k = r.analyzerCode.toUpperCase();
    if (seen.has(k) && seen.get(k) !== r.parameterId) return res.status(400).json({ message: `Analyzer code ${r.analyzerCode} is used for two parameters - each result code must be unique on one instrument` });
    seen.set(k, r.parameterId);
  }
  await sequelize.transaction(async (transaction) => {
    await LabInstrumentCode.destroy({ where: { instrumentId: inst.id }, transaction });
    if (rows.length) await LabInstrumentCode.bulkCreate(rows, { transaction });
  });
  return res.json({ message: `${rows.length} code(s) saved for ${inst.name}` });
}

// GET /api/admin/lab-integration/:clientId/logs
async function listLogs(req, res) {
  const rows = await LabInterfaceLog.findAll({ where: { clientId: req.params.clientId }, order: [['id', 'DESC']], limit: 150 });
  return res.json(rows);
}

/** For lab users at collection time: this lab's label printer settings (no secrets in them). */
async function labelConfigForLab(req, res) {
  const cfg = await LabIntegrationConfig.findOne({ where: { clientId: req.user.clientId } });
  const client = await Client.findByPk(req.user.clientId, { attributes: ['clientName', 'brandingName'] });
  return res.json({ ...labelsOf(cfg), labName: client?.brandingName || client?.clientName || '' });
}

module.exports = {
  getConfig, saveConfig, generateKey, saveInstrument, deleteInstrument, getCodes, saveCodes, listLogs, labelConfigForLab,
};
