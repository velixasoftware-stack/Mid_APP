const { Op } = require('sequelize');
const XLSX = require('xlsx');
const {
  Bill, BillItem, TestMaster, Sample, Report, Patient, Refund, BillDiscount, DuePayment, Result, ClientUser, ClientLocation,
  ReferralDoctor, Package,
} = require('../models');
const { locationWhere } = require('../utils/location');
const { ownBillsWhere, ownActor } = require('../utils/financeScope');

/** Sum of everything refunded on a bill - already cancelled & paid back, so it must
 * never be counted as still "outstanding"/due from the patient. */
function refundedTotal(bill) {
  return (bill.Refunds || []).reduce((sum, r) => sum + Number(r.amount), 0);
}

/** Sum of every post-billing discount on a bill - also money already handed
 * back, not still owed, for the same reason as a refund. */
function postDiscountTotal(bill) {
  // A post-billing discount that was later cancelled was reversed - not given.
  return (bill.BillDiscounts || []).filter((d) => !d.cancelledAt).reduce((sum, d) => sum + Number(d.amount), 0);
}

/** What the patient still owes on a bill. Bill.dueAmount is kept current by
 * billing itself - net of the discount given at billing time, GST, partial and
 * due payments, refunds and post-billing discounts - so it's used as-is rather
 * than re-derived from totalAmount (which is before any discount). */
function dueTotal(bill) {
  return Number(bill.dueAmount) || 0;
}

// Every client is in India, but the server runs in UTC - day boundaries and
// day/month grouping are worked out in IST so a bill made at 1 AM lands on
// the right day.
const IST_OFFSET_MS = 330 * 60 * 1000;

function dateKey(date, groupBy) {
  const ist = new Date(new Date(date).getTime() + IST_OFFSET_MS).toISOString();
  return groupBy === 'month' ? ist.slice(0, 7) : ist.slice(0, 10);
}

/** A "YYYY-MM-DD" from the date pickers, as the start of that day in IST. */
function istDayStart(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? new Date(`${value}T00:00:00+05:30`) : new Date(value);
}

/**
 * A `to` date is inclusive of that whole calendar day, not just midnight.
 * Silently ignores an unparseable value (e.g. a stray "undefined" string
 * from a caller) instead of handing Postgres an invalid date and 500ing.
 */
function dateRangeWhere(from, to) {
  const fromDate = from ? istDayStart(from) : null;
  const toDate = to ? istDayStart(to) : null;
  const validFrom = fromDate && !Number.isNaN(fromDate.getTime()) ? fromDate : null;
  const validTo = toDate && !Number.isNaN(toDate.getTime()) ? toDate : null;
  if (!validFrom && !validTo) return {};

  const range = {};
  if (validFrom) range[Op.gte] = validFrom;
  if (validTo) {
    range[Op.lt] = new Date(validTo.getTime() + 24 * 60 * 60 * 1000); // up to the end of that day
  }
  return { createdAt: range };
}

/**
 * Which location's data a report covers. MANAGER and ADMIN (which includes
 * Chief Admin's support login) see every location, or the one picked in the
 * Location filter (?locationId=); anyone else only their own location.
 */
function reportLocationWhere(req) {
  const roles = req.user.roles || [];
  if (roles.includes('MANAGER') || roles.includes('ADMIN')) {
    const picked = Number.parseInt(req.query.locationId, 10);
    return Number.isInteger(picked) && picked > 0 ? { locationId: picked } : {};
  }
  return locationWhere(req);
}

/** The date range plus the location the report covers. */
function rangeFor(req, from, to) {
  return { ...dateRangeWhere(from, to), ...reportLocationWhere(req) };
}

/** For bills (money): rangeFor, limited to the user's own bills unless they may see all (utils/financeScope). */
function billRangeFor(req, from, to) {
  return { ...rangeFor(req, from, to), ...ownBillsWhere(req) };
}

/**
 * Bill totals per location for the period - one row per location (zeros
 * included), in the client's location order (Main first).
 */
