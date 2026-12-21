const { Op } = require('sequelize');
const {
  RadiologyModality, RadiologyOrder, RadiologyTemplate, Bill, BillItem, Sample, Report, Patient, TestMaster, Client, ClientLocation, ReferralDoctor,
} = require('../models');
const {
  DEFAULTS, istToday, modalityOf, modalitySetup, slotsFor, toMin, cleanHtml, htmlToText, htmlHasContent,
} = require('../utils/radiology');
const { saveUpload } = require('../utils/fileStore');
const { queueReportReadyIfComplete } = require('../utils/clientNotify');
const { workLocationId } = require('../utils/location');
const { getCurrentActor } = require('../utils/auditContext');
const { sendEmail, sendWhatsApp } = require('../utils/notify');

/**
 * Radiology module. A radiology test (Test Master "Is Radiology") is booked
 * into a slot at billing and gets the day's token; it then goes through:
 *   Patient Preparation -> Image Acquisition -> Reporting & Verification
 *   -> Authentication & Delivery,
 * with a Token Queue (call next / skip / recall) and a TV Display.
 */

const STAGES = {
  PREP: ['SCHEDULED'],
  ACQUISITION: ['SCHEDULED', 'PREPARED'],
  REPORTING: ['ACQUIRED'],
  APPROVAL: ['VERIFIED'],
  DONE: ['APPROVED'],
};

function screenAccess(req) {
  const a = req.user.screenAccess || { isAdmin: false, screens: [] };
  return (key) => a.isAdmin || a.screens.includes(key);
}

// ---------------- Setup (modalities: slots, room, preparation checklist) ----------------

// GET /api/radiology/modalities - every modality in use (radiology tests' groups) with its setup.
async function listModalities(req, res) {
  const { clientId } = req.user;
  const tests = await TestMaster.findAll({ where: { clientId, isRadiology: true }, attributes: ['id', 'testName', 'category', 'active'] });
  const saved = await RadiologyModality.findAll({ where: { clientId }, order: [['name', 'ASC']] });
  const byName = new Map(saved.map((m) => [m.name.toLowerCase(), m.toJSON()]));
  const names = new Map();
  tests.forEach((t) => { const n = modalityOf(t); if (!names.has(n.toLowerCase())) names.set(n.toLowerCase(), n); });
  saved.forEach((m) => { if (!names.has(m.name.toLowerCase())) names.set(m.name.toLowerCase(), m.name); });
  const out = [...names.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, name]) => {
    const row = byName.get(key);
    return {
      ...(row || { ...DEFAULTS, name, active: true }),
      saved: !!row,
      tests: tests.filter((t) => modalityOf(t).toLowerCase() === key).map((t) => t.testName),
      testItems: tests.filter((t) => modalityOf(t).toLowerCase() === key).map((t) => ({ id: t.id, testName: t.testName })),
    };
  });
  return res.json(out);
}

function setupFields(body) {
  const hhmm = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
  if (!hhmm(body.startTime) || !hhmm(body.endTime)) return { error: 'Enter the start and end time as HH:MM' };
  if (toMin(body.endTime) <= toMin(body.startTime)) return { error: 'End time must be after the start time' };
  const slotMinutes = Number(body.slotMinutes);
  const perSlot = Number(body.perSlot);
  if (!Number.isInteger(slotMinutes) || slotMinutes < 5 || slotMinutes > 240) return { error: 'Slot length must be 5 to 240 minutes' };
  if (!Number.isInteger(perSlot) || perSlot < 1 || perSlot > 50) return { error: 'Patients per slot must be 1 to 50' };
  const prepItems = (Array.isArray(body.prepItems) ? body.prepItems : String(body.prepItems || '').split('\n'))
    .map((x) => String(x || '').trim()).filter(Boolean).slice(0, 30).map((x) => x.slice(0, 120));
  return {
    fields: {
      room: String(body.room || '').trim().slice(0, 60) || null,
      startTime: body.startTime,
      endTime: body.endTime,
      slotMinutes,
      perSlot,
      prepItems,
      active: body.active !== false,
    },
  };
}

