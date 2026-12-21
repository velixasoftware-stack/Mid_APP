const XLSX = require('xlsx');
const { Op } = require('sequelize');
const { Payor, PayorTestPrice, TestMaster, PayorUser } = require('../models');
const { salesPersonProblem } = require('../utils/salesPeople');
const { loginProblem, makeLogin } = require('./payorPortal.controller');

// GET /api/masters/payors
async function listPayors(req, res) {
  const { clientId } = req.user;
  const payors = await Payor.findAll({
    where: { clientId },
    // Its Payor Portal logins (usernames only - never the password).
    include: [{ model: PayorUser, attributes: ['id', 'username', 'name', 'mobile', 'active', 'lastLoginAt'] }],
    order: [['name', 'ASC'], [PayorUser, 'username', 'ASC']],
  });
  return res.json(payors);
}

const PHONE = /^[0-9+\-\s]{6,20}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TEXT = ['name', 'payorCode', 'contactPerson', 'mobile', 'whatsapp', 'email', 'address'];

/** The next free auto payor code for this lab: PY0001, PY0002 … */
async function nextPayorCode(clientId) {
  const rows = await Payor.findAll({ where: { clientId, payorCode: { [Op.iLike]: 'PY%' } }, attributes: ['payorCode'] });
  const max = rows.reduce((m, r) => Math.max(m, Number(String(r.payorCode).replace(/^PY/i, '')) || 0), 0);
  return `PY${String(max + 1).padStart(4, '0')}`;
}

/** The payor fields from the request, checked. Returns { fields } or { error }. */
function payorFields(body) {
  const fields = {};
  for (const k of TEXT) if (body[k] !== undefined) fields[k] = String(body[k] ?? '').trim() || null;
  if ('name' in fields && !fields.name) return { error: 'Payor name is required' };
  if (fields.payorCode && !/^[A-Za-z0-9-]{1,30}$/.test(fields.payorCode)) return { error: 'Payor code: letters, numbers or -, up to 30' };
  if (fields.mobile && !PHONE.test(fields.mobile)) return { error: 'Enter a valid mobile number' };
  if (fields.whatsapp && !PHONE.test(fields.whatsapp)) return { error: 'Enter a valid WhatsApp number' };
  if (fields.email && !EMAIL.test(fields.email)) return { error: 'Enter a valid email ID' };
  if (body.billingCycle !== undefined) {
    if (!['MONTHLY', 'WEEKLY'].includes(body.billingCycle)) return { error: 'billingCycle must be MONTHLY or WEEKLY' };
    fields.billingCycle = body.billingCycle;
  }
  for (const k of ['sendEmail', 'sendWhatsApp', 'active']) if (body[k] !== undefined) fields[k] = !!body[k];
  if (body.salesUserId !== undefined) fields.salesUserId = body.salesUserId === '' || body.salesUserId == null ? null : Number(body.salesUserId);
  return { fields };
}

async function payorProblem(clientId, merged, exceptId) {
  if (merged.sendEmail && !merged.email) return 'Enter the email ID to send reports by email';
  if (merged.sendWhatsApp && !(merged.whatsapp || merged.mobile)) return 'Enter the WhatsApp number to send reports on WhatsApp';
  const salesProblem = await salesPersonProblem(clientId, merged.salesUserId);
  if (salesProblem) return salesProblem;
  const notMe = exceptId ? { id: { [Op.ne]: exceptId } } : {};
  if (merged.name && await Payor.findOne({ where: { clientId, name: { [Op.iLike]: merged.name }, ...notMe } })) return 'A payor with this name already exists';
  if (merged.payorCode && await Payor.findOne({ where: { clientId, payorCode: { [Op.iLike]: merged.payorCode }, ...notMe } })) return `Payor code ${merged.payorCode} is already used`;
  return null;
}

/** { username, password } when the form asked for a new Payor Portal login. */
function loginFrom(body) {
  const username = String(body.loginUsername || '').trim();
  if (!username && !body.loginPassword) return null;
  return { username, password: String(body.loginPassword || ''), name: String(body.contactPerson || '').trim() || null };
}

// GET /api/masters/payors/next-code
async function getNextPayorCode(req, res) {
  return res.json({ payorCode: await nextPayorCode(req.user.clientId) });
}

// POST /api/masters/payors
// Body: { name, payorCode? (blank = auto), contactPerson, mobile, whatsapp, email, address, billingCycle, sendEmail, sendWhatsApp, salesUserId }
async function createPayor(req, res) {
  const { clientId } = req.user;
  const { fields, error } = payorFields(req.body);
  if (error) return res.status(400).json({ message: error });
  if (!fields.name) return res.status(400).json({ message: 'Payor name is required' });
  if (!fields.payorCode) fields.payorCode = await nextPayorCode(clientId);
  const problem = await payorProblem(clientId, fields);
  if (problem) return res.status(400).json({ message: problem });
  // Optional: the payor's Payor Portal login, made with the payor.
  const login = loginFrom(req.body);
  if (login) {
    const lp = await loginProblem(clientId, login);
    if (lp) return res.status(400).json({ message: lp });
  }
  const payor = await Payor.create({ clientId, billingCycle: 'MONTHLY', ...fields });
  if (login) await makeLogin(clientId, payor.id, { ...login, mobile: null });
  return res.status(201).json(payor);
}