async function buildLocationWise(req, range) {
  const { clientId } = req.user;
  const [bills, locations] = await Promise.all([
    Bill.findAll({ where: { clientId, ...range }, include: [Refund, BillDiscount] }),
    ClientLocation.findAll({ where: { clientId }, order: [['isMain', 'DESC'], ['name', 'ASC']] }),
  ]);
  const shown = range.locationId ? locations.filter((l) => l.id === range.locationId) : locations;
  const rows = new Map(shown.map((l) => [l.id, {
    locationId: l.id, location: l.name, isMain: l.isMain, bills: 0, gross: 0, discount: 0, tax: 0, net: 0, collected: 0, refunded: 0, outstanding: 0,
  }]));
  for (const b of bills) {
    if (!rows.has(b.locationId)) {
      rows.set(b.locationId, {
        locationId: b.locationId, location: 'No location', isMain: false, bills: 0, gross: 0, discount: 0, tax: 0, net: 0, collected: 0, refunded: 0, outstanding: 0,
      });
    }
    const r = rows.get(b.locationId);
    r.bills += 1;
    r.gross += Number(b.totalAmount);
    r.discount += Number(b.discount);
    r.tax += Number(b.taxAmount);
    r.net += Number(b.totalAmount) - Number(b.discount) + Number(b.taxAmount);
    r.collected += Number(b.paidAmount);
    r.refunded += refundedTotal(b);
    r.outstanding += dueTotal(b);
  }
  const round = (n) => Math.round(n * 100) / 100;
  return [...rows.values()].map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' && k !== 'locationId' && k !== 'bills' ? round(v) : v])));
}

// GET /api/reports/location-wise?from=&to=&locationId=
async function locationWise(req, res) {
  const { from, to } = req.query;
  return res.json(await buildLocationWise(req, billRangeFor(req, from, to)));
}

// GET /api/reports/transactions?from=&to=&groupBy=day|month
async function transactions(req, res) {
  const { clientId } = req.user;
  const { from, to, groupBy = 'day' } = req.query;

  const bills = await Bill.findAll({ where: { clientId, ...billRangeFor(req, from, to) }, order: [['createdAt', 'ASC']] });
  const grouped = {};
  for (const bill of bills) {
    const key = dateKey(bill.createdAt, groupBy);
    if (!grouped[key]) grouped[key] = { period: key, billCount: 0, totalAmount: 0 };
    grouped[key].billCount += 1;
    grouped[key].totalAmount += Number(bill.totalAmount);
  }

  return res.json(Object.values(grouped));
}

// GET /api/reports/collection-summary?from=&to=
/**
 * GET /api/reports/money-movements?from&to - everything done with money in the
 * period, by the date it was done: due payments collected, post-billing
 * discounts, refunds, cancelled tests and fully cancelled bills. Users limited
 * to their own finance see only what they did themselves.
 */
