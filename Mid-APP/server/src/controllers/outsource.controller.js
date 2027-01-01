const crypto = require('crypto');
const { Op } = require('sequelize');
const {
  sequelize, Bill, BillItem, Client, OutsourceLab, OutsourceReport, Patient, Sample, Report, TestMaster,
} = require('../models');
const { saveUpload, deleteUpload } = require('../utils/fileStore');
const { getCurrentActor } = require('../utils/auditContext');
const { locationWhere } = require('../utils/location');
const { buildOutsourcePdf, loadStoredFile, fileKind } = require('../utils/outsourcePdf');

// Outsourced reports: tests whose samples go to another lab skip collection
// and result entry here. The front desk ticks the tests and picks the lab,
// uploads the report that lab sends back for the tests it covers, and prints
// it on that lab's letterhead. The order's other tests carry on in-house.
// Chief Admin turns this on per client (Client.allowOutsourceReports).

const MAX_REPORT_BYTES = 10 * 1024 * 1024;

/** An uploaded report: REPORT_UPLOADED -> COMPLETED (printed). A sent test without one is SENT. */
const reportStatus = (row) => (row.printedAt ? 'COMPLETED' : 'REPORT_UPLOADED');

/** The client, or a 403 when Chief Admin hasn't turned this on for it. */
async function enabledClient(req, res) {
  const client = await Client.findByPk(req.user.clientId);
  if (!client?.allowOutsourceReports) {
    res.status(403).json({ message: 'Outsourced reports are not enabled for this lab - contact Velixa support' });
    return null;
  }
  return client;
}

const labJson = (l) => ({
  id: l.id, name: l.name, letterheadUrl: l.letterheadPath || null,
  topMarginMm: l.topMarginMm, bottomMarginMm: l.bottomMarginMm, active: l.active,
});

/** Letterhead top/bottom space in mm: undefined = unchanged, '' = default, else 0-120. */
function parseMargin(raw) {
  if (raw === undefined) return { skip: true };
  if (raw === '' || raw === null) return { value: null };
  const mm = Number(raw);
  if (!Number.isInteger(mm) || mm < 0 || mm > 120) return { error: 'Letterhead top/bottom space must be a whole number of mm between 0 and 120' };
  return { value: mm };
}

function checkLetterheadFile(file) {
  if (!file) return null;
  const kind = fileKind(file.buffer);
  return kind === 'png' || kind === 'jpg' ? null : 'The letterhead must be a PNG or JPG image';
}

// GET /api/branding/outsource-labs (MANAGER) - every lab, inactive too.
async function listLabs(req, res) {
  if (!(await enabledClient(req, res))) return;
  const labs = await OutsourceLab.findAll({ where: { clientId: req.user.clientId }, order: [['name', 'ASC']] });
  return res.json(labs.map(labJson));
}

// GET /api/billing/outsource-labs - the active ones, for the Orders picker.
async function listActiveLabs(req, res) {
  if (!(await enabledClient(req, res))) return;
  const labs = await OutsourceLab.findAll({ where: { clientId: req.user.clientId, active: true }, order: [['name', 'ASC']] });
  return res.json(labs.map(labJson));
}

// POST /api/branding/outsource-labs  multipart: name, letterhead?, topMarginMm?, bottomMarginMm?
async function createLab(req, res) {
  const client = await enabledClient(req, res);
  if (!client) return;
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ message: 'Lab name is required' });
  const exists = await OutsourceLab.findOne({ where: { clientId: client.id, name: { [Op.iLike]: name } } });
  if (exists) return res.status(400).json({ message: `A lab named "${name}" already exists` });
  const fileError = checkLetterheadFile(req.file);
  if (fileError) return res.status(400).json({ message: fileError });
  const top = parseMargin(req.body.topMarginMm);
  const bottom = parseMargin(req.body.bottomMarginMm);
  if (top.error || bottom.error) return res.status(400).json({ message: top.error || bottom.error });

  const lab = await OutsourceLab.create({
    clientId: client.id, name, topMarginMm: top.value ?? null, bottomMarginMm: bottom.value ?? null,
  });
  if (req.file) await lab.update({ letterheadPath: await saveUpload(client.id, `outsource-lab-${lab.id}-letterhead`, req.file) });
  return res.status(201).json(labJson(lab));
}

