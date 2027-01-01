const { Op } = require('sequelize');
const {
  sequelize, Sample, BillItem, Bill, Patient, TestMaster, Report, ReferralDoctor, ClientLocation, ClientTestSpecimen, CultureMaster,
} = require('../models');
const { isSentOut } = require('../utils/sentOut');
const {
  STAGES, STAGE_LABEL, RESULT_STAGES, GROWTH, DEFAULT_INCUBATION,
  cultureStage, stageIndex, cleanOrganism, historyEntry, clip,
  DEFAULT_ORGANISMS, DEFAULT_ANTIBIOTICS, DEFAULT_PANELS, DEFAULT_MEDIA,
} = require('../utils/culture');
const { stageOf } = require('../utils/workflow');
const { sampleLocationWhere, barcodeReceiveRequired } = require('../utils/location');
const { getCurrentActor } = require('../utils/auditContext');
const { accreditationAtRelease } = require('../utils/accreditation');
const { queueReportReadyIfComplete } = require('../utils/clientNotify');
const { saveUpload } = require('../utils/fileStore');

/**
 * Microbiology: the culture workflow for culture tests (Test Master "Is
 * Culture"). After the sample is collected and received it is worked here:
 *   Processing -> Incubation -> Identification -> AST -> Verification
 *   -> Authentication (the report is released and prints from Orders).
 */

function can(req) {
  const a = req.user.screenAccess || { isAdmin: false, screens: [] };
  return (key) => a.isAdmin || a.screens.includes(key);
}

const sampleInclude = [
  {
    model: BillItem,
    attributes: ['id', 'status', 'testId', 'outsourceLabId', 'outsourceReportId'],
    include: [
      { model: TestMaster, attributes: ['id', 'testCode', 'testName', 'category', 'sampleType'] },
      {
        model: Bill,
        attributes: ['id', 'billNo', 'createdAt', 'priority', 'remarks', 'dueAmount', 'locationId'],
        include: [
          { model: Patient, attributes: ['id', 'umr', 'name', 'age', 'ageUnit', 'gender', 'mobile'] },
          { model: ReferralDoctor, attributes: ['name'] },
        ],
      },
    ],
  },
  { model: Report, attributes: ['id', 'status', 'releasedAt', 'revokedAt', 'revokedReason'] },
];

// Not cancelled, and not sent to an outside lab.
const live = (s) => s.status !== 'CANCELLED' && s.BillItem?.status !== 'CANCELLED' && !isSentOut(s.BillItem);

/** Where a culture sample is: its culture step ('RECEIVING' until it is ready for Microbiology). */
function stageFor(s, needReceive) {
  const lab = stageOf(s, needReceive);
  return cultureStage(s, lab === 'CULTURE' || lab === 'COMPLETED');
}

/** Why a not-yet-ready culture sample is waiting. */
function waitingFor(s, needReceive) {
  const lab = stageOf(s, needReceive);
  return ({ COLLECTION: 'Awaiting collection', SAMPLE_SEND: 'To be sent (Sample Send)', BARCODE_RECEIVE: 'Awaiting receipt' })[lab] || null;
}

async function specimenMap(clientId, testIds) {
  if (!testIds.length) return new Map();
  const rows = await ClientTestSpecimen.findAll({ where: { clientId, testId: [...new Set(testIds)] }, attributes: ['testId', 'sampleType'] });
  return new Map(rows.map((r) => [r.testId, r.sampleType]));
}

async function locationNames(clientId) {
  const rows = await ClientLocation.findAll({ where: { clientId }, attributes: ['id', 'name'] });
  return rows.length > 1 ? new Map(rows.map((l) => [l.id, l.name])) : new Map();
}