async function moneyMovements(req, res) {
  const { clientId } = req.user;
  const { from, to } = req.query;
  const when = dateRangeWhere(from, to).createdAt;
  const actor = ownActor(req);
  const by = actor ? { createdBy: actor } : {};
  const billWhere = { clientId, ...reportLocationWhere(req) };
  const billInc = { model: Bill, where: billWhere, attributes: ['id', 'billNo', 'createdAt'], include: [{ model: Patient, attributes: ['name', 'umr'] }] };
  const at = (x) => ({ ...(when ? { createdAt: when } : {}), ...by, ...x });
  const [dues, discounts, refunds, cancelledItems] = await Promise.all([
    DuePayment.findAll({ where: at(), include: [billInc], order: [['createdAt', 'DESC']] }),
    BillDiscount.findAll({ where: at(), include: [billInc], order: [['createdAt', 'DESC']] }),
    Refund.findAll({ where: at(), include: [billInc, { model: BillItem, attributes: ['id'], include: [{ model: TestMaster, attributes: ['testName'] }] }], order: [['createdAt', 'DESC']] }),
    BillItem.findAll({
      where: { status: 'CANCELLED', ...(when ? { updatedAt: when } : {}), ...(actor ? { updatedBy: actor } : {}) },
      include: [{ ...billInc, include: [...billInc.include, { model: BillItem, attributes: ['status'] }] }, { model: TestMaster, attributes: ['testName'] }],
      order: [['updatedAt', 'DESC']],
    }),
  ]);
  const head = (x) => ({ date: x.createdAt, billNo: x.Bill?.billNo, patient: x.Bill?.Patient?.name, umr: x.Bill?.Patient?.umr, by: x.createdBy });
  const billsCancelled = new Map();
  for (const i of cancelledItems) {
    if ((i.Bill?.BillItems || []).every((x) => x.status === 'CANCELLED') && !billsCancelled.has(i.Bill.id)) {
      billsCancelled.set(i.Bill.id, { date: i.updatedAt, billNo: i.Bill.billNo, patient: i.Bill.Patient?.name, umr: i.Bill.Patient?.umr, tests: i.Bill.BillItems.length, by: i.updatedBy });
    }
  }
  return res.json({
    scope: actor ? 'own' : 'all',
    dues: dues.map((d) => ({ ...head(d), amount: Number(d.amount), mode: d.mode, reference: d.reference || null })),
    discounts: discounts.map((d) => ({ ...head(d), amount: Number(d.amount), fromDue: Number(d.fromDueAmount || 0), mode: d.mode, reason: d.reason, cancelled: !!d.cancelledAt })),
    refunds: refunds.map((r) => ({ ...head(r), test: r.BillItem?.TestMaster?.testName || null, amount: Number(r.amount), mode: r.mode, reason: r.reason || null })),
    testCancellations: cancelledItems.map((i) => ({ date: i.updatedAt, billNo: i.Bill?.billNo, patient: i.Bill?.Patient?.name, umr: i.Bill?.Patient?.umr, test: i.TestMaster?.testName, price: Number(i.price), by: i.updatedBy })),
    billCancellations: [...billsCancelled.values()],
  });
}

async function collectionSummary(req, res) {
  const { clientId } = req.user;
  const { from, to } = req.query;
  const bills = await Bill.findAll({ where: { clientId, ...billRangeFor(req, from, to) }, include: [Refund, BillDiscount] });
  const totalBilled = bills.reduce((s, b) => s + Number(b.totalAmount), 0);
  const totalDiscount = bills.reduce((s, b) => s + Number(b.discount), 0);
  const totalTax = bills.reduce((s, b) => s + Number(b.taxAmount), 0);
  const totalCollected = bills.reduce((s, b) => s + Number(b.paidAmount), 0);
  const totalRefunded = bills.reduce((s, b) => s + refundedTotal(b), 0);
  const totalPostDiscount = bills.reduce((s, b) => s + postDiscountTotal(b), 0);
  // Own figures: what this user collected / paid back - on anyone's bill (a due collected on another's bill counts).
  let own = null;
  if (ownActor(req)) {
    const { byUser } = await buildPaymentBreakdown(clientId, rangeFor(req, from, to), ownActor(req));
    own = byUser.reduce((a, u) => ({ collected: a.collected + u.collected, refunded: a.refunded + u.refunded }), { collected: 0, refunded: 0 });
  }

  return res.json({
    billCount: bills.length,
    totalBilled,
    totalCollected: own ? own.collected : totalCollected,
    totalRefunded: own ? own.refunded : totalRefunded,
    totalPostDiscount,
    totalDiscount,
    totalTax,
    // Gross (test prices) less the discount given at billing, plus GST.
    netAmount: totalBilled - totalDiscount + totalTax,
    outstanding: bills.reduce((s, b) => s + dueTotal(b), 0),
  });
}

// GET /api/reports/outstanding?from=&to=
async function outstanding(req, res) {
  const { clientId } = req.user;
  const { from, to } = req.query;
  const bills = await Bill.findAll({
    where: { clientId, ...billRangeFor(req, from, to) },
    include: [Patient, Refund, BillDiscount],
    order: [['createdAt', 'DESC']],
  });
  const unpaid = bills
    .map((b) => ({
      billNo: b.billNo,
      patient: b.Patient?.name,
      totalAmount: b.totalAmount,
      discount: b.discount,
      taxAmount: b.taxAmount,
      paidAmount: b.paidAmount,
      refundedAmount: refundedTotal(b),
      postDiscountAmount: postDiscountTotal(b),
      outstanding: dueTotal(b),
      createdAt: b.createdAt,
    }))
    .filter((b) => b.outstanding > 0);
  return res.json(unpaid);
}

