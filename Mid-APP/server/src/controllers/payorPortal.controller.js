const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Op } = require('sequelize');
const {
  Bill, BillItem, Client, ClientLocation, ClientTestPrice, ClientTestShortName, Patient, Payor, PayorTestPrice,
  PayorUser, Report, Sample, TestMaster,
} = require('../models');
const { isSentOut, IN_HOUSE } = require('../utils/sentOut');
const { applyLocationPrices } = require('../utils/location');
const { isBillableForClient } = require('../utils/testStatus');
const { radiologyOn } = require('../utils/radiology');
const { findOrCreatePatient } = require('./patient.controller');
const { createBill } = require('./billing.controller');

/*
 * The Payor Portal: a payor's own login (separate from lab staff). It can book
 * tests only under its own payor name, at its own negotiated prices, see only
 * its own bills, and print their released reports. Bookings land in the lab's
 * Sample Collection like any counter bill.
 */

/** The lab's main location: payor bookings are made there. */
async function mainLocationId(clientId) {
  const main = await ClientLocation.findOne({ where: { clientId, isMain: true }, attributes: ['id'] });
  return main?.id || null;
}

// GET /api/payor-portal/me
async function me(req, res) {
  const [user, client] = await Promise.all([
    PayorUser.findByPk(req.user.id, { include: [Payor] }),
    Client.findByPk(req.user.clientId),
  ]);
  return res.json({
    username: user.username,
    name: user.name,
    payor: { id: user.Payor.id, name: user.Payor.name, payorCode: user.Payor.payorCode },
    lab: { name: client.brandingName || client.clientName, logoPath: client.reportLogoPath || null },
  });
}

// GET /api/payor-portal/tests
// The tests this payor can book, each at the payor's price (the lab's standard
// price where the payor has none). Radiology exams need a slot booked at the
// lab, so they are not offered here while the Radiology module is on.
async function listTests(req, res) {
  const { clientId, payorId } = req.user;
  const locationId = await mainLocationId(clientId);
  const [prices, shortNames, payorPrices, radOn] = await Promise.all([
    ClientTestPrice.findAll({ where: { clientId, active: true }, include: [TestMaster] }),
    ClientTestShortName.findAll({ where: { clientId } }),
    PayorTestPrice.findAll({ where: { payorId } }),
    radiologyOn(clientId),
  ]);
  await applyLocationPrices(prices, locationId);
  const shortName = new Map(shortNames.map((s) => [s.testId, s.shortName]));
  const payorPrice = new Map(payorPrices.map((p) => [p.testId, Number(p.price)]));
  const data = prices
    .filter((p) => isBillableForClient(p, p.TestMaster) && !(radOn && p.TestMaster?.isRadiology))
    .map((p) => ({
      testId: p.testId,
      testName: p.TestMaster.testName,
      testCode: p.TestMaster.testCode || null,
      category: p.TestMaster.category || null,
      shortName: shortName.get(p.testId) || null,
      price: payorPrice.has(p.testId) ? payorPrice.get(p.testId) : Number(p.price),
    }))
    .sort((a, b) => a.testName.localeCompare(b.testName));
  return res.json(data);
}

const MOBILE = /^[0-9]{10}$/;