// PUT /api/radiology/modalities  { name, room, startTime, endTime, slotMinutes, perSlot, prepItems, active }
async function saveModality(req, res) {
  const { clientId } = req.user;
  const name = String(req.body.name || '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ message: 'Modality name is required' });
  const { error, fields } = setupFields(req.body);
  if (error) return res.status(400).json({ message: error });
  const row = await RadiologyModality.findOne({ where: { clientId, name: { [Op.iLike]: name } } });
  if (row) await row.update(fields);
  else await RadiologyModality.create({ clientId, name, ...fields });
  return res.json({ message: `${name} saved` });
}

// GET /api/radiology/slots?modality=CT&date=YYYY-MM-DD  (also ?testId= to take the modality from the test)
async function getSlots(req, res) {
  const { clientId } = req.user;
  let modality = String(req.query.modality || '').trim();
  if (!modality && req.query.testId) {
    const t = await TestMaster.findByPk(Number(req.query.testId), { attributes: ['category'] });
    modality = modalityOf(t);
  }
  if (!modality) return res.status(400).json({ message: 'modality is required' });
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? req.query.date : istToday();
  const locationId = workLocationId(req);
  const setup = await modalitySetup(clientId, modality);
  return res.json({ modality, date, setup: { startTime: setup.startTime, endTime: setup.endTime, slotMinutes: setup.slotMinutes, perSlot: setup.perSlot }, slots: await slotsFor(clientId, locationId, modality, date) });
}

// ---------------- Worklists ----------------

const orderInclude = [
  { model: Bill, attributes: ['id', 'billNo', 'createdAt', 'remarks'], include: [{ model: ReferralDoctor, attributes: ['name'] }] },
  { model: BillItem, attributes: ['id', 'status'] },
  { model: Sample, attributes: ['id', 'status'] },
  { model: Patient, attributes: ['id', 'umr', 'name', 'age', 'ageUnit', 'gender', 'mobile', 'email'] },
  { model: TestMaster, attributes: ['id', 'testCode', 'testName', 'category'] },
];

function row(o, names) {
  const p = o.Patient;
  return {
    id: o.id,
    tokenNo: o.tokenNo,
    slotDate: o.slotDate,
    slotTime: o.slotTime,
    modality: o.modality,
    status: o.status,
    queueStatus: o.queueStatus,
    calledAt: o.calledAt,
    billId: o.billId,
    sampleId: o.sampleId,
    billNo: o.Bill?.billNo,
    billDate: o.Bill?.createdAt,
    refDoctor: o.Bill?.ReferralDoctor?.name || null,
    clinicalNotes: o.Bill?.remarks || null,
    patientId: p?.id,
    patient: p?.name,
    umr: p?.umr,
    mobile: p?.mobile,
    email: p?.email,
    age: p?.age,
    ageUnit: p?.ageUnit,
    gender: p?.gender,
    testId: o.testId,
    testName: o.TestMaster?.testName,
    testCode: o.TestMaster?.testCode,
    location: names?.get(o.locationId) || null,
    prep: o.prep,
    acquisition: o.acquisition,
    report: o.report,
    verifiedAt: o.verifiedAt,
    verifiedBy: o.verifiedBy,
    approvedAt: o.approvedAt,
    approvedBy: o.approvedBy,
    delivery: o.delivery,
  };
}

async function locationNames(clientId) {
  const rows = await ClientLocation.findAll({ where: { clientId }, attributes: ['id', 'name'] });
  return new Map(rows.map((l) => [l.id, l.name]));
}

const live = (o) => o.BillItem?.status !== 'CANCELLED' && o.Sample?.status !== 'CANCELLED' && o.status !== 'CANCELLED';

// GET /api/radiology/orders?stage=PREP|ACQUISITION|REPORTING|APPROVAL|DONE|ALL&date=&modality=&q=
// Dated by slot day; REPORTING and APPROVAL list every pending one (any day) unless a date is given.
async function listOrders(req, res) {
  const { clientId } = req.user;
  const stage = String(req.query.stage || 'ALL').toUpperCase();
  const where = { clientId };
  const L = workLocationId(req);
  if (L) where.locationId = L;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? req.query.date : null;
  if (date) where.slotDate = date;
  else if (['PREP', 'ACQUISITION', 'ALL', 'DONE'].includes(stage)) where.slotDate = istToday();
  if (STAGES[stage]) where.status = STAGES[stage];
  if (req.query.modality) where.modality = String(req.query.modality);
  const orders = await RadiologyOrder.findAll({ where, include: orderInclude, order: [['slotDate', 'ASC'], ['slotTime', 'ASC'], ['tokenNo', 'ASC']] });
  const names = await locationNames(clientId);
  let rows = orders.filter(live).map((o) => row(o, names));
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) rows = rows.filter((r) => `${r.patient} ${r.umr} ${r.billNo} ${r.testName} ${r.tokenNo}`.toLowerCase().includes(q));
  return res.json(rows);
}