// PUT /api/branding/outsource-labs/:id  multipart: name?, letterhead?, topMarginMm?, bottomMarginMm?, active?
async function updateLab(req, res) {
  const client = await enabledClient(req, res);
  if (!client) return;
  const lab = await OutsourceLab.findOne({ where: { id: req.params.id, clientId: client.id } });
  if (!lab) return res.status(404).json({ message: 'Lab not found' });

  const updates = {};
  if (req.body.name !== undefined) {
    const name = String(req.body.name).trim();
    if (!name) return res.status(400).json({ message: 'Lab name is required' });
    const exists = await OutsourceLab.findOne({ where: { clientId: client.id, name: { [Op.iLike]: name }, id: { [Op.ne]: lab.id } } });
    if (exists) return res.status(400).json({ message: `A lab named "${name}" already exists` });
    updates.name = name;
  }
  if (req.body.active !== undefined) updates.active = req.body.active === true || req.body.active === 'true';
  for (const field of ['topMarginMm', 'bottomMarginMm']) {
    const m = parseMargin(req.body[field]);
    if (m.error) return res.status(400).json({ message: m.error });
    if (!m.skip) updates[field] = m.value;
  }
  const fileError = checkLetterheadFile(req.file);
  if (fileError) return res.status(400).json({ message: fileError });
  if (req.file) updates.letterheadPath = await saveUpload(client.id, `outsource-lab-${lab.id}-letterhead`, req.file);

  await lab.update(updates);
  return res.json(labJson(lab));
}

/** This client's bill, within the user's location. */
function findBill(req) {
  return Bill.findOne({ where: { id: req.params.billId, clientId: req.user.clientId, ...locationWhere(req) } });
}

/** The order's tests that are not cancelled, with their sample and test name. */
function activeItems(billId, transaction) {
  return BillItem.findAll({
    where: { billId, status: 'ACTIVE' },
    include: [{ model: TestMaster, attributes: ['testName'] }, { model: Sample, include: [Report] }],
    order: [['id', 'ASC']],
    transaction,
  });
}

/** itemIds from JSON, or from a form field ("[1,2]" or "1,2"). undefined when not sent at all. */
function parseItemIds(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  let list = raw;
  if (!Array.isArray(list)) {
    try { list = JSON.parse(raw); } catch { list = String(raw).split(','); }
  }
  return [...new Set((Array.isArray(list) ? list : [list]).map(Number).filter(Boolean))];
}

const nameOf = (item) => item.TestMaster?.testName || 'Test';

// PUT /api/billing/bills/:billId/outsource  { itemIds: [], outsourceLabId }
// Sends the chosen tests to an outside lab (different tests may go to
// different labs) - null/'' takes them back in-house. Without itemIds it
// applies to every test that can still be moved.
async function setBillLab(req, res) {
  if (!(await enabledClient(req, res))) return;
  const bill = await findBill(req);
  if (!bill) return res.status(404).json({ message: 'Order not found' });

  const raw = req.body.outsourceLabId;
  let lab = null;
  if (raw !== null && raw !== '' && raw !== undefined) {
    lab = await OutsourceLab.findOne({ where: { id: Number(raw), clientId: req.user.clientId, active: true } });
    if (!lab) return res.status(400).json({ message: 'Choose one of your active outside labs' });
  }

  const all = await activeItems(bill.id);
  const ids = parseItemIds(req.body.itemIds);
  // Radiology exams are done in the Radiology module (token, slot) - never sent out.
  const movable = (i) => !i.outsourceReportId && i.Sample?.status !== 'RELEASED' && !i.Sample?.isRadiology;
  const items = ids ? all.filter((i) => ids.includes(i.id)) : all.filter(movable);
  if (ids && items.length !== ids.length) return res.status(400).json({ message: 'Some selected tests are not on this order any more - reopen it and try again' });
  if (items.length === 0) return res.status(400).json({ message: 'Select at least one test' });
  const uploaded = items.filter((i) => i.outsourceReportId);
  if (uploaded.length) return res.status(400).json({ message: `Report already uploaded - stays with its lab: ${uploaded.map(nameOf).join(', ')}` });
  const radiology = items.filter((i) => i.Sample?.isRadiology);
  if (radiology.length) return res.status(400).json({ message: `Radiology exams can't be sent out: ${radiology.map(nameOf).join(', ')}` });
  const released = items.filter((i) => !movable(i));
  if (released.length) return res.status(400).json({ message: `Already released here: ${released.map(nameOf).join(', ')}` });

  await BillItem.update(
    { outsourceLabId: lab?.id || null, outsourceSentAt: lab ? new Date() : null, outsourceSentBy: lab ? getCurrentActor() : null },
    { where: { id: items.map((i) => i.id), billId: bill.id, outsourceReportId: null } },
  );
  return res.json({ status: lab ? 'SENT' : null, labName: lab?.name || null, count: items.length });
}