// GET /api/reports/lab-summary?from=&to=  (samples by status)
async function labSummary(req, res) {
  const { clientId } = req.user;
  const { from, to } = req.query;
  const samples = await Sample.findAll({ where: { clientId, ...rangeFor(req, from, to) } });
  const summary = samples.reduce((acc, s) => {
    acc[s.status] = (acc[s.status] || 0) + 1;
    return acc;
  }, {});
  return res.json({ total: samples.length, byStatus: summary });
}

// GET /api/reports/lab-details?from=&to=
async function labDetails(req, res) {
  const { clientId } = req.user;
  const { from, to } = req.query;
  const samples = await Sample.findAll({
    where: { clientId, ...rangeFor(req, from, to) },
    include: [
      { model: BillItem, include: [TestMaster, { model: Bill, include: [Patient] }] },
      { model: Report, include: [{ model: ClientUser, as: 'ReleasedByUser', attributes: ['username'] }] },
      { model: Result, attributes: ['createdAt', 'createdBy'] },
    ],
    order: [['createdAt', 'DESC']],
    limit: 200,
  });

  // Full audit trail per sample - who did each step and when. Samples from
  // before these columns existed fall back to what was recorded at the time
  // (e.g. result entry = when its results were first saved).
  return res.json(samples.map((s) => {
    const firstResult = [...(s.Results || [])].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))[0];
    const r = s.Report;
    const bill = s.BillItem?.Bill;
    return {
      barcode: s.barcode,
      testCode: s.BillItem?.TestMaster?.testCode,
      testName: s.BillItem?.TestMaster?.testName,
      billNo: bill?.billNo,
      patientName: bill?.Patient?.name,
      umr: bill?.Patient?.umr,
      status: s.status,
      itemStatus: s.BillItem?.status,
      reportStatus: r?.status,
      registeredAt: s.createdAt,
      registeredBy: s.createdBy,
      collectedAt: s.collectedAt,
      collectedBy: s.collectedBy,
      resultEnteredAt: s.resultEnteredAt || firstResult?.createdAt || null,
      resultEnteredBy: s.resultEnteredBy || firstResult?.createdBy || null,
      verifiedAt: r?.verifiedAt,
      verifiedBy: r?.verifiedBy,
      releasedAt: r?.releasedAt,
      releasedBy: r?.releasedBy || r?.ReleasedByUser?.username || null,
      revokedAt: r?.revokedAt,
      revokedBy: r?.revokedBy,
      revokedReason: r?.revokedReason,
      lastUpdatedAt: s.updatedAt,
      lastUpdatedBy: s.updatedBy,
    };
  }));
}

// GET /api/reports/test-wise-revenue?from=&to=
async function testWiseRevenue(req, res) {
  const { clientId } = req.user;
  const { from, to } = req.query;
  const items = await BillItem.findAll({
    include: [
      { model: TestMaster },
      { model: Bill, where: { clientId, ...billRangeFor(req, from, to) }, attributes: [] },
    ],
  });

  const grouped = {};
  for (const item of items) {
    const code = item.TestMaster.testCode;
    if (!grouped[code]) {
      grouped[code] = { testCode: code, testName: item.TestMaster.testName, count: 0, revenue: 0 };
    }
    grouped[code].count += 1;
    grouped[code].revenue += Number(item.price);
  }

  return res.json(Object.values(grouped));
}

/** "frontoffice (DEMO001)" -> "frontoffice" - the audit actor without the client code. */
function actorName(actor) {
  return String(actor || 'Unknown').replace(/\s*\([^)]*\)\s*$/, '') || 'Unknown';
}

/**
 * Money on the bills created in the range, split by payment mode and by the
 * user who did it. Each mode's Net equals what's left in hand, so the modes add
 * up to the Total Collected card: the payment taken at billing (under the
 * bill's mode), due payments collected later (under their own mode), minus
 * refunds and post-billing discounts handed back (under the mode they were
 * paid back in).
 */