async function findOrder(req, id) {
  const where = { id: Number(id) || 0, clientId: req.user.clientId };
  const L = workLocationId(req);
  if (L) where.locationId = L;
  const o = await RadiologyOrder.findOne({ where, include: orderInclude });
  return o && live(o) ? o : null;
}

// GET /api/radiology/orders/:id - one exam with the patient's previous radiology reports.
async function getOrder(req, res) {
  const o = await findOrder(req, req.params.id);
  if (!o) return res.status(404).json({ message: 'Exam not found' });
  const setup = await modalitySetup(req.user.clientId, o.modality);
  const previous = await RadiologyOrder.findAll({
    where: { clientId: req.user.clientId, patientId: o.patientId, status: 'APPROVED', id: { [Op.ne]: o.id } },
    include: [{ model: TestMaster, attributes: ['testName'] }],
    order: [['approvedAt', 'DESC']],
    limit: 10,
  });
  return res.json({
    ...row(o, await locationNames(req.user.clientId)),
    prepItems: setup.prepItems || [],
    previous: previous.map((p) => ({ id: p.id, billId: p.billId, sampleId: p.sampleId, date: p.approvedAt, testName: p.TestMaster?.testName, findings: p.report?.findings, impression: htmlToText(p.report?.impression) })),
  });
}

// ---------------- Steps ----------------

const clip = (v, n) => String(v || '').trim().slice(0, n);
const checksOf = (v) => (v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).slice(0, 40).map(([k, x]) => [clip(k, 120), !!x])) : {});

// POST /api/radiology/orders/:id/prepare  { checks: { item: bool }, notes }
async function prepare(req, res) {
  const o = await findOrder(req, req.params.id);
  if (!o) return res.status(404).json({ message: 'Exam not found' });
  if (!['SCHEDULED', 'PREPARED'].includes(o.status)) return res.status(400).json({ message: 'This exam is past preparation' });
  await o.update({ status: 'PREPARED', prep: { checks: checksOf(req.body.checks), notes: clip(req.body.notes, 1000), at: new Date(), by: getCurrentActor() } });
  return res.json({ message: 'Preparation completed' });
}

// POST /api/radiology/orders/:id/acquire  { checks, notes }
async function acquire(req, res) {
  const o = await findOrder(req, req.params.id);
  if (!o) return res.status(404).json({ message: 'Exam not found' });
  if (!['SCHEDULED', 'PREPARED', 'ACQUIRED'].includes(o.status)) return res.status(400).json({ message: 'This exam is already reported' });
  const checks = checksOf(req.body.checks);
  if (!checks['Patient verified'] || !checks['Scan completed']) return res.status(400).json({ message: 'Tick Patient verified and Scan completed first' });
  const now = new Date();
  const actor = getCurrentActor();
  await o.update({ status: 'ACQUIRED', queueStatus: 'DONE', acquisition: { checks, notes: clip(req.body.notes, 1000), at: now, by: actor } });
  // The test's progress on Orders: "collected" once the scan is done.
  await Sample.update({ status: 'COLLECTED', collectedAt: now, collectedBy: actor }, { where: { id: o.sampleId, status: 'PENDING_COLLECTION' } });
  return res.json({ message: 'Acquisition completed - sent to Reporting' });
}