// POST /api/payor-portal/bookings
// { title, name, age, ageUnit, gender, mobile, email, address, testIds, referredDoctorName, remarks }
async function createBooking(req, res) {
  const { clientId, payorId } = req.user;
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const mobile = String(b.mobile || '').trim();
  if (!name) return res.status(400).json({ message: 'Patient name is required' });
  if (b.age === undefined || b.age === null || b.age === '' || !(Number(b.age) >= 0)) return res.status(400).json({ message: 'Patient age is required' });
  if (!['Male', 'Female', 'Other'].includes(b.gender)) return res.status(400).json({ message: 'Select the gender' });
  if (mobile && !MOBILE.test(mobile)) return res.status(400).json({ message: 'Enter a 10 digit mobile number' });
  const testIds = Array.isArray(b.testIds) ? [...new Set(b.testIds.map(Number).filter(Boolean))] : [];
  if (!testIds.length) return res.status(400).json({ message: 'Select at least one test' });

  // Only tests offered on the portal (no radiology exams while that module is on).
  if (await radiologyOn(clientId)) {
    const rad = await TestMaster.findAll({ where: { id: testIds, isRadiology: true }, attributes: ['testName'] });
    if (rad.length) return res.status(400).json({ message: `${rad.map((t) => t.testName).join(', ')}: radiology exams are booked at the lab` });
  }

  // The same patient again only when both the mobile and the name match -
  // a payor must never attach its booking to someone else's record.
  let patient = mobile ? await Patient.findOne({ where: { clientId, mobile, name: { [Op.iLike]: name } } }) : null;
  if (!patient) {
    try {
      patient = await findOrCreatePatient(clientId, {
        title: b.title, name, age: b.age, ageUnit: b.ageUnit, gender: b.gender, email: b.email, address: b.address,
      });
      if (mobile) await patient.update({ mobile });
    } catch (err) {
      return res.status(400).json({ message: err.message });
    }
  }

  // Booked through the normal billing logic: payor prices, samples for
  // Sample Collection, reports, the bill-created message. Everything a payor
  // can't decide (discount, payments, barcodes, the payor itself) is fixed here.
  req.body = {
    patientId: patient.id,
    testIds,
    referredDoctorName: String(b.referredDoctorName || '').trim() || 'Self',
    remarks: String(b.remarks || '').trim().slice(0, 500) || null,
    payorId,
    visitType: 'WALK-IN',
    priority: 'ROUTINE',
  };
  req.user.locationId = await mainLocationId(clientId);
  return createBill(req, res);
}

/** A bill's per-test progress, in words a payor understands. */
function stage(item) {
  if (item.status === 'CANCELLED' || item.Sample?.status === 'CANCELLED') return 'Cancelled';
  const s = item.Sample;
  if (!s) return 'Booked';
  // An outside lab's report is printed at the lab - it isn't on the online report.
  if (isSentOut(item)) return item.outsourceReportId ? 'Report at Lab' : 'In Process';
  if (s.status === 'RELEASED') return 'Report Ready';
  if (s.status === 'PENDING_COLLECTION') return 'Sample Pending';
  return 'In Process';
}

// GET /api/payor-portal/bills?from=&to=&search=
async function listBills(req, res) {
  const { clientId, payorId } = req.user;
  const today = new Date().toISOString().slice(0, 10);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : today;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : today;
  if ((new Date(to) - new Date(from)) / 86400000 > 92) return res.status(400).json({ message: 'Choose up to 3 months at a time' });
  const search = String(req.query.search || '').trim();
  const patientWhere = search ? {
    [Op.or]: [{ name: { [Op.iLike]: `%${search}%` } }, { mobile: { [Op.iLike]: `%${search}%` } }, { umr: { [Op.iLike]: `%${search}%` } }],
  } : undefined;
  const bills = await Bill.findAll({
    where: {
      clientId,
      payorId,
      walkInDate: { [Op.between]: [from, to] },
    },
    include: [
      { model: Patient, attributes: ['umr', 'title', 'name', 'age', 'ageUnit', 'gender', 'mobile'], ...(patientWhere ? { where: patientWhere } : {}) },
      { model: BillItem, include: [{ model: TestMaster, attributes: ['testName'] }, { model: Sample, attributes: ['id', 'status'], include: [{ model: Report, attributes: ['status'] }] }] },
    ],
    order: [['createdAt', 'DESC']],
    limit: 500,
  });
  return res.json(bills.map((bill) => {
    const tests = bill.BillItems.map((i) => ({ testName: i.TestMaster?.testName, price: Number(i.price), stage: stage(i) }));
    const live = tests.filter((t) => t.stage !== 'Cancelled');
    return {
      id: bill.id,
      billNo: bill.billNo,
      date: bill.walkInDate,
      createdAt: bill.createdAt,
      bookedHere: !!bill.bookedByPayorUserId,
      patient: bill.Patient,
      amount: Number(bill.totalAmount) - Number(bill.discount || 0),
      tests,
      reportsReady: live.filter((t) => t.stage === 'Report Ready').length,
      testCount: live.length,
    };
  }));
}