function rowOf(s, { needReceive, specimens, names }) {
  const bill = s.BillItem?.Bill;
  const p = bill?.Patient;
  const t = s.BillItem?.TestMaster;
  const c = s.culture || {};
  const stage = stageFor(s, needReceive);
  return {
    id: s.id,
    sid: s.barcode,
    billId: bill?.id,
    billNo: bill?.billNo,
    billDate: bill?.createdAt,
    priority: bill?.priority === 'URGENT' ? 'URGENT' : 'ROUTINE',
    clinicalNotes: bill?.remarks || null,
    patientId: p?.id,
    patient: p?.name,
    umr: p?.umr,
    age: p?.age,
    ageUnit: p?.ageUnit,
    gender: p?.gender,
    mobile: p?.mobile,
    refDoctor: bill?.ReferralDoctor?.name || null,
    testId: t?.id,
    testName: t?.testName,
    testCode: t?.testCode,
    specimen: specimens.get(t?.id) || t?.sampleType || null,
    collectedAt: s.collectedAt,
    collectedBy: s.collectedBy,
    receivedAt: s.receivedAt,
    receivedBy: s.receivedBy,
    status: s.status,
    stage,
    stageLabel: STAGE_LABEL[stage],
    waiting: stage === 'RECEIVING' ? waitingFor(s, needReceive) : null,
    location: names.get(s.processingLocationId || s.locationId) || null,
    growth: c.growth || null,
    organisms: (c.organisms || []).map((o) => o.name).filter(Boolean),
    critical: c.critical || null,
    processing: c.processing || null,
    incubation: c.incubation || null,
    revoked: s.Report?.status === 'REVOKED' ? { at: s.Report.revokedAt, reason: s.Report.revokedReason } : null,
    releasedAt: s.status === 'RELEASED' ? s.Report?.releasedAt : null,
    updatedAt: s.updatedAt,
  };
}

const dayRe = /^\d{4}-\d{2}-\d{2}$/;
const IST_MS = 330 * 60000;
const istToday = () => new Date(Date.now() + IST_MS).toISOString().slice(0, 10);
/** An India date (YYYY-MM-DD) as the UTC instants of its start and end. */
const dayStart = (d) => new Date(new Date(`${d}T00:00:00Z`).getTime() - IST_MS);
const dayEnd = (d) => new Date(dayStart(d).getTime() + 86400000);

/** Every culture sample of this lab (at this location), with its stage. */
async function loadAll(req, extraWhere = {}) {
  const { clientId } = req.user;
  const needReceive = await barcodeReceiveRequired(clientId);
  const samples = (await Sample.findAll({
    where: { clientId, isCulture: true, ...sampleLocationWhere(req, 'both'), ...extraWhere },
    include: sampleInclude,
    order: [['createdAt', 'DESC']],
  })).filter(live);
  const specimens = await specimenMap(clientId, samples.map((s) => s.BillItem?.testId).filter(Boolean));
  const names = await locationNames(clientId);
  return { samples, needReceive, specimens, names };
}

// GET /api/culture/samples?stage=ALL|PENDING|RECEIVING|PROCESSING|...|DONE&from=&to=
// Pending stages list every pending culture (any day); DONE lists the released
// ones of the dates (default today); ALL = pending + released in the dates.
async function listSamples(req, res) {
  const stage = String(req.query.stage || 'PENDING').toUpperCase();
  const from = dayRe.test(String(req.query.from || '')) ? req.query.from : istToday();
  const to = dayRe.test(String(req.query.to || '')) ? req.query.to : from;
  if (to < from) return res.status(400).json({ message: 'The To date is before the From date' });
  // Released ones only for the dates asked; everything not released, whatever its date.
  const where = { [Op.or]: [{ status: { [Op.ne]: 'RELEASED' } }, { updatedAt: { [Op.gte]: dayStart(from) } }] };
  const ctx = await loadAll(req, where);
  let rows = ctx.samples.map((s) => rowOf(s, ctx));
  const releasedIn = (r) => r.releasedAt && new Date(r.releasedAt) >= dayStart(from) && new Date(r.releasedAt) < dayEnd(to);
  if (stage === 'DONE') rows = rows.filter((r) => r.stage === 'DONE' && releasedIn(r));
  else if (stage === 'ALL') rows = rows.filter((r) => r.stage !== 'DONE' || releasedIn(r));
  else if (stage === 'PENDING') rows = rows.filter((r) => r.stage !== 'DONE');
  else rows = rows.filter((r) => r.stage === stage);
  // Urgent first, then the oldest order first.
  rows.sort((a, b) => (a.priority === 'URGENT' ? 0 : 1) - (b.priority === 'URGENT' ? 0 : 1) || new Date(a.billDate) - new Date(b.billDate));
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) rows = rows.filter((r) => `${r.sid} ${r.patient} ${r.umr} ${r.billNo} ${r.testName} ${r.specimen}`.toLowerCase().includes(q));
  return res.json(rows);
}