// POST /api/radiology/orders/:id/report  { findings, impression, action: draft | verify | approve }
// approve = Verify + Approve in one go, for a doctor who also has the Authentication screen.
async function saveReport(req, res) {
  const o = await findOrder(req, req.params.id);
  if (!o) return res.status(404).json({ message: 'Exam not found' });
  const can = screenAccess(req);
  const action = String(req.body.action || 'draft');
  if (!['ACQUIRED', 'VERIFIED'].includes(o.status)) return res.status(400).json({ message: o.status === 'APPROVED' ? 'This report is already published' : 'Complete Image Acquisition first' });
  if (o.status === 'VERIFIED' && !can('rad-approval')) return res.status(400).json({ message: 'This report is already verified' });
  const findings = cleanHtml(clip(req.body.findings, 200000));
  const impression = cleanHtml(clip(req.body.impression, 50000));
  const now = new Date();
  const actor = getCurrentActor();
  const report = { findings, impression, savedAt: now, savedBy: actor };
  if (action === 'draft') {
    await o.update({ report });
    return res.json({ message: 'Draft saved' });
  }
  if (!htmlHasContent(findings) && !htmlHasContent(impression)) return res.status(400).json({ message: 'Enter the findings or impression first' });
  if (action === 'approve' && !can('rad-approval')) return res.status(403).json({ message: 'You do not have the Report Authentication screen' });
  await o.update({ report, status: 'VERIFIED', verifiedAt: now, verifiedBy: actor });
  await Sample.update({ status: 'VERIFIED', resultEnteredAt: now, resultEnteredBy: actor }, { where: { id: o.sampleId } });
  if (action === 'approve') {
    const result = await publish(req, o, req.body.delivery || {});
    return res.json({ message: `Verified and approved${result.text ? ` - ${result.text}` : ''}`, delivery: result });
  }
  return res.json({ message: 'Verified - sent to Report Authentication' });
}

/** What a WhatsApp/email send came back with, in words. */
function sentText(r) {
  if (r?.sent) return 'Sent';
  if (r?.mock) return 'Not set up for this lab (not sent)';
  return r?.error || r?.reason || 'Not sent';
}