// onlyActor: count only what that user did (collected at billing, dues collected,
// refunds and discounts paid back) - e.g. a due they collected on someone else's bill.
async function buildPaymentBreakdown(clientId, range, onlyActor = null) {
  // Money taken at billing belongs to the bill's day; a due, refund or paid-back
  // discount belongs to the day it was done - so a due collected today on last
  // week's bill is today's collection, by whoever collected it.
  const span = range.createdAt || null;
  const inSpan = (d) => {
    if (!span) return true;
    const t = new Date(d).getTime();
    return (span[Op.gte] === undefined || t >= span[Op.gte].getTime()) && (span[Op.lt] === undefined || t < span[Op.lt].getTime());
  };
  const { createdAt: _skip, ...placeWhere } = range;
  const bills = await Bill.findAll({ where: { clientId, ...range }, include: [Refund, BillDiscount, DuePayment] });
  if (span) {
    const seen = new Set(bills.map((b) => b.id));
    const moved = new Set();
    for (const M of [DuePayment, Refund, BillDiscount]) {
      const rows = await M.findAll({ attributes: ['billId'], where: { createdAt: span, ...(onlyActor ? { createdBy: onlyActor } : {}) }, raw: true });
      rows.forEach((r) => { if (!seen.has(r.billId)) moved.add(r.billId); });
    }
    if (moved.size) {
      const older = await Bill.findAll({ where: { clientId, ...placeWhere, id: { [Op.in]: [...moved] } }, include: [Refund, BillDiscount, DuePayment] });
      older.forEach((b) => { b.outsideRange = true; bills.push(b); });
    }
  }
  const mine = (actor) => !onlyActor || actor === onlyActor;

  const modes = new Map();
  const mode = (name) => {
    if (!modes.has(name)) modes.set(name, { mode: name, payments: 0, collected: 0, refunded: 0 });
    return modes.get(name);
  };
  const users = new Map();
  const user = (name) => {
    if (!users.has(name)) {
      users.set(name, { user: name, bills: 0, gross: 0, discount: 0, tax: 0, net: 0, collected: 0, refunded: 0, outstanding: 0 });
    }
    return users.get(name);
  };

  for (const b of bills) {
    const dues = b.DuePayments || [];
    const refunds = b.Refunds || [];
    const paidBack = (b.BillDiscounts || []).filter((d) => !d.cancelledAt)
      .map((d) => ({ ...d.get(), back: Number(d.amount) - Number(d.fromDueAmount || 0) }))
      .filter((d) => d.back > 0);
    // paidAmount is the running net; undo the later movements to get what was taken at billing.
    const atBilling = Number(b.paidAmount)
      - dues.reduce((s, d) => s + Number(d.amount), 0)
      + refunds.reduce((s, r) => s + Number(r.amount), 0)
      + paidBack.reduce((s, d) => s + d.back, 0);
    const billMode = b.paymentMode || (b.payorId ? 'Credit (Payor)' : 'Not specified');

    const u = b.outsideRange ? null : user(actorName(b.createdBy));
    if (u) {
    u.bills += 1;
    u.gross += Number(b.totalAmount);
    u.discount += Number(b.discount);
    u.tax += Number(b.taxAmount);
    u.net += Number(b.totalAmount) - Number(b.discount) + Number(b.taxAmount);
    u.outstanding += Number(b.dueAmount) || 0;
    }

    if (u && atBilling > 0.004 && mine(b.createdBy)) {
      const split = Array.isArray(b.payments) && b.payments.length ? b.payments : null;
      if (split) {
        // A split payment (600 UPI + 400 Cash) counts under each of its modes.
        for (const p of split) {
          const m = mode(p.mode || 'Not specified'); m.payments += 1; m.collected += Number(p.amount) || 0;
        }
      } else {
        const m = mode(billMode); m.payments += 1; m.collected += atBilling;
      }
      u.collected += atBilling;
    }
    for (const d of dues) {
      if (!mine(d.createdBy) || !inSpan(d.createdAt)) continue;
      const m = mode(d.mode || 'Not specified'); m.payments += 1; m.collected += Number(d.amount);
      user(actorName(d.createdBy)).collected += Number(d.amount);
    }
    for (const r of refunds) {
      if (!mine(r.createdBy) || !inSpan(r.createdAt)) continue;
      mode(r.mode || 'Not specified').refunded += Number(r.amount);
      user(actorName(r.createdBy)).refunded += Number(r.amount);
    }
    for (const d of paidBack) {
      if (!mine(d.createdBy) || !inSpan(d.createdAt)) continue;
      mode(d.mode || 'Not specified').refunded += d.back;
      user(actorName(d.createdBy)).refunded += d.back;
    }
  }

  const round = (n) => Math.round(n * 100) / 100;
  const byMode = [...modes.values()]
    .map((m) => ({ ...m, collected: round(m.collected), refunded: round(m.refunded), net: round(m.collected - m.refunded) }))
    .sort((a, b) => b.net - a.net);
  // Someone who sees only their own money gets only their own row.
  const byUser = [...users.values()]
    .filter((u) => !onlyActor || u.user === actorName(onlyActor))
    .map((u) => Object.fromEntries(Object.entries(u).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v])))
    .sort((a, b) => b.net - a.net || a.user.localeCompare(b.user));
  return { byMode, byUser };
}