// GET /api/culture/summary - how many cultures are at each step (released: today).
async function summary(req, res) {
  const today = istToday();
  const ctx = await loadAll(req, { [Op.or]: [{ status: { [Op.ne]: 'RELEASED' } }, { updatedAt: { [Op.gte]: dayStart(today) } }] });
  const counts = Object.fromEntries(['RECEIVING', ...STAGES].map((k) => [k, 0]));
  for (const s of ctx.samples) {
    const r = rowOf(s, ctx);
    if (r.stage === 'DONE') { if (r.releasedAt && new Date(r.releasedAt) >= dayStart(today)) counts.DONE += 1; } else counts[r.stage] += 1;
  }
  return res.json(counts);
}

async function findSample(req, id) {
  const s = await Sample.findOne({
    where: { id: Number(id) || 0, clientId: req.user.clientId, isCulture: true, ...sampleLocationWhere(req, 'both') },
    include: sampleInclude,
  });
  return s && live(s) ? s : null;
}

async function detailOf(req, s) {
  const { clientId } = req.user;
  const needReceive = await barcodeReceiveRequired(clientId);
  const specimens = await specimenMap(clientId, [s.BillItem?.testId].filter(Boolean));
  const names = await locationNames(clientId);
  const c = s.culture || {};
  // This patient's earlier released cultures (for the Previous Result button).
  const previous = s.BillItem?.Bill?.Patient?.id ? await Sample.findAll({
    where: { clientId, isCulture: true, status: 'RELEASED', id: { [Op.ne]: s.id } },
    include: [{ model: BillItem, attributes: ['id'], required: true, include: [{ model: TestMaster, attributes: ['testName'] }, { model: Bill, attributes: ['id', 'billNo', 'createdAt'], required: true, where: { patientId: s.BillItem.Bill.Patient.id } }] }],
    order: [['updatedAt', 'DESC']],
    limit: 8,
  }) : [];
  return {
    ...rowOf(s, { needReceive, specimens, names }),
    culture: {
      growth: c.growth || null,
      growthType: c.growthType || '',
      noGrowthText: c.noGrowthText || '',
      organisms: c.organisms || [],
      interpretation: c.interpretation || '',
      comment: c.comment || '',
      critical: c.critical || '',
      images: c.images || [],
      processing: c.processing || null,
      incubation: c.incubation || null,
      enteredAt: c.enteredAt || null,
      enteredBy: c.enteredBy || null,
      verifiedAt: c.verifiedAt || null,
      verifiedBy: c.verifiedBy || null,
      authenticatedAt: c.authenticatedAt || null,
      authenticatedBy: c.authenticatedBy || null,
      history: c.history || [],
    },
    defaults: DEFAULT_INCUBATION,
    previous: previous.map((p) => ({
      id: p.id, billId: p.BillItem.Bill.id, billNo: p.BillItem.Bill.billNo, date: p.BillItem.Bill.createdAt, testName: p.BillItem.TestMaster?.testName,
      growth: GROWTH[p.culture?.growth] || null, organisms: (p.culture?.organisms || []).map((o) => o.name).filter(Boolean),
    })),
  };
}

// GET /api/culture/samples/:id
async function getSample(req, res) {
  const s = await findSample(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Culture sample not found' });
  return res.json(await detailOf(req, s));
}

/** Refuses an action on a sample not at one of `stages`. Returns a message or null. */
async function stageBlock(req, s, stages) {
  const needReceive = await barcodeReceiveRequired(req.user.clientId);
  const stage = stageFor(s, needReceive);
  if (stages.includes(stage)) return { stage };
  if (stage === 'RECEIVING') return { error: `${waitingFor(s, needReceive) || 'Not received yet'} - receive the sample first` };
  return { error: `This culture is at ${STAGE_LABEL[stage]} now` };
}

const withHistory = (c, action, remarks) => ({ ...c, history: [...(c.history || []), historyEntry(action, getCurrentActor(), remarks)] });
const dateOrNow = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) && d.getTime() <= Date.now() + 5 * 60000 ? d : new Date(); };
function incubationOf(body, before = {}) {
  const b = body && typeof body === 'object' ? body : {};
  return {
    ...before,
    temperature: clip(b.temperature ?? before.temperature ?? DEFAULT_INCUBATION.temperature, 30),
    period: clip(b.period ?? before.period ?? DEFAULT_INCUBATION.period, 40),
    atmosphere: clip(b.atmosphere ?? before.atmosphere ?? DEFAULT_INCUBATION.atmosphere, 40),
    notes: clip(b.notes ?? before.notes, 500),
  };
}