/** Approves (publishes) a verified exam and sends it the chosen ways. */
async function publish(req, o, deliveryIn) {
  const now = new Date();
  const actor = getCurrentActor();
  const want = { whatsapp: !!deliveryIn.whatsapp, email: !!deliveryIn.email, print: !!deliveryIn.print };
  await o.update({ status: 'APPROVED', approvedAt: now, approvedBy: actor });
  await Sample.update({ status: 'RELEASED' }, { where: { id: o.sampleId } });
  // The approving doctor's signature (Report Branding) prints on the report, as for lab tests.
  await Report.update({
    status: 'RELEASED', releasedAt: now, verifiedAt: o.verifiedAt || now, releasedByUserId: req.user.type === 'CLIENT_USER' ? req.user.id : null, releasedBy: actor,
  }, { where: { sampleId: o.sampleId } });
  if (o.billId) queueReportReadyIfComplete(o.billId).catch(() => {}); // the whole order done: same notice as lab reports

  const client = await Client.findByPk(req.user.clientId, { attributes: ['clientName', 'brandingName'] });
  const lab = client?.brandingName || client?.clientName || 'the lab';
  const p = o.Patient;
  const test = o.TestMaster?.testName || 'Radiology';
  const text = `${test}\n\nFINDINGS:\n${htmlToText(o.report?.findings) || '-'}\n\nIMPRESSION:\n${htmlToText(o.report?.impression) || '-'}`;
  const results = {};
  if (want.whatsapp) {
    if (!p?.mobile) results.whatsapp = 'No mobile number on file';
    else {
      try {
        const r = await sendWhatsApp({ to: p.mobile, message: `Hi ${p.name || ''}, your ${test} report from ${lab} is ready.\n\n${text}\n\nThank you!` });
        results.whatsapp = sentText(r);
      } catch (err) { results.whatsapp = err.message || 'Not sent'; }
    }
  }
  if (want.email) {
    if (!p?.email) results.email = 'No email on file';
    else {
      try {
        const esc = (v) => String(v || '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
        const r = await sendEmail({
          to: p.email,
          subject: `Your ${test} report from ${lab} - Order ${o.Bill?.billNo || ''}`,
          html: `<p>Hi ${esc(p.name)},</p><p>Your ${esc(test)} report from ${esc(lab)} is ready.</p><h4>Findings</h4><pre style="font-family:inherit;white-space:pre-wrap">${esc(htmlToText(o.report?.findings))}</pre><h4>Impression</h4><pre style="font-family:inherit;white-space:pre-wrap">${esc(htmlToText(o.report?.impression))}</pre><p>Thank you!</p>`,
        });
        results.email = sentText(r);
      } catch (err) { results.email = err.message || 'Not sent'; }
    }
  }
  await o.update({ delivery: { ...want, results, at: now, by: actor } });
  const parts = Object.entries(results).map(([k, v]) => `${k === 'whatsapp' ? 'WhatsApp' : 'Email'}: ${v}`);
  return { ...want, results, text: parts.join(', ') };
}

// POST /api/radiology/orders/:id/approve  { findings?, impression?, delivery: { whatsapp, email, print } }
async function approve(req, res) {
  const o = await findOrder(req, req.params.id);
  if (!o) return res.status(404).json({ message: 'Exam not found' });
  if (o.status !== 'VERIFIED') return res.status(400).json({ message: o.status === 'APPROVED' ? 'Already published' : 'Verify the report first' });
  // The authenticating doctor may correct the text before publishing.
  if (req.body.findings !== undefined || req.body.impression !== undefined) {
    await o.update({ report: { ...(o.report || {}), findings: cleanHtml(clip(req.body.findings ?? o.report?.findings, 200000)), impression: cleanHtml(clip(req.body.impression ?? o.report?.impression, 50000)), savedAt: new Date(), savedBy: getCurrentActor() } });
  }
  const result = await publish(req, o, req.body.delivery || {});
  return res.json({ message: `Authenticated and published${result.text ? ` - ${result.text}` : ''}`, delivery: result });
}

// POST /api/radiology/orders/:id/send-back - Verified report back to the radiologist.
async function sendBack(req, res) {
  const o = await findOrder(req, req.params.id);
  if (!o) return res.status(404).json({ message: 'Exam not found' });
  if (o.status !== 'VERIFIED') return res.status(400).json({ message: 'Only a verified report can be sent back' });
  await o.update({ status: 'ACQUIRED', verifiedAt: null, verifiedBy: null });
  await Sample.update({ status: 'COLLECTED' }, { where: { id: o.sampleId } });
  return res.json({ message: 'Sent back to Reporting' });
}

// ---------------- Radiology Patients (all exams) & revoke ----------------

// GET /api/radiology/patients?from=&to=&show=ALL|PENDING|COMPLETED - every exam in the slot-date range (default today).
async function listPatients(req, res) {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const from = day.test(String(req.query.from || '')) ? req.query.from : istToday();
  const to = day.test(String(req.query.to || '')) ? req.query.to : from;
  if (to < from) return res.status(400).json({ message: 'The To date is before the From date' });
  if ((new Date(to) - new Date(from)) / 86400000 > 92) return res.status(400).json({ message: 'Choose up to 3 months at a time' });
  const where = { clientId: req.user.clientId, slotDate: { [Op.between]: [from, to] } };
  const L = workLocationId(req);
  if (L) where.locationId = L;
  const show = String(req.query.show || 'ALL').toUpperCase();
  if (show === 'PENDING') where.status = ['SCHEDULED', 'PREPARED', 'ACQUIRED', 'VERIFIED'];
  if (show === 'COMPLETED') where.status = 'APPROVED';
  const orders = await RadiologyOrder.findAll({ where, include: orderInclude, order: [['slotDate', 'DESC'], ['tokenNo', 'ASC'], ['id', 'ASC']] });
  const names = await locationNames(req.user.clientId);
  const rows = orders.filter(live).map((o) => ({
    ...row(o, names),
    revokedHistory: o.report?.revoked || [],
    canRevokeUntil: o.status === 'APPROVED' && o.approvedAt ? new Date(new Date(o.approvedAt).getTime() + REVOKE_WINDOW_DAYS * 86400000) : null,
  }));
  return res.json({ from, to, rows });
}

// A published report can be revoked for this many days (same as lab reports).
const REVOKE_WINDOW_DAYS = 5;

// POST /api/radiology/orders/:id/revoke  { reason } - a published report back to
// Report Authentication to be corrected and published again.
async function revoke(req, res) {
  const o = await findOrder(req, req.params.id);
  if (!o) return res.status(404).json({ message: 'Exam not found' });
  const reason = clip(req.body.reason, 500);
  if (!reason) return res.status(400).json({ message: 'A reason is required to revoke a published report' });
  if (o.status !== 'APPROVED') return res.status(400).json({ message: 'Only a published report can be revoked' });
  if (o.approvedAt && Date.now() - new Date(o.approvedAt).getTime() > REVOKE_WINDOW_DAYS * 86400000) {
    return res.status(400).json({ message: `A report can only be revoked within ${REVOKE_WINDOW_DAYS} days of publishing` });
  }
  const now = new Date();
  const actor = getCurrentActor();
  const entry = { at: now, by: actor, reason, approvedAt: o.approvedAt, approvedBy: o.approvedBy };
  await o.update({
    status: 'VERIFIED', approvedAt: null, approvedBy: null,
    report: { ...(o.report || {}), revoked: [...(o.report?.revoked || []), entry] },
  });
  await Sample.update({ status: 'VERIFIED' }, { where: { id: o.sampleId } });
  await Report.update({ status: 'REVOKED', revokedAt: now, revokedReason: reason, revokedBy: actor }, { where: { sampleId: o.sampleId } });
  return res.json({ message: `Report revoked - token ${o.tokenNo} is back in Report Authentication` });
}

// ---------------- Report templates ----------------

function templateJson(t) {
  return { id: t.id, name: t.name, modality: t.modality || '', testId: t.testId || null, testName: t.TestMaster?.testName || null, findings: t.findings || '', impression: t.impression || '', active: t.active };
}

// GET /api/radiology/templates?all=1 - active ones (all=1: inactive too, for Setup).
async function listTemplates(req, res) {
  const where = { clientId: req.user.clientId };
  if (!req.query.all) where.active = true;
  const rows = await RadiologyTemplate.findAll({ where, include: [{ model: TestMaster, attributes: ['testName'] }], order: [['name', 'ASC']] });
  return res.json(rows.map(templateJson));
}

// POST /api/radiology/templates  |  PUT /api/radiology/templates/:id
// { name, modality?, testId?, findings, impression, active? }
async function saveTemplate(req, res) {
  const { clientId } = req.user;
  const name = clip(req.body.name, 120);
  if (!name) return res.status(400).json({ message: 'Enter the template name' });
  const findings = cleanHtml(clip(req.body.findings, 200000));
  const impression = cleanHtml(clip(req.body.impression, 50000));
  if (!htmlHasContent(findings) && !htmlHasContent(impression)) return res.status(400).json({ message: 'Enter the findings or impression for the template' });
  let testId = Number(req.body.testId) || null;
  if (testId && !(await TestMaster.count({ where: { id: testId, clientId, isRadiology: true } }))) testId = null;
  const fields = { name, modality: clip(req.body.modality, 80) || null, testId, findings, impression, active: req.body.active === undefined ? true : !!req.body.active };
  let t;
  if (req.params.id) {
    t = await RadiologyTemplate.findOne({ where: { id: Number(req.params.id) || 0, clientId } });
    if (!t) return res.status(404).json({ message: 'Template not found' });
    await t.update(fields);
  } else {
    if (await RadiologyTemplate.count({ where: { clientId, name } })) return res.status(409).json({ message: `A template named "${name}" already exists` });
    t = await RadiologyTemplate.create({ clientId, ...fields });
  }
  return res.json({ message: req.params.id ? 'Template saved' : 'Template created', template: templateJson(t) });
}

// DELETE /api/radiology/templates/:id
async function deleteTemplate(req, res) {
  const n = await RadiologyTemplate.destroy({ where: { id: Number(req.params.id) || 0, clientId: req.user.clientId } });
  if (!n) return res.status(404).json({ message: 'Template not found' });
  return res.json({ message: 'Template deleted' });
}

// POST /api/radiology/images (multipart "image") - a picture for a report or template.
async function uploadImage(req, res) {
  if (!req.file) return res.status(400).json({ message: 'Choose an image' });
  if (!/^image\/(png|jpe?g|gif|webp|bmp)$/i.test(req.file.mimetype || '')) return res.status(400).json({ message: 'Only PNG, JPG, GIF or WebP images' });
  const name = `rad-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const url = await saveUpload(req.user.clientId, name, req.file);
  return res.json({ url });
}

// ---------------- Token queue & display ----------------

// A token stays on the queue from billing until its Image Acquisition is completed.
const PENDING_SCAN = ['SCHEDULED', 'PREPARED'];
/** The queue of a day: that day's tokens, plus earlier days' ones still not scanned. */
function queueWhere(req, date, extra = {}) {
  const where = {
    clientId: req.user.clientId,
    ...extra,
    [Op.or]: [{ slotDate: date }, { slotDate: { [Op.lt]: date }, status: PENDING_SCAN }],
  };
  const L = workLocationId(req);
  if (L) where.locationId = L;
  return where;
}
const queueOrder = [['slotDate', 'ASC'], ['tokenNo', 'ASC'], ['slotTime', 'ASC'], ['id', 'ASC']];

// GET /api/radiology/queue?date= - today's tokens per modality (room).
async function getQueue(req, res) {
  const { clientId } = req.user;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? req.query.date : istToday();
  const orders = (await RadiologyOrder.findAll({ where: queueWhere(req, date), include: orderInclude, order: queueOrder })).filter(live);
  const setups = await RadiologyModality.findAll({ where: { clientId } });
  const roomOf = new Map(setups.map((m) => [m.name.toLowerCase(), m.room]));
  const groups = new Map();
  for (const o of orders) {
    const key = o.modality || 'Radiology';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  }
  const brief = (o) => ({ id: o.id, tokenNo: o.tokenNo, patient: o.Patient?.name, testName: o.TestMaster?.testName, slotDate: o.slotDate, earlierDay: o.slotDate < date, slotTime: o.slotTime, status: o.status, queueStatus: o.queueStatus, calledAt: o.calledAt });
  const out = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([modality, list]) => {
    const pending = list.filter((o) => PENDING_SCAN.includes(o.status));
    // Called and not scanned yet: the latest is "now serving", the others are still in the room.
    const called = pending.filter((o) => o.queueStatus === 'CALLED').sort((a, b) => new Date(b.calledAt) - new Date(a.calledAt));
    const waiting = pending.filter((o) => o.queueStatus !== 'CALLED' && o.queueStatus !== 'SKIPPED');
    return {
      modality,
      room: roomOf.get(modality.toLowerCase()) || null,
      serving: called[0] ? brief(called[0]) : null,
      inRoom: called.slice(1).map(brief),
      waiting: waiting.map(brief),
      skipped: pending.filter((o) => o.queueStatus === 'SKIPPED').map(brief),
      done: list.filter((o) => !PENDING_SCAN.includes(o.status)).length, // scanned (Image Acquisition completed)
      total: list.length,
    };
  });
  return res.json({ date, modalities: out });
}

// POST /api/radiology/queue/call-next  { modality } - the serving token is done, the next waiting one is called.
async function callNext(req, res) {
  const modality = String(req.body.modality || '');
  const list = (await RadiologyOrder.findAll({ where: queueWhere(req, istToday(), { modality, status: PENDING_SCAN }), include: orderInclude, order: queueOrder })).filter(live);
  // Whoever was called before stays on the queue until their Image Acquisition is completed.
  const next = list.find((o) => o.queueStatus !== 'CALLED' && o.queueStatus !== 'SKIPPED');
  if (!next) return res.json({ message: 'Nobody waiting', serving: null });
  await next.update({ queueStatus: 'CALLED', calledAt: new Date() });
  return res.json({ message: `Token ${next.tokenNo} called`, serving: { id: next.id, tokenNo: next.tokenNo, patient: next.Patient?.name } });
}

// POST /api/radiology/orders/:id/queue  { action: skip | recall | done | call }
async function queueAction(req, res) {
  const o = await findOrder(req, req.params.id);
  if (!o) return res.status(404).json({ message: 'Exam not found' });
  const action = String(req.body.action || '');
  if (action === 'skip') {
    await o.update({ queueStatus: 'SKIPPED' });
    return res.json({ message: `Token ${o.tokenNo} skipped` });
  }
  if (!PENDING_SCAN.includes(o.status)) return res.status(400).json({ message: `Token ${o.tokenNo} is already scanned` });
  if (action === 'done') {
    // Off the queue only through Image Acquisition.
    return res.status(400).json({ message: 'The token leaves the queue when its Image Acquisition is completed' });
  }
  if (action === 'recall' || action === 'call') {
    await o.update({ queueStatus: 'CALLED', calledAt: new Date() });
    return res.json({ message: `Token ${o.tokenNo} called` });
  }
  return res.status(400).json({ message: 'Unknown action' });
}

module.exports = {
  listPatients, revoke,
  listTemplates, saveTemplate, deleteTemplate, uploadImage,
  listModalities, saveModality, getSlots, listOrders, getOrder, prepare, acquire, saveReport, approve, sendBack, getQueue, callNext, queueAction,
};