// POST /api/billing/bills/:billId/outsource/report  multipart: report (PDF/PNG/JPG, up to 10 MB), itemIds
// Saves the outside lab's report for the chosen tests and releases just those
// tests. A test that already had a report moves to the new one; a report left
// with no tests is removed. Without itemIds it covers every sent-out test.
async function uploadReport(req, res) {
  if (!(await enabledClient(req, res))) return;
  const { clientId } = req.user;
  const bill = await findBill(req);
  if (!bill) return res.status(404).json({ message: 'Order not found' });

  const all = await activeItems(bill.id);
  const ids = parseItemIds(req.body.itemIds);
  const items = ids ? all.filter((i) => ids.includes(i.id)) : all.filter((i) => i.outsourceLabId);
  if (ids && items.length !== ids.length) return res.status(400).json({ message: 'Some selected tests are not on this order any more - reopen it and try again' });
  if (items.length === 0) return res.status(400).json({ message: 'Select the tests this report covers' });
  const notSent = items.filter((i) => !i.outsourceLabId);
  if (notSent.length) return res.status(400).json({ message: `Send to a lab first: ${notSent.map(nameOf).join(', ')}` });
  if (new Set(items.map((i) => i.outsourceLabId)).size > 1) {
    return res.status(400).json({ message: 'The selected tests went to different labs - upload one report per lab' });
  }

  if (!req.file) return res.status(400).json({ message: 'Choose the report file to upload' });
  if (!fileKind(req.file.buffer)) return res.status(400).json({ message: 'The report must be a PDF, PNG or JPG file' });
  if (req.file.size > MAX_REPORT_BYTES) return res.status(400).json({ message: 'The report file must be 10 MB or smaller' });

  const actor = getCurrentActor();
  // Each upload keeps its own file, so reports of other tests are never overwritten.
  const path = await saveUpload(clientId, `outsource-report-${bill.id}-${crypto.randomBytes(6).toString('hex')}`, req.file);
  const now = new Date();
  const saved = await sequelize.transaction(async (t) => {
    const row = await OutsourceReport.create({
      clientId, billId: bill.id, outsourceLabId: items[0].outsourceLabId, path, uploadedAt: now, uploadedBy: actor,
    }, { transaction: t });
    await BillItem.update({ outsourceReportId: row.id }, { where: { id: items.map((i) => i.id), billId: bill.id }, transaction: t });
    for (const { Sample: s } of items) {
      if (!s || ['RELEASED', 'CANCELLED'].includes(s.status)) continue;
      await s.update({ status: 'RELEASED' }, { transaction: t }); // eslint-disable-line no-await-in-loop
      if (s.Report) {
        await s.Report.update({ // eslint-disable-line no-await-in-loop
          status: 'RELEASED', releasedAt: now, releasedByUserId: req.user.id, releasedBy: actor,
        }, { transaction: t });
      }
    }
    const replaced = [...new Set(items.map((i) => i.outsourceReportId).filter(Boolean))];
    for (const id of replaced) {
      const left = await BillItem.count({ where: { outsourceReportId: id }, transaction: t }); // eslint-disable-line no-await-in-loop
      if (left === 0) await OutsourceReport.destroy({ where: { id, billId: bill.id }, transaction: t }); // eslint-disable-line no-await-in-loop
    }
    return row;
  });
  return res.json({ reportId: saved.id, status: reportStatus(saved), uploadedAt: saved.uploadedAt, count: items.length });
}

