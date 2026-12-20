const { Op } = require('sequelize');
const { Bill, BillItem, Sample, Report, Refund, BillDiscount, DuePayment } = require('../models');
const { locationWhere } = require('../utils/location');
const { financeOwnOnly } = require('../utils/financeScope');
const { screensForUser } = require('./roleScreen.controller');

// Labs are in India and the server runs in UTC: "today" is the IST day.
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Start of the IST day `daysAgo` days before today, as a Date. */
function istDayStart(daysAgo = 0) {
  const istNow = new Date(Date.now() + IST_OFFSET_MS);
  const midnightIst = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - IST_OFFSET_MS;
  return new Date(midnightIst - daysAgo * DAY_MS);
}

/** "YYYY-MM-DD" of a date, in IST. */
function istKey(date) {
  return new Date(new Date(date).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Percent change from `before` to `now`, or null when there is nothing to compare with. */
function change(now, before) {
  if (!before) return null;
  return Math.round(((now - before) / before) * 100);
}

const PENDING = ['PENDING_COLLECTION', 'COLLECTED', 'RECEIVED'];
const IN_PROCESS = ['RESULT_ENTERED', 'VERIFIED'];

/**
 * GET /api/dashboard/home - the lab home page's numbers, for this lab and
 * (for a location-bound session) this location:
 * today vs yesterday tiles, today's test status, and 7 days of collections.
 * Money figures are only sent to users who can open Billing or Reports.
 */
async function home(req, res) {
  const { clientId } = req.user;
  const loc = locationWhere(req);
  const today = istDayStart(0);
  const yesterday = istDayStart(1);
  const weekStart = istDayStart(6);

  const access = req.user.screenAccess || await screensForUser(req.user);
  const seesMoney = access.isAdmin || access.screens.includes('billing') || access.screens.includes('reports');
  // Lab figures (tests, pending results, released reports, test status) only for roles with a lab screen.
  const LAB_SCREENS = ['lab', 'pending-tests', 'barcode-receive', 'reports', 'wf-collection', 'wf-accession', 'wf-grossing', 'wf-result-entry', 'wf-quality-review', 'wf-doctor-approval'];
  const seesLab = access.isAdmin || access.screens.some((k) => LAB_SCREENS.includes(k));
  // Money: everyone's bills for ADMIN / "Finance: All Users", else only the user's own.
  const ownOnly = await financeOwnOnly(req);
  const mine = ownOnly ? { createdByUserId: req.user.id } : {};
  // Patients Today is not finance: shown to everyone, counting every patient (not only the user's own bills).
  const patientCounts = async (from, to) => (await Bill.findAll({
    where: { clientId, ...loc, createdAt: { [Op.gte]: from, ...(to ? { [Op.lt]: to } : {}) } },
    attributes: ['patientId'],
  })).reduce((set, b) => set.add(b.patientId), new Set()).size;
  const [patientsNow, patientsYday] = await Promise.all([patientCounts(today), patientCounts(yesterday, today)]);

  const [bills, samplesToday, samplesYesterday, pendingNow, releasedToday, releasedYesterday, todayBills] = await Promise.all([
    Bill.findAll({
      where: { clientId, ...loc, ...mine, createdAt: { [Op.gte]: weekStart } },
      attributes: ['id', 'patientId', 'paidAmount', 'createdAt'],
      include: [{ model: BillItem, attributes: ['id', 'status'] }, ...(ownOnly ? [DuePayment, Refund, BillDiscount] : [])],
    }),
    Sample.findAll({ where: { clientId, ...loc, createdAt: { [Op.gte]: today } }, attributes: ['status'] }),
    Sample.count({ where: { clientId, ...loc, createdAt: { [Op.gte]: yesterday, [Op.lt]: today }, status: { [Op.ne]: 'CANCELLED' } } }),
    Sample.count({ where: { clientId, ...loc, status: { [Op.in]: PENDING } } }),
    Report.count({ where: { status: 'RELEASED', releasedAt: { [Op.gte]: today } }, include: [{ model: Sample, attributes: [], where: { clientId, ...loc } }] }),
    Report.count({ where: { status: 'RELEASED', releasedAt: { [Op.gte]: yesterday, [Op.lt]: today } }, include: [{ model: Sample, attributes: [], where: { clientId, ...loc } }] }),
    seesMoney
      ? Bill.findAll({ where: { clientId, ...loc, ...mine, createdAt: { [Op.gte]: today } }, include: [Refund, BillDiscount, { model: BillItem, attributes: ['status'] }] })
      : [],
  ]);

  const todayKey = istKey(today);
  const yesterdayKey = istKey(yesterday);
  const days = Array.from({ length: 7 }, (_, i) => istKey(istDayStart(6 - i)));
  const byDay = new Map(days.map((d) => [d, { date: d, collected: 0, patients: new Set(), tests: 0 }]));
  for (const b of bills) {
    const d = byDay.get(istKey(b.createdAt));
    if (!d) continue;
    d.collected += Number(b.paidAmount) || 0;
    if (b.patientId) d.patients.add(b.patientId);
    d.tests += (b.BillItems || []).filter((i) => i.status !== 'CANCELLED').length;
  }
  // Own figures: what this user collected each day - at billing on their bills, plus dues
  // they collected on anyone's bill, less refunds they paid back.
  if (ownOnly) {
    const actor = req.user.actor;
    const sum = (list, fn) => (list || []).reduce((a, x) => a + fn(x), 0);
    for (const d of byDay.values()) d.collected = 0;
    for (const b of bills) {
      const d = byDay.get(istKey(b.createdAt));
      if (!d) continue;
      const paidBack = sum((b.BillDiscounts || []).filter((x) => !x.cancelledAt), (x) => Number(x.amount) - Number(x.fromDueAmount || 0));
      d.collected += Number(b.paidAmount) - sum(b.DuePayments, (x) => Number(x.amount)) + sum(b.Refunds, (x) => Number(x.amount)) + paidBack;
    }
    const inLab = { model: Bill, attributes: [], where: { clientId, ...loc } };
    const [myDues, myRefunds] = await Promise.all([
      DuePayment.findAll({ where: { createdBy: actor, createdAt: { [Op.gte]: weekStart } }, include: [inLab], attributes: ['amount', 'createdAt'] }),
      Refund.findAll({ where: { createdBy: actor, createdAt: { [Op.gte]: weekStart } }, include: [inLab], attributes: ['amount', 'createdAt'] }),
    ]);
    for (const x of myDues) { const d = byDay.get(istKey(x.createdAt)); if (d) d.collected += Number(x.amount); }
    for (const x of myRefunds) { const d = byDay.get(istKey(x.createdAt)); if (d) d.collected -= Number(x.amount); }
  }
  const t = byDay.get(todayKey);
  const y = byDay.get(yesterdayKey);

  const status = { completed: 0, inProcess: 0, pending: 0, cancelled: 0 };
  for (const s of samplesToday) {
    if (s.status === 'RELEASED') status.completed += 1;
    else if (IN_PROCESS.includes(s.status)) status.inProcess += 1;
    else if (PENDING.includes(s.status)) status.pending += 1;
    else if (s.status === 'CANCELLED') status.cancelled += 1;
  }
  const testsToday = samplesToday.filter((s) => s.status !== 'CANCELLED').length;

  const round = (n) => Math.round(n * 100) / 100;
  // Today's money, on the bills made today - the same basis as Reports.
  const sum = (fn) => round(todayBills.reduce((acc, b) => acc + fn(b), 0));
  const revenue = seesMoney ? {
    bills: todayBills.length,
    gross: sum((b) => Number(b.totalAmount)),
    discount: sum((b) => Number(b.discount)),
    postDiscount: sum((b) => (b.BillDiscounts || []).filter((d) => !d.cancelledAt).reduce((a, d) => a + Number(d.amount), 0)),
    tax: sum((b) => Number(b.taxAmount)),
    net: sum((b) => Number(b.totalAmount) - Number(b.discount) + Number(b.taxAmount)),
    collected: ownOnly ? Math.round(t.collected * 100) / 100 : sum((b) => Number(b.paidAmount)), // own: what this user collected today
    refunded: sum((b) => (b.Refunds || []).reduce((a, r) => a + Number(r.amount), 0)),
    cancelledTests: todayBills.reduce((a, b) => a + (b.BillItems || []).filter((i) => i.status === 'CANCELLED').length, 0),
    outstanding: sum((b) => Number(b.dueAmount) || 0),
  } : null;
  return res.json({
    financeScope: ownOnly ? 'own' : 'all', // the money figures are this user's own bills, or everyone's
    revenue,
    patientsToday: { value: patientsNow, change: change(patientsNow, patientsYday) },
    testsToday: seesLab ? { value: testsToday, change: change(testsToday, samplesYesterday) } : null,
    collectionsToday: seesMoney ? { value: round(t.collected), change: change(t.collected, y.collected) } : null,
    pendingResults: seesLab ? { value: pendingNow } : null,
    reportsReleased: seesLab ? { value: releasedToday, change: change(releasedToday, releasedYesterday) } : null,
    testStatus: seesLab ? status : null,
    collectionsTrend: seesMoney ? days.map((d) => ({ date: d, amount: round(byDay.get(d).collected) })) : null,
  });
}

module.exports = { home };