// GET /api/payor-portal/bills/:id/report-link
// The link of the bill's released report (the same page the report's QR code
// opens) - view, print and download PDF. Only this payor's own bills.
async function reportLink(req, res) {
  const { clientId, payorId } = req.user;
  const bill = await Bill.findOne({ where: { id: req.params.id, clientId, payorId } });
  if (!bill) return res.status(404).json({ message: 'Bill not found' });
  const released = await Sample.count({ where: { clientId, status: 'RELEASED' }, include: [{ model: BillItem, where: { billId: bill.id, ...IN_HOUSE }, attributes: [] }] });
  if (!released) return res.status(400).json({ message: 'No report is ready for this bill yet' });
  if (!bill.reportToken) await bill.update({ reportToken: crypto.randomBytes(16).toString('hex') });
  return res.json({ token: bill.reportToken });
}

/* ---- Lab side: the payor's logins (Payors screen) ---- */

const USERNAME = /^[A-Za-z0-9._@-]{3,60}$/;

function userJson(u) {
  return { id: u.id, payorId: u.payorId, username: u.username, name: u.name, mobile: u.mobile, active: u.active, lastLoginAt: u.lastLoginAt };
}

// GET /api/masters/payors/:id/users
async function listPayorUsers(req, res) {
  const { clientId } = req.user;
  const payor = await Payor.findOne({ where: { id: req.params.id, clientId } });
  if (!payor) return res.status(404).json({ message: 'Payor not found' });
  const users = await PayorUser.findAll({ where: { clientId, payorId: payor.id }, order: [['username', 'ASC']] });
  return res.json(users.map(userJson));
}

/** Why a new payor login can't be made with these details (null = fine). */
async function loginProblem(clientId, { username, password, mobile }) {
  const u = String(username || '').trim();
  if (!USERNAME.test(u)) return 'Username: 3 to 60 letters, numbers or . _ @ -';
  if (String(password || '').length < 6) return 'Password must be at least 6 characters';
  if (mobile && !MOBILE.test(String(mobile).trim())) return 'Enter a 10 digit mobile number';
  if (await PayorUser.findOne({ where: { clientId, username: { [Op.iLike]: u } } })) return `Username ${u} is already used by a payor login`;
  return null;
}

/** Makes a payor login (details already checked with loginProblem). */
async function makeLogin(clientId, payorId, { username, password, name, mobile }) {
  return PayorUser.create({
    clientId, payorId, username: String(username).trim(), name: String(name || '').trim() || null, mobile: String(mobile || '').trim() || null,
    passwordHash: await bcrypt.hash(String(password), 10), active: true,
  });
}

// POST /api/masters/payors/:id/users  { username, name, mobile, password }
async function createPayorUser(req, res) {
  const { clientId } = req.user;
  const payor = await Payor.findOne({ where: { id: req.params.id, clientId } });
  if (!payor) return res.status(404).json({ message: 'Payor not found' });
  const problem = await loginProblem(clientId, req.body);
  if (problem) return res.status(400).json({ message: problem });
  const user = await makeLogin(clientId, payor.id, req.body);
  return res.status(201).json(userJson(user));
}

// PUT /api/masters/payor-users/:userId  { name, mobile, active, password? }
async function updatePayorUser(req, res) {
  const { clientId } = req.user;
  const user = await PayorUser.findOne({ where: { id: req.params.userId, clientId } });
  if (!user) return res.status(404).json({ message: 'Payor login not found' });
  const fields = {};
  if (req.body.name !== undefined) fields.name = String(req.body.name || '').trim() || null;
  if (req.body.mobile !== undefined) {
    fields.mobile = String(req.body.mobile || '').trim() || null;
    if (fields.mobile && !MOBILE.test(fields.mobile)) return res.status(400).json({ message: 'Enter a 10 digit mobile number' });
  }
  if (req.body.active !== undefined) {
    fields.active = !!req.body.active;
    if (!fields.active) fields.currentSessionId = null; // signs them out at once
  }
  if (req.body.password) {
    if (String(req.body.password).length < 6) return res.status(400).json({ message: 'Password must be at least 6 characters' });
    fields.passwordHash = await bcrypt.hash(String(req.body.password), 10);
    fields.currentSessionId = null;
  }
  await user.update(fields);
  return res.json(userJson(user));
}

module.exports = {
  me, listTests, createBooking, listBills, reportLink, listPayorUsers, createPayorUser, updatePayorUser, loginProblem, makeLogin,
};