/** Where a sample stood before its outside lab report released it. */
function statusBeforeReport(s) {
  if (s.Report?.verifiedAt) return 'VERIFIED';
  if (s.resultEnteredAt) return 'RESULT_ENTERED';
  if (s.receivedAt) return 'RECEIVED';
  return s.collectedAt ? 'COLLECTED' : 'PENDING_COLLECTION';
}

// DELETE /api/billing/bills/:billId/outsource/reports/:reportId
// Deletes an uploaded report (e.g. a wrong file). Its tests stay with their
// lab, awaiting a report, so the right one can be uploaded.
async function deleteReport(req, res) {
  if (!(await enabledClient(req, res))) return;
  const bill = await findBill(req);
  if (!bill) return res.status(404).json({ message: 'Order not found' });

  const count = await sequelize.transaction(async (t) => {
    const row = await OutsourceReport.findOne({
      where: { id: Number(req.params.reportId) || 0, billId: bill.id, clientId: req.user.clientId, deletedAt: null },
      transaction: t, lock: t.LOCK.UPDATE,
    });
    if (!row) return null;
    const items = (await activeItems(bill.id, t)).filter((i) => i.outsourceReportId === row.id);
    await BillItem.update({ outsourceReportId: null }, { where: { outsourceReportId: row.id, billId: bill.id }, transaction: t });
    for (const { Sample: s } of items) {
      if (s?.status !== 'RELEASED') continue;
      await s.update({ status: statusBeforeReport(s) }, { transaction: t }); // eslint-disable-line no-await-in-loop
      if (s.Report) {
        await s.Report.update({ // eslint-disable-line no-await-in-loop
          status: s.Report.verifiedAt ? 'VERIFIED' : 'PENDING', releasedAt: null, releasedByUserId: null, releasedBy: null,
        }, { transaction: t });
      }
    }
    await row.update({ deletedAt: new Date(), deletedBy: getCurrentActor(), deletedTests: items.map(nameOf).join(', ') }, { transaction: t });
    await deleteUpload(row.path, t);
    return items.length;
  });
  if (count === null) return res.status(404).json({ message: 'This report was already deleted or replaced - reopen the order' });
  return res.json({ deleted: true, count });
}

/**
 * Sent-out details of some bills (each with BillItems > TestMaster loaded):
 * Map billId -> { status, labName, reports, awaiting, byItem } - no entry for
 * an order tested fully in-house. status is the least finished of its
 * sent-out tests: SENT, REPORT_UPLOADED, then COMPLETED (all printed).
 */
async function outsourceByBill(clientId, bills) {
  const out = new Map();
  const isOut = (i) => i.status !== 'CANCELLED' && (i.outsourceLabId || i.outsourceReportId);
  const sentBills = bills.filter((b) => b.BillItems.some(isOut));
  if (!sentBills.length) return out;
  const [labs, rows] = await Promise.all([
    OutsourceLab.findAll({ where: { clientId }, attributes: ['id', 'name'] }),
    OutsourceReport.findAll({ where: { clientId, billId: sentBills.map((b) => b.id), deletedAt: null }, order: [['id', 'ASC']] }),
  ]);
  const labName = new Map(labs.map((l) => [l.id, l.name]));
  const rowById = new Map(rows.map((r) => [r.id, r]));
  for (const bill of sentBills) {
    const items = bill.BillItems.filter(isOut);
    const byItem = new Map(items.map((i) => {
      const row = rowById.get(i.outsourceReportId);
      return [i.id, {
        labId: i.outsourceLabId, labName: labName.get(i.outsourceLabId) || null,
        reportId: row?.id || null, status: row ? reportStatus(row) : 'SENT', uploadedAt: row?.uploadedAt || null,
      }];
    }));
    const details = [...byItem.values()];
    const reports = rows.filter((r) => r.billId === bill.id && details.some((d) => d.reportId === r.id)).map((r) => ({
      id: r.id, labId: r.outsourceLabId, labName: labName.get(r.outsourceLabId) || null, status: reportStatus(r),
      uploadedAt: r.uploadedAt, uploadedBy: r.uploadedBy, printedAt: r.printedAt, printedBy: r.printedBy,
      tests: items.filter((i) => i.outsourceReportId === r.id).map(nameOf),
    }));
    out.set(bill.id, {
      status: ['SENT', 'REPORT_UPLOADED', 'COMPLETED'].find((s) => details.some((d) => d.status === s)),
      labName: [...new Set(details.map((d) => d.labName).filter(Boolean))].join(', ') || null,
      count: items.length,
      reports,
      awaiting: items.filter((i) => !byItem.get(i.id).reportId).map((i) => ({ testName: nameOf(i), labName: byItem.get(i.id).labName })),
      byItem,
    });
  }
  return out;
}