// GET /api/reports/payment-breakdown?from=&to=
async function paymentBreakdown(req, res) {
  const { clientId } = req.user;
  const { from, to } = req.query;
  return res.json(await buildPaymentBreakdown(clientId, rangeFor(req, from, to), ownActor(req)));
}

// GET /api/reports/report-status?from=&to=
async function reportStatusCounts(req, res) {
  const { clientId } = req.user;
  const { from, to } = req.query;
  const samples = await Sample.findAll({ where: { clientId, ...rangeFor(req, from, to) }, include: [Report] });
  const counts = { PENDING: 0, VERIFIED: 0, RELEASED: 0 };
  for (const s of samples) {
    if (s.Report) counts[s.Report.status] = (counts[s.Report.status] || 0) + 1;
  }
  return res.json(counts);
}

// GET /api/reports/export?from=&to=&groupBy=day|month  - everything on the
// Reports screen, as one workbook with a sheet per section.
async function exportReport(req, res) {
  const { clientId } = req.user;
  const { from, to, groupBy = 'day' } = req.query;
  const range = rangeFor(req, from, to);
  const billRange = billRangeFor(req, from, to); // money: own bills unless allowed all

  const [bills, testItems, samplesWithReport] = await Promise.all([
    Bill.findAll({ where: { clientId, ...billRange }, include: [Patient, Refund, BillDiscount], order: [['createdAt', 'ASC']] }),
    BillItem.findAll({ include: [TestMaster, { model: Bill, where: { clientId, ...billRange }, attributes: [] }] }),
    Sample.findAll({ where: { clientId, ...range }, include: [Report] }),
  ]);

  const grouped = {};
  for (const bill of bills) {
    const key = dateKey(bill.createdAt, groupBy);
    if (!grouped[key]) grouped[key] = { period: key, billCount: 0, totalAmount: 0 };
    grouped[key].billCount += 1;
    grouped[key].totalAmount += Number(bill.totalAmount);
  }
  const transactionRows = Object.values(grouped).map((t) => ({ Period: t.period, 'Bill Count': t.billCount, 'Total Amount': t.totalAmount }));

  const totalRefunded = bills.reduce((s, b) => s + refundedTotal(b), 0);
  const totalPostDiscount = bills.reduce((s, b) => s + postDiscountTotal(b), 0);
  const summaryRows = [{
    'From Date': from || 'All time',
    'To Date': to || 'All time',
    Bills: bills.length,
    'Gross Amount': bills.reduce((s, b) => s + Number(b.totalAmount), 0),
    Discount: bills.reduce((s, b) => s + Number(b.discount), 0),
    GST: bills.reduce((s, b) => s + Number(b.taxAmount), 0),
    'Net Amount': bills.reduce((s, b) => s + Number(b.totalAmount) - Number(b.discount) + Number(b.taxAmount), 0),
    'Total Collected': bills.reduce((s, b) => s + Number(b.paidAmount), 0),
    'Total Refunded': totalRefunded,
    'Total Post-Billing Discount': totalPostDiscount,
    Outstanding: bills.reduce((s, b) => s + dueTotal(b), 0),
  }];

  const outstandingRows = bills
    .map((b) => ({
      'Bill No': b.billNo,
      Patient: b.Patient?.name || '',
      'Total Amount': b.totalAmount,
      Discount: b.discount,
      GST: b.taxAmount,
      'Paid Amount': b.paidAmount,
      Refunded: refundedTotal(b),
      'Post-Billing Discount': postDiscountTotal(b),
      Outstanding: dueTotal(b),
    }))
    .filter((r) => r.Outstanding > 0);

  const revenueByTest = {};
  for (const item of testItems) {
    const code = item.TestMaster.testCode;
    if (!revenueByTest[code]) revenueByTest[code] = { testCode: code, testName: item.TestMaster.testName, count: 0, revenue: 0 };
    revenueByTest[code].count += 1;
    revenueByTest[code].revenue += Number(item.price);
  }
  const testRevenueRows = Object.values(revenueByTest).map((t) => ({
    'Test Code': t.testCode, 'Test Name': t.testName, Count: t.count, Revenue: t.revenue,
  }));

  const reportStatusRows = [{ PENDING: 0, VERIFIED: 0, RELEASED: 0 }];
  for (const s of samplesWithReport) {
    if (s.Report) reportStatusRows[0][s.Report.status] = (reportStatusRows[0][s.Report.status] || 0) + 1;
  }

  const labDetailsRows = await Sample.findAll({
    where: { clientId, ...range },
    include: [{ model: BillItem, include: [TestMaster] }, Report],
    order: [['createdAt', 'DESC']],
  }).then((samples) => samples.map((s) => ({
    Barcode: s.barcode,
    'Test Code': s.BillItem?.TestMaster?.testCode,
    'Test Name': s.BillItem?.TestMaster?.testName,
    'Sample Status': s.status,
    'Report Status': s.Report?.status || '',
    'Collected At': s.collectedAt,
  })));

  const { byMode, byUser } = await buildPaymentBreakdown(clientId, range, ownActor(req));
  const locationRows = (await buildLocationWise(req, billRange)).map((r) => ({
    Location: r.location + (r.isMain ? ' (Main)' : ''), Bills: r.bills, Gross: r.gross, Discount: r.discount, GST: r.tax,
    Net: r.net, Collected: r.collected, Refunded: r.refunded, Outstanding: r.outstanding,
  }));
  const modeRows = byMode.map((m) => ({
    'Payment Mode': m.mode, Payments: m.payments, Collected: m.collected, 'Refunded / Paid Back': m.refunded, Net: m.net,
  }));
  const userRows = byUser.map((u) => ({
    User: u.user, Bills: u.bills, Gross: u.gross, Discount: u.discount, GST: u.tax, Net: u.net,
    Collected: u.collected, 'Refunded / Paid Back': u.refunded, Outstanding: u.outstanding,
  }));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summaryRows), 'Summary');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(modeRows.length ? modeRows : [{ 'Payment Mode': 'No payments' }]), 'Payment Mode-wise');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(userRows.length ? userRows : [{ User: 'No bills' }]), 'User-wise');
  if (locationRows.length) XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(locationRows), 'Location-wise');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(transactionRows), 'Transactions');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(testRevenueRows), 'Test-wise Revenue');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(outstandingRows), 'Outstanding');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(reportStatusRows), 'Report Status');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(labDetailsRows), 'Lab Details');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="reports-export.xlsx"');
  return res.send(buffer);
}