// POST /api/culture/samples/:id/process  { media: [], inoculatedAt, notes, incubation: { temperature, period, atmosphere } }
// Culture Processing: the specimen is inoculated on its media and goes into incubation.
async function processSample(req, res) {
  const s = await findSample(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Culture sample not found' });
  const st = await stageBlock(req, s, ['PROCESSING', 'INCUBATION']);
  if (st.error) return res.status(400).json({ message: st.error });
  const media = [...new Set((Array.isArray(req.body.media) ? req.body.media : []).map((m) => clip(m, 60)).filter(Boolean))].slice(0, 12);
  if (!media.length) return res.status(400).json({ message: 'Choose the media the specimen was inoculated on' });
  const at = dateOrNow(req.body.inoculatedAt);
  const actor = getCurrentActor();
  const c = s.culture || {};
  const first = st.stage === 'PROCESSING';
  const culture = withHistory({
    ...c,
    stage: first ? 'INCUBATION' : c.stage,
    processing: { media, inoculatedAt: at, notes: clip(req.body.notes, 500), at: new Date(), by: actor },
    incubation: { ...incubationOf(req.body.incubation, c.incubation), startedAt: c.incubation?.startedAt && !first ? c.incubation.startedAt : at },
  }, first ? 'Processed - inoculated and put for incubation' : 'Processing details changed', media.join(', '));
  await s.update({ culture });
  return res.json({ message: first ? 'Inoculated - now in Incubation' : 'Processing details saved' });
}

// POST /api/culture/samples/:id/incubation  { temperature, period, atmosphere, notes, done }
// Incubation details; done = incubation over, plates read: on to Identification.
async function saveIncubation(req, res) {
  const s = await findSample(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Culture sample not found' });
  const st = await stageBlock(req, s, ['INCUBATION']);
  if (st.error) return res.status(400).json({ message: st.error });
  const c = s.culture || {};
  const incubation = incubationOf(req.body, c.incubation);
  const done = !!req.body.done;
  if (done) incubation.completedAt = new Date();
  await s.update({ culture: withHistory({ ...c, incubation, stage: done ? 'IDENTIFICATION' : c.stage }, done ? 'Incubation completed' : 'Incubation details saved', incubation.notes) });
  return res.json({ message: done ? 'Incubation completed - now in Organism Identification' : 'Incubation details saved' });
}

/** The growth / organisms / remarks part of a body, cleaned. */
function resultFields(body, c) {
  const growth = body.growth === undefined ? c.growth : (GROWTH[body.growth] ? body.growth : null);
  const organisms = body.organisms === undefined ? (c.organisms || []) : (Array.isArray(body.organisms) ? body.organisms.slice(0, 6).map(cleanOrganism) : []);
  return {
    growth,
    growthType: body.growthType === undefined ? (c.growthType || '') : clip(body.growthType, 60),
    noGrowthText: body.noGrowthText === undefined ? (c.noGrowthText || '') : clip(body.noGrowthText, 300),
    organisms,
    interpretation: body.interpretation === undefined ? (c.interpretation || '') : clip(body.interpretation, 1000),
  };
}

/** What a result is missing before it can go for verification (null = complete). */
function resultProblem(r) {
  if (!r.growth) return 'Choose the culture result: No Growth, Significant Growth or Mixed Growth';
  if (r.growth === 'NO_GROWTH') return null;
  const named = r.organisms.filter((o) => o.name);
  if (!named.length) return 'Add the organism identified';
  if (r.organisms.some((o) => !o.name)) return 'Every organism row needs the organism name';
  for (const o of named) {
    const blank = o.ast.rows.filter((x) => x.report && !x.interp);
    if (blank.length) return `${o.name}: give S / I / R for ${blank.slice(0, 3).map((x) => x.antibiotic).join(', ')}${blank.length > 3 ? '…' : ''} (or untick them so they are not reported)`;
  }
  return null;
}

/** The step a result being entered has reached (it never goes back on its own). */
function reachedStage(current, r) {
  let target = 'INCUBATION';
  if (r.growth && r.growth !== 'NO_GROWTH') target = r.organisms.some((o) => o.name) ? 'AST' : 'IDENTIFICATION';
  else if (r.growth === 'NO_GROWTH') target = current === 'INCUBATION' ? 'INCUBATION' : current;
  return stageIndex(target) > stageIndex(current) ? target : current;
}

// POST /api/culture/samples/:id/result  { growth, growthType, noGrowthText, organisms: [...], interpretation, action: draft | submit }
// Result entry (growth, organism identification, AST). submit = send for verification.
async function saveResult(req, res) {
  const s = await findSample(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Culture sample not found' });
  const st = await stageBlock(req, s, RESULT_STAGES);
  if (st.error) return res.status(400).json({ message: st.error });
  const c = s.culture || {};
  const r = resultFields(req.body, c);
  const submit = req.body.action === 'submit';
  if (submit) {
    const problem = resultProblem(r);
    if (problem) return res.status(400).json({ message: problem });
  }
  const now = new Date();
  const actor = getCurrentActor();
  if (!submit) {
    const stage = reachedStage(st.stage, r);
    await s.update({ culture: withHistory({ ...c, ...r, stage }, 'Result saved as draft') });
    return res.json({ message: stage !== st.stage ? `Draft saved - now at ${STAGE_LABEL[stage]}` : 'Draft saved', stage });
  }
  await sequelize.transaction(async (transaction) => {
    await s.update({
      status: 'RESULT_ENTERED', resultEnteredAt: now, resultEnteredBy: actor,
      culture: withHistory({ ...c, ...r, stage: 'VERIFICATION', enteredAt: now, enteredBy: actor }, 'Result entered - sent for verification'),
    }, { transaction });
    await Report.update({ status: 'PENDING', verifiedAt: null, verifiedBy: null }, { where: { sampleId: s.id }, transaction });
  });
  return res.json({ message: 'Sent for verification', stage: 'VERIFICATION' });
}

/** Comment / critical / interpretation changes made at verification or authentication. */
function reviewFields(body, c) {
  return {
    comment: body.comment === undefined ? (c.comment || '') : clip(body.comment, 500),
    critical: body.critical === undefined ? (c.critical || '') : clip(body.critical, 120),
    interpretation: body.interpretation === undefined ? (c.interpretation || '') : clip(body.interpretation, 1000),
  };
}

/** Releases a culture report (Authentication): it then prints from Orders. */
async function release(req, s, c, extraHistory) {
  const due = Number(s.BillItem?.Bill?.dueAmount || 0);
  if (due > 0) return { error: `This bill has ₹${due.toFixed(2)} still due - collect it (Orders > Due Payment) before releasing the report.` };
  const now = new Date();
  const actor = getCurrentActor();
  const accreditation = await accreditationAtRelease(req.user.clientId, s.BillItem?.testId);
  await sequelize.transaction(async (transaction) => {
    await s.update({
      status: 'RELEASED',
      culture: withHistory({ ...c, stage: 'DONE', authenticatedAt: now, authenticatedBy: actor }, extraHistory || 'Authenticated - report released'),
    }, { transaction });
    await Report.update({
      status: 'RELEASED', releasedAt: now, releasedByUserId: req.user.type === 'CLIENT_USER' ? req.user.id : null, releasedBy: actor,
      verifiedAt: c.verifiedAt || now, verifiedBy: c.verifiedBy || actor, ...accreditation,
    }, { where: { sampleId: s.id }, transaction });
  });
  if (s.BillItem?.Bill?.id) queueReportReadyIfComplete(s.BillItem.Bill.id).catch(() => {});
  return { ok: true };
}

// POST /api/culture/samples/:id/verify  { comment, critical, interpretation, action: draft | verify | authenticate }
// authenticate = Verify + Authenticate & Release in one go (needs both screens).
async function verify(req, res) {
  const s = await findSample(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Culture sample not found' });
  const st = await stageBlock(req, s, ['VERIFICATION']);
  if (st.error) return res.status(400).json({ message: st.error });
  const action = String(req.body.action || 'verify');
  const c = { ...(s.culture || {}), ...reviewFields(req.body, s.culture || {}) };
  if (action === 'draft') {
    await s.update({ culture: withHistory(c, 'Verification draft saved') });
    return res.json({ message: 'Draft saved' });
  }
  if (action === 'authenticate' && !can(req)('mb-authenticate')) return res.status(403).json({ message: 'You do not have the Microbiology Authentication screen' });
  const now = new Date();
  const actor = getCurrentActor();
  const verified = withHistory({ ...c, stage: 'AUTHENTICATION', verifiedAt: now, verifiedBy: actor }, 'Verified', c.comment);
  await sequelize.transaction(async (transaction) => {
    await s.update({ status: 'VERIFIED', culture: verified }, { transaction });
    await Report.update({ status: 'VERIFIED', verifiedAt: now, verifiedBy: actor }, { where: { sampleId: s.id }, transaction });
  });
  if (action === 'authenticate') {
    const r = await release(req, s, s.culture);
    if (r.error) return res.status(400).json({ message: `Verified. Not released: ${r.error}` });
    return res.json({ message: 'Verified, authenticated and released - print it from Orders' });
  }
  return res.json({ message: 'Verified - sent for Authentication' });
}

// POST /api/culture/samples/:id/authenticate  { comment, critical, interpretation }
async function authenticate(req, res) {
  const s = await findSample(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Culture sample not found' });
  const st = await stageBlock(req, s, ['AUTHENTICATION']);
  if (st.error) return res.status(400).json({ message: st.error });
  const c = { ...(s.culture || {}), ...reviewFields(req.body, s.culture || {}) };
  const r = await release(req, s, c, s.Report?.status === 'REVOKED' ? 'Authenticated again - report released' : null);
  if (r.error) return res.status(400).json({ message: r.error });
  return res.json({ message: 'Authenticated and released - print it from Orders' });
}

// POST /api/culture/samples/:id/send-back  { to: INCUBATION | IDENTIFICATION | AST, reason }
async function sendBack(req, res) {
  const s = await findSample(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Culture sample not found' });
  const st = await stageBlock(req, s, ['VERIFICATION', 'AUTHENTICATION']);
  if (st.error) return res.status(400).json({ message: st.error });
  const to = RESULT_STAGES.includes(req.body.to) ? req.body.to : 'AST';
  const reason = clip(req.body.reason, 300);
  if (!reason) return res.status(400).json({ message: 'Give a reason for sending it back' });
  const c = s.culture || {};
  await sequelize.transaction(async (transaction) => {
    await s.update({
      status: s.receivedAt ? 'RECEIVED' : 'COLLECTED',
      culture: withHistory({ ...c, stage: to, verifiedAt: null, verifiedBy: null }, `Sent back to ${STAGE_LABEL[to]}`, reason),
    }, { transaction });
    await Report.update({ status: s.Report?.status === 'REVOKED' ? 'REVOKED' : 'PENDING', verifiedAt: null, verifiedBy: null }, { where: { sampleId: s.id }, transaction });
  });
  return res.json({ message: `Sent back to ${STAGE_LABEL[to]}` });
}

// POST /api/culture/samples/:id/images (multipart "image") - a culture plate picture.
async function addImage(req, res) {
  const s = await findSample(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Culture sample not found' });
  if (s.status === 'RELEASED') return res.status(400).json({ message: 'The report is already released' });
  if (!req.file) return res.status(400).json({ message: 'Choose an image' });
  if (!/^image\/(png|jpe?g|gif|webp)$/i.test(req.file.mimetype || '')) return res.status(400).json({ message: 'Only PNG, JPG, GIF or WebP images' });
  const c = s.culture || {};
  if ((c.images || []).length >= 6) return res.status(400).json({ message: 'Up to 6 pictures per culture' });
  const url = await saveUpload(req.user.clientId, `culture-${s.id}-${Date.now()}`, req.file);
  await s.update({ culture: withHistory({ ...c, images: [...(c.images || []), url] }, 'Culture picture added') });
  return res.json({ url, images: [...(c.images || []), url] });
}

// DELETE /api/culture/samples/:id/images  { url }
async function removeImage(req, res) {
  const s = await findSample(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Culture sample not found' });
  if (s.status === 'RELEASED') return res.status(400).json({ message: 'The report is already released' });
  const c = s.culture || {};
  const images = (c.images || []).filter((u) => u !== req.body.url);
  await s.update({ culture: withHistory({ ...c, images }, 'Culture picture removed') });
  return res.json({ images });
}

// ---------------- Masters (organisms, antibiotics, panels, media) ----------------

const KINDS = ['ORGANISM', 'ANTIBIOTIC', 'PANEL', 'MEDIA'];
const brk = (v) => { const t = String(v ?? '').trim(); return t === '' || Number.isNaN(Number(t)) ? '' : String(Number(t)); };
function dataOf(kind, d = {}) {
  if (kind === 'ORGANISM') return { gram: clip(d.gram, 20) };
  if (kind === 'ANTIBIOTIC') return { code: clip(d.code, 12), disc: clip(d.disc, 20), zoneS: brk(d.zoneS), zoneR: brk(d.zoneR), micS: brk(d.micS), micR: brk(d.micR) };
  if (kind === 'PANEL') return { antibiotics: [...new Set((Array.isArray(d.antibiotics) ? d.antibiotics : []).map((a) => clip(a, 80)).filter(Boolean))].slice(0, 60) };
  return {};
}
const masterJson = (m) => ({ id: m.id, kind: m.kind, name: m.name, active: m.active, sortOrder: m.sortOrder, ...m.data });

// GET /api/culture/masters?all=1 - { organisms, antibiotics, panels, media } (active only unless all=1).
async function listMasters(req, res) {
  const where = { clientId: req.user.clientId };
  if (!req.query.all) where.active = true;
  const rows = await CultureMaster.findAll({ where, order: [['sortOrder', 'ASC'], ['name', 'ASC']] });
  const of = (k) => rows.filter((r) => r.kind === k).map(masterJson);
  return res.json({ organisms: of('ORGANISM'), antibiotics: of('ANTIBIOTIC'), panels: of('PANEL'), media: of('MEDIA') });
}

// POST /api/culture/masters  |  PUT /api/culture/masters/:id   { kind, name, active, ...fields }
async function saveMaster(req, res) {
  const { clientId } = req.user;
  const name = clip(req.body.name, 120);
  if (!name) return res.status(400).json({ message: 'Enter the name' });
  let m = null;
  if (req.params.id) {
    m = await CultureMaster.findOne({ where: { id: Number(req.params.id) || 0, clientId } });
    if (!m) return res.status(404).json({ message: 'Not found' });
  }
  const kind = m ? m.kind : String(req.body.kind || '').toUpperCase();
  if (!KINDS.includes(kind)) return res.status(400).json({ message: 'Unknown master' });
  const clash = await CultureMaster.findOne({ where: { clientId, kind, name: { [Op.iLike]: name }, ...(m ? { id: { [Op.ne]: m.id } } : {}) } });
  if (clash) return res.status(409).json({ message: `"${name}" already exists` });
  const fields = { name, data: dataOf(kind, req.body), active: req.body.active === undefined ? true : !!req.body.active };
  if (m) await m.update(fields);
  else m = await CultureMaster.create({ clientId, kind, ...fields, sortOrder: (await CultureMaster.max('sortOrder', { where: { clientId, kind } }) || 0) + 1 });
  return res.json({ message: req.params.id ? 'Saved' : 'Added', item: masterJson(m) });
}

// DELETE /api/culture/masters/:id
async function deleteMaster(req, res) {
  const n = await CultureMaster.destroy({ where: { id: Number(req.params.id) || 0, clientId: req.user.clientId } });
  if (!n) return res.status(404).json({ message: 'Not found' });
  return res.json({ message: 'Deleted' });
}

// POST /api/culture/masters/defaults  { kind? } - adds the standard lists (whatever is missing).
async function loadDefaults(req, res) {
  const { clientId } = req.user;
  const want = KINDS.includes(String(req.body.kind || '').toUpperCase()) ? [String(req.body.kind).toUpperCase()] : KINDS;
  const lists = {
    ORGANISM: DEFAULT_ORGANISMS, ANTIBIOTIC: DEFAULT_ANTIBIOTICS, PANEL: DEFAULT_PANELS, MEDIA: DEFAULT_MEDIA,
  };
  let added = 0;
  for (const kind of want) {
    const have = new Set((await CultureMaster.findAll({ where: { clientId, kind }, attributes: ['name'] })).map((r) => r.name.toLowerCase())); // eslint-disable-line no-await-in-loop
    const rows = lists[kind].filter((x) => !have.has(x.name.toLowerCase())).map((x, i) => ({ clientId, kind, name: x.name, data: dataOf(kind, x), sortOrder: have.size + i + 1 }));
    if (rows.length) await CultureMaster.bulkCreate(rows); // eslint-disable-line no-await-in-loop
    added += rows.length;
  }
  return res.json({ message: added ? `${added} added from the standard list` : 'Everything in the standard list is already there', added });
}

module.exports = {
  listSamples, summary, getSample, processSample, saveIncubation, saveResult, verify, authenticate, sendBack, addImage, removeImage,
  listMasters, saveMaster, deleteMaster, loadDefaults,
};