// PUT /api/masters/payors/:id
async function updatePayor(req, res) {
  const { clientId } = req.user;
  const payor = await Payor.findOne({ where: { id: req.params.id, clientId } });
  if (!payor) return res.status(404).json({ message: 'Payor not found' });
  const { fields, error } = payorFields(req.body);
  if (error) return res.status(400).json({ message: error });
  if ('payorCode' in fields && !fields.payorCode) fields.payorCode = payor.payorCode || await nextPayorCode(clientId);
  const merged = { ...payor.toJSON(), ...fields };
  const problem = await payorProblem(clientId, { ...merged, name: fields.name, payorCode: fields.payorCode, salesUserId: fields.salesUserId }, payor.id);
  if (problem) return res.status(400).json({ message: problem });
  const login = loginFrom(req.body);
  if (login) {
    const lp = await loginProblem(clientId, login);
    if (lp) return res.status(400).json({ message: lp });
  }
  await payor.update(fields);
  if (login) await makeLogin(clientId, payor.id, { ...login, mobile: null });
  return res.json(payor);
}

// GET /api/masters/payors/:id/test-prices
async function listPayorTestPrices(req, res) {
  const { clientId } = req.user;
  const payor = await Payor.findOne({ where: { id: req.params.id, clientId } });
  if (!payor) return res.status(404).json({ message: 'Payor not found' });

  const prices = await PayorTestPrice.findAll({ where: { payorId: payor.id }, include: [TestMaster] });
  return res.json(prices);
}

// PUT /api/masters/payors/:id/test-prices  { testId, price }
async function setPayorTestPrice(req, res) {
  const { clientId } = req.user;
  const payor = await Payor.findOne({ where: { id: req.params.id, clientId } });
  if (!payor) return res.status(404).json({ message: 'Payor not found' });

  const { testId, price } = req.body;
  if (!testId || price == null) return res.status(400).json({ message: 'testId and price are required' });
  // Only one of this lab's own tests.
  if (!(await TestMaster.count({ where: { id: Number(testId) || 0, clientId } }))) return res.status(404).json({ message: 'Test not found' });

  const [record] = await PayorTestPrice.findOrCreate({ where: { payorId: payor.id, testId }, defaults: { price } });
  if (record.price != price) await record.update({ price });
  return res.json(record);
}

// GET /api/masters/payors/:id/test-prices/template  - every active test, pre-filled
// with this payor's current price where one is already set.
async function downloadPayorPriceTemplate(req, res) {
  const { clientId } = req.user;
  const payor = await Payor.findOne({ where: { id: req.params.id, clientId } });
  if (!payor) return res.status(404).json({ message: 'Payor not found' });

  const [tests, prices] = await Promise.all([
    TestMaster.findAll({ where: { clientId, active: true }, order: [['testCode', 'ASC']] }),
    PayorTestPrice.findAll({ where: { payorId: payor.id } }),
  ]);
  const priceByTestId = new Map(prices.map((p) => [p.testId, p.price]));

  const rows = tests.map((t) => ({
    TEST_CODE: t.testCode,
    TEST_NAME: t.testName,
    PRICE: priceByTestId.get(t.id) ?? '',
  }));

  const sheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'Payor Test Prices');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="payor-test-price-template.xlsx"`);
  return res.send(buffer);
}

/** Parses an uploaded TEST_CODE/TEST_NAME/PRICE sheet and validates each row, without writing anything. */
async function previewPayorPriceUpload(req, res) {
  const { clientId } = req.user;
  const payor = await Payor.findOne({ where: { id: req.params.id, clientId } });
  if (!payor) return res.status(404).json({ message: 'Payor not found' });
  if (!req.file) return res.status(400).json({ message: 'Excel/CSV file is required' });

  const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

  const testCodes = [...new Set(rows.map((r) => String(r.TEST_CODE || '').trim()).filter(Boolean))];
  const tests = await TestMaster.findAll({ where: { clientId, testCode: testCodes } });
  const testByCode = new Map(tests.map((t) => [t.testCode, t]));

  const preview = rows.map((r, idx) => {
    const testCode = String(r.TEST_CODE || '').trim();
    const price = Number(r.PRICE);
    const errors = [];
    if (!testCode) errors.push('TEST_CODE is missing');
    else if (!testByCode.has(testCode)) errors.push(`Unknown TEST_CODE: ${testCode}`);
    if (Number.isNaN(price) || price < 0) errors.push('PRICE is invalid');

    return {
      row: idx + 2, // account for header row
      testCode,
      testName: r.TEST_NAME,
      price,
      valid: errors.length === 0,
      errors,
    };
  });

  return res.json({
    totalRows: preview.length,
    validRows: preview.filter((r) => r.valid).length,
    invalidRows: preview.filter((r) => !r.valid).length,
    preview,
  });
}

// POST /api/masters/payors/:id/test-prices/upload/commit  { rows: [{ testCode, price }] }
async function commitPayorPriceUpload(req, res) {
  const { clientId } = req.user;
  const payor = await Payor.findOne({ where: { id: req.params.id, clientId } });
  if (!payor) return res.status(404).json({ message: 'Payor not found' });

  const { rows } = req.body;
  if (!Array.isArray(rows) || rows.length === 0) {
    return res.status(400).json({ message: 'rows array is required' });
  }

  const results = { success: [], errors: [] };
  for (const row of rows) {
    const test = await TestMaster.findOne({ where: { clientId, testCode: row.testCode } });
    if (!test || Number.isNaN(Number(row.price))) {
      results.errors.push({ testCode: row.testCode, reason: 'Invalid test code or price' });
      continue;
    }
    const [record] = await PayorTestPrice.findOrCreate({
      where: { payorId: payor.id, testId: test.id },
      defaults: { price: row.price },
    });
    if (record.price != row.price) await record.update({ price: row.price });
    results.success.push({ testCode: row.testCode, price: row.price });
  }

  return res.json(results);
}

module.exports = {
  getNextPayorCode,
  listPayors, createPayor, updatePayor, listPayorTestPrices, setPayorTestPrice,
  downloadPayorPriceTemplate, previewPayorPriceUpload, commitPayorPriceUpload,
};