/**
 * Revenue by referring doctor for the period. Bills with no doctor are grouped
 * as "Self". Per doctor: each bill (number, date, patient, tests, gross,
 * discount, GST, net, collected, outstanding) and totals; per bill, each test
 * billed (code, name, package, price, status). Money figures follow the
 * Collection Summary: net = gross - discount + GST.
 */
async function buildDoctorWise(req) {
  const { clientId } = req.user;
  const { from, to } = req.query;
  const bills = await Bill.findAll({
    where: { clientId, ...billRangeFor(req, from, to) },
    include: [
      { model: ReferralDoctor, attributes: ['id', 'name'] },
      { model: Patient, attributes: ['id', 'name', 'umr'] },
      {
        model: BillItem,
        attributes: ['id', 'price', 'status'],
        include: [
          { model: TestMaster, attributes: ['testCode', 'testName'] },
          { model: Package, attributes: ['packageCode', 'packageName'] },
        ],
      },
    ],
    order: [['createdAt', 'ASC']],
  });

  const doctors = new Map();
  const totalsOf = () => ({ bills: 0, tests: 0, gross: 0, discount: 0, tax: 0, net: 0, collected: 0, outstanding: 0 });
  for (const b of bills) {
    // A doctor entry literally named "Self" is the same as no doctor - one "Self" row.
    const doctor = b.ReferralDoctor && !/^\s*(dr\.?\s*)?self\s*$/i.test(b.ReferralDoctor.name) ? b.ReferralDoctor : null;
    const key = doctor ? `d${doctor.id}` : 'self';
    if (!doctors.has(key)) {
      doctors.set(key, { doctorId: doctor?.id || null, doctorName: doctor?.name || 'Self', bills: [], totals: totalsOf() });
    }
    const d = doctors.get(key);
    const gross = Number(b.totalAmount);
    const discount = Number(b.discount);
    const tax = Number(b.taxAmount);
    const tests = (b.BillItems || []).map((i) => ({
      testCode: i.TestMaster?.testCode || '',
      testName: i.TestMaster?.testName || '',
      packageName: i.Package ? i.Package.packageName : null,
      price: Number(i.price),
      status: i.status,
    }));
    const row = {
      billNo: b.billNo,
      date: b.createdAt,
      patientName: b.Patient?.name || '',
      umr: b.Patient?.umr || '',
      tests,
      testCount: tests.filter((t) => t.status !== 'CANCELLED').length,
      gross,
      discount,
      tax,
      net: gross - discount + tax,
      collected: Number(b.paidAmount),
      outstanding: dueTotal(b),
    };
    d.bills.push(row);
    d.totals.bills += 1;
    d.totals.tests += row.testCount;
    for (const k of ['gross', 'discount', 'tax', 'net', 'collected', 'outstanding']) d.totals[k] += row[k];
  }
  // Highest net revenue first; "Self" last.
  return [...doctors.values()].sort((a, b) => ((a.doctorId == null) - (b.doctorId == null)) || (b.totals.net - a.totals.net));
}