/** What the report screen shows for an order's sent-out tests (null when none were sent). */
async function outsourceInfo(bill) {
  const [items, patient] = await Promise.all([
    activeItems(bill.id),
    Patient.findByPk(bill.patientId, { attributes: ['title', 'name', 'umr', 'age', 'ageUnit', 'gender'] }),
  ]);
  const info = (await outsourceByBill(bill.clientId, [{ id: bill.id, BillItems: items }])).get(bill.id);
  if (!info) return null;
  return {
    billId: bill.id, billNo: bill.billNo, status: info.status, reports: info.reports, awaiting: info.awaiting,
    patient: patient ? patient.toJSON() : null,
  };
}

// POST /api/report-view/bills/:billId/outsource/print  { reportId, view? } - one
// uploaded report on its lab's letterhead as a PDF; the first print marks its
// tests COMPLETED (view: true only shows it). reportId may be left out when the order has just one.
async function printReport(req, res) {
  const client = await enabledClient(req, res);
  if (!client) return;
  const bill = await findBill(req);
  if (!bill) return res.status(404).json({ message: 'Order not found' });
  const rows = await OutsourceReport.findAll({ where: { billId: bill.id, clientId: client.id, deletedAt: null }, order: [['id', 'ASC']] });
  if (rows.length === 0) return res.status(400).json({ message: 'No report has been uploaded for this order yet' });
  const reportId = Number(req.body?.reportId) || null;
  if (!reportId && rows.length > 1) return res.status(400).json({ message: 'This order has more than one outside lab report - refresh the page and choose which to print' });
  const row = reportId ? rows.find((r) => r.id === reportId) : rows[0];
  if (!row) return res.status(404).json({ message: 'This report was deleted or replaced - reopen the order' });

  const lab = row.outsourceLabId ? await OutsourceLab.findByPk(row.outsourceLabId) : null;
  // The lab's own letterhead and space; without one, the client's own letterhead
  // at full page (the client's margins are for its in-house reports).
  const useLab = !!lab?.letterheadPath;
  const [report, letterhead] = await Promise.all([
    loadStoredFile(row.path),
    loadStoredFile(useLab ? lab.letterheadPath : client.reportLetterheadPath),
  ]);
  if (!report) return res.status(404).json({ message: 'The uploaded report file could not be found - upload it again' });

  let pdf;
  try {
    pdf = await buildOutsourcePdf({
      report,
      letterhead,
      topMm: useLab ? lab.topMarginMm : null,
      bottomMm: useLab ? lab.bottomMarginMm : null,
      title: `Lab Report ${bill.billNo}`,
    });
  } catch (err) {
    return res.status(400).json({ message: `The uploaded report could not be read (${err.message}) - upload it again as a PDF or image` });
  }
  if (!row.printedAt && req.body?.view !== true) await row.update({ printedAt: new Date(), printedBy: getCurrentActor() });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="report-${bill.billNo}.pdf"`);
  return res.send(pdf);
}

module.exports = {
  outsourceByBill, outsourceInfo, listLabs, listActiveLabs, createLab, updateLab, setBillLab, uploadReport, deleteReport, printReport,
};