// GET /api/reports/doctor-wise?from=&to=&locationId=[&format=xlsx]
async function doctorWise(req, res) {
  const doctors = await buildDoctorWise(req);
  if (req.query.format !== 'xlsx') return res.json(doctors);

  const ist = (d) => new Date(new Date(d).getTime() + IST_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');
  const summary = [];
  const detailed = [];
  for (const d of doctors) {
    for (const b of d.bills) {
      summary.push({
        'Doctor Name': d.doctorName, 'Bill No': b.billNo, 'Bill Date': ist(b.date), Patient: b.patientName, UMR: b.umr,
        Tests: b.testCount, Gross: b.gross, Discount: b.discount, GST: b.tax, Net: b.net, Collected: b.collected, Outstanding: b.outstanding,
      });
      for (const t of b.tests) {
        detailed.push({
          'Doctor Name': d.doctorName, 'Bill No': b.billNo, 'Bill Date': ist(b.date), Patient: b.patientName, UMR: b.umr,
          'Test Code': t.testCode, 'Test Name': t.testName, Package: t.packageName || '', Price: t.price,
          Status: t.status === 'CANCELLED' ? 'Cancelled' : 'Active',
        });
      }
    }
    summary.push({
      'Doctor Name': `${d.doctorName} - TOTAL`, 'Bill No': `${d.totals.bills} bill(s)`, Tests: d.totals.tests,
      Gross: d.totals.gross, Discount: d.totals.discount, GST: d.totals.tax, Net: d.totals.net,
      Collected: d.totals.collected, Outstanding: d.totals.outstanding,
    });
  }
  const empty = [{ 'Doctor Name': 'No bills in this period' }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summary.length ? summary : empty), 'Doctor Summary');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(detailed.length ? detailed : empty), 'Doctor Test Details');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="doctor-wise-revenue.xlsx"');
  return res.send(buffer);
}

module.exports = {
  moneyMovements,
  transactions, collectionSummary, outstanding, labSummary, labDetails, testWiseRevenue, reportStatusCounts, exportReport,
  paymentBreakdown, locationWise, doctorWise,
};
