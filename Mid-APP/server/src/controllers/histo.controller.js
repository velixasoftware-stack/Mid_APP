const { Op } = require('sequelize');
const {
  sequelize, Sample, BillItem, Bill, Patient, TestMaster, Report, ReferralDoctor, ClientLocation, ClientTestSpecimen,
  HistoDepartment, HistoPathologist,
} = require('../models');
const {
  STAGES, STAGE_LABEL, BENCH, DEFAULT_SYNOPTIC, histoStage, stageIndex, nextOf, clip, historyEntry, cleanBlocks,
} = require('../utils/histo');
const { cleanHtml, htmlHasContent } = require('../utils/radiology');
const { stageOf } = require('../utils/workflow');
const { sampleLocationWhere, barcodeReceiveRequired } = require('../utils/location');
const { getCurrentActor } = require('../utils/auditContext');
const { accreditationAtRelease } = require('../utils/accreditation');
const { queueReportReadyIfComplete } = require('../utils/clientNotify');
const { saveUpload } = require('../utils/fileStore');

/**
 * Histopathology: the case life cycle for histopathology tests (Test Master
 * "Is Histopathology"). Right after collection a case is here:
 *   Accessioning -> Grossing -> Processing -> Embedding -> Microtomy -> Staining
 *   -> Slide Review & Reporting -> Verification -> Authentication
 * Authentication releases the report; it is then printed from Orders.
 */

function can(req) {
  const a = req.user.screenAccess || { isAdmin: false, screens: [] };
  return (key) => a.isAdmin || a.screens.includes(key);
}

const sampleInclude = [
  {
    model: BillItem,
    attributes: ['id', 'status', 'testId'],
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
const live = (s) => s.status !== 'CANCELLED' && s.BillItem?.status !== 'CANCELLED';

function stageFor(s, needReceive) {
  const lab = stageOf(s, needReceive);
  return histoStage(s, lab === 'HISTO' || lab === 'COMPLETED');
}
function waitingFor(s, needReceive) {
  const lab = stageOf(s, needReceive);
  return ({ COLLECTION: 'Awaiting collection', SAMPLE_SEND: 'To be sent (Sample Send)', BARCODE_RECEIVE: 'Awaiting receipt (sent from another center)' })[lab] || null;
}

const DAY = 86400000;
/** Due date from the receipt / accession time and the TAT in days. */
function dueOf(s) {
  const a = s.histo?.accession || {};
  const start = a.receivedAt || s.receivedAt || s.collectedAt;
  const days = Number(a.tatDays) || 4;
  return start ? new Date(new Date(start).getTime() + days * DAY) : null;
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
  const h = s.histo || {};
  const stage = stageFor(s, needReceive);
  const due = dueOf(s);
  return {
    id: s.id,
    sid: s.barcode,
    accessionNo: h.accessionNo || null,
    billId: bill?.id,
    billNo: bill?.billNo,
    billDate: bill?.createdAt,
    priority: (h.accession?.priority || bill?.priority) === 'URGENT' ? 'URGENT' : 'ROUTINE',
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
    specimen: h.accession?.specimenType ? [h.accession.specimenType, h.accession.site].filter(Boolean).join(' - ') : (specimens.get(t?.id) || t?.sampleType || null),
    collectedAt: s.collectedAt,
    receivedAt: h.accession?.receivedAt || s.receivedAt,
    status: s.status,
    stage,
    stageLabel: STAGE_LABEL[stage],
    waiting: stage === 'WAITING' ? waitingFor(s, needReceive) : null,
    assignedTo: h.assignedTo || null,
    blocks: (h.gross?.blocks || []).length,
    slides: Number(h.microtomy?.slides) || 0,
    stains: h.staining?.stains || [],
    dueAt: stage === 'DONE' ? null : due,
    location: names.get(s.processingLocationId || bill?.locationId) || null,
    revoked: s.Report?.status === 'REVOKED' ? { at: s.Report.revokedAt, reason: s.Report.revokedReason } : null,
    releasedAt: s.status === 'RELEASED' ? s.Report?.releasedAt : null,
    updatedAt: s.updatedAt,
  };
}

const dayRe = /^\d{4}-\d{2}-\d{2}$/;
const IST_MS = 330 * 60000;
const istToday = () => new Date(Date.now() + IST_MS).toISOString().slice(0, 10);
const dayStart = (d) => new Date(new Date(`${d}T00:00:00Z`).getTime() - IST_MS);
const dayEnd = (d) => new Date(dayStart(d).getTime() + DAY);

async function loadAll(req, extraWhere = {}) {
  const { clientId } = req.user;
  const needReceive = await barcodeReceiveRequired(clientId);
  const samples = (await Sample.findAll({
    where: { clientId, isHisto: true, ...sampleLocationWhere(req, 'both'), ...extraWhere },
    include: sampleInclude,
    order: [['createdAt', 'DESC']],
  })).filter(live);
  const specimens = await specimenMap(clientId, samples.map((s) => s.BillItem?.testId).filter(Boolean));
  const names = await locationNames(clientId);
  return { samples, needReceive, specimens, names };
}

// GET /api/histo/cases?stage=PENDING|ALL|DONE|BENCH|<stage>&from=&to=&q=
async function listCases(req, res) {
  const stage = String(req.query.stage || 'PENDING').toUpperCase();
  const from = dayRe.test(String(req.query.from || '')) ? req.query.from : istToday();
  const to = dayRe.test(String(req.query.to || '')) ? req.query.to : from;
  if (to < from) return res.status(400).json({ message: 'The To date is before the From date' });
  const ctx = await loadAll(req, { [Op.or]: [{ status: { [Op.ne]: 'RELEASED' } }, { updatedAt: { [Op.gte]: dayStart(from) } }] });
  let rows = ctx.samples.map((s) => rowOf(s, ctx));
  const releasedIn = (r) => r.releasedAt && new Date(r.releasedAt) >= dayStart(from) && new Date(r.releasedAt) < dayEnd(to);
  if (stage === 'DONE') rows = rows.filter((r) => r.stage === 'DONE' && releasedIn(r));
  else if (stage === 'ALL') rows = rows.filter((r) => r.stage !== 'DONE' || releasedIn(r));
  else if (stage === 'PENDING') rows = rows.filter((r) => r.stage !== 'DONE');
  else if (stage === 'BENCH') rows = rows.filter((r) => BENCH.includes(r.stage));
  else rows = rows.filter((r) => r.stage === stage);
  rows.sort((a, b) => (a.priority === 'URGENT' ? 0 : 1) - (b.priority === 'URGENT' ? 0 : 1) || new Date(a.dueAt || a.billDate) - new Date(b.dueAt || b.billDate));
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) rows = rows.filter((r) => `${r.sid} ${r.accessionNo} ${r.patient} ${r.umr} ${r.billNo} ${r.testName} ${r.specimen}`.toLowerCase().includes(q));
  return res.json(rows);
}

// GET /api/histo/summary - cases at each step (delivered: released today).
async function summary(req, res) {
  const today = istToday();
  const ctx = await loadAll(req, { [Op.or]: [{ status: { [Op.ne]: 'RELEASED' } }, { updatedAt: { [Op.gte]: dayStart(today) } }] });
  const counts = Object.fromEntries(['WAITING', ...STAGES].map((k) => [k, 0]));
  for (const s of ctx.samples) {
    const r = rowOf(s, ctx);
    if (r.stage === 'DONE') { if (r.releasedAt && new Date(r.releasedAt) >= dayStart(today)) counts.DONE += 1; } else counts[r.stage] += 1;
  }
  return res.json(counts);
}

async function findCase(req, id) {
  const s = await Sample.findOne({
    where: { id: Number(id) || 0, clientId: req.user.clientId, isHisto: true, ...sampleLocationWhere(req, 'both') },
    include: sampleInclude,
  });
  return s && live(s) ? s : null;
}

async function detailOf(req, s) {
  const { clientId } = req.user;
  const needReceive = await barcodeReceiveRequired(clientId);
  const specimens = await specimenMap(clientId, [s.BillItem?.testId].filter(Boolean));
  const names = await locationNames(clientId);
  const h = s.histo || {};
  const previous = s.BillItem?.Bill?.Patient?.id ? await Sample.findAll({
    where: { clientId, isHisto: true, status: 'RELEASED', id: { [Op.ne]: s.id } },
    include: [{ model: BillItem, attributes: ['id'], required: true, include: [{ model: TestMaster, attributes: ['testName'] }, { model: Bill, attributes: ['id', 'billNo', 'createdAt'], required: true, where: { patientId: s.BillItem.Bill.Patient.id } }] }],
    order: [['updatedAt', 'DESC']],
    limit: 8,
  }) : [];
  return {
    ...rowOf(s, { needReceive, specimens, names }),
    histo: {
      accessionNo: h.accessionNo || null,
      assignedPathologistId: h.assignedPathologistId || null,
      accession: h.accession || null,
      gross: h.gross || null,
      processing: h.processing || null,
      embedding: h.embedding || null,
      microtomy: h.microtomy || null,
      staining: h.staining || null,
      report: h.report || null,
      images: h.images || [],
      amendments: h.amendments || [],
      reportedAt: h.reportedAt || null,
      reportedBy: h.reportedBy || null,
      verifiedAt: h.verifiedAt || null,
      verifiedBy: h.verifiedBy || null,
      authenticatedAt: h.authenticatedAt || null,
      authenticatedBy: h.authenticatedBy || null,
      history: h.history || [],
    },
    synopticDefaults: DEFAULT_SYNOPTIC,
    previous: previous.map((p) => ({
      id: p.id, billId: p.BillItem.Bill.id, billNo: p.BillItem.Bill.billNo, date: p.BillItem.Bill.createdAt, testName: p.BillItem.TestMaster?.testName,
      accessionNo: p.histo?.accessionNo || null,
    })),
  };
}

// GET /api/histo/cases/:id
async function getCase(req, res) {
  const s = await findCase(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Case not found' });
  return res.json(await detailOf(req, s));
}

async function stageBlock(req, s, stages) {
  const needReceive = await barcodeReceiveRequired(req.user.clientId);
  const stage = stageFor(s, needReceive);
  if (stages.includes(stage)) return { stage };
  if (stage === 'WAITING') return { error: `${waitingFor(s, needReceive) || 'Not collected yet'} - the specimen is not here yet` };
  return { error: `This case is at ${STAGE_LABEL[stage]} now` };
}

const withHistory = (h, action, remarks) => ({ ...h, history: [...(h.history || []), historyEntry(action, getCurrentActor(), remarks)] });
const dateOr = (v, fallback) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d : fallback; };
const istYY = () => String(new Date(Date.now() + IST_MS).getUTCFullYear()).slice(2);

/** The next accession number of the lab: HP-26-000001 (per year). */
async function nextAccessionNo(clientId, transaction) {
  await sequelize.query('SELECT pg_advisory_xact_lock(:k)', { replacements: { k: 88000000 + Number(clientId) }, transaction });
  const prefix = `HP-${istYY()}-`;
  const [[row]] = await sequelize.query(
    'SELECT max(substring("accessionNo" from :start)::int) AS n FROM sample WHERE "clientId" = :clientId AND "accessionNo" LIKE :like AND substring("accessionNo" from :start) ~ \'^[0-9]+$\'',
    { replacements: { clientId, like: `${prefix}%`, start: prefix.length + 1 }, transaction },
  );
  return `${prefix}${String((Number(row?.n) || 0) + 1).padStart(6, '0')}`;
}

function accessionFields(b, before = {}) {
  const pick = (k, n) => (b[k] === undefined ? (before[k] || '') : clip(b[k], n));
  const containers = b.containers === undefined ? before.containers : Math.max(0, Math.min(99, parseInt(b.containers, 10) || 0));
  const tat = b.tatDays === undefined ? before.tatDays : Math.max(1, Math.min(60, parseInt(b.tatDays, 10) || 4));
  return {
    ...before,
    specimenType: pick('specimenType', 60),
    site: pick('site', 80),
    description: pick('description', 200),
    fixation: pick('fixation', 80),
    fixationDuration: pick('fixationDuration', 40),
    containers: containers ?? 1,
    clinicalHistory: pick('clinicalHistory', 500),
    provisionalDiagnosis: pick('provisionalDiagnosis', 200),
    priority: b.priority === undefined ? (before.priority || '') : (b.priority === 'URGENT' ? 'URGENT' : 'ROUTINE'),
    tatDays: tat ?? 4,
    receivedAt: b.receivedAt === undefined ? before.receivedAt : dateOr(b.receivedAt, before.receivedAt || new Date()),
  };
}

// POST /api/histo/cases/:id/accession  { specimenType, site, description, fixation, fixationDuration, containers,
//   clinicalHistory, provisionalDiagnosis, priority, tatDays, receivedAt, assignedTo, action: draft | accession }
async function accession(req, res) {
  const s = await findCase(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Case not found' });
  const st = await stageBlock(req, s, ['ACCESSION', 'GROSSING']);
  if (st.error) return res.status(400).json({ message: st.error });
  const h = s.histo || {};
  const a = accessionFields(req.body, h.accession || {});
  const assignedTo = req.body.assignedTo === undefined ? (h.assignedTo || '') : clip(req.body.assignedTo, 60);
  if (req.body.action !== 'accession' || st.stage === 'GROSSING') {
    await s.update({ histo: withHistory({ ...h, accession: a, assignedTo }, st.stage === 'GROSSING' ? 'Accession details changed' : 'Accession draft saved') });
    return res.json({ message: 'Saved' });
  }
  const missing = [['specimenType', 'Specimen Type'], ['site', 'Specimen Site'], ['description', 'Specimen Description'], ['fixation', 'Fixation Status'], ['clinicalHistory', 'Clinical History']].filter(([k]) => !a[k]).map(([, l]) => l);
  if (missing.length) return res.status(400).json({ message: `Fill in ${missing.join(', ')}` });
  const now = new Date();
  const actor = getCurrentActor();
  const no = await sequelize.transaction(async (transaction) => {
    const accessionNo = h.accessionNo || await nextAccessionNo(req.user.clientId, transaction);
    await s.update({
      accessionNo,
      ...(s.receivedAt ? {} : { receivedAt: a.receivedAt || now, receivedBy: actor }),
      ...(['COLLECTED', 'PENDING_COLLECTION'].includes(s.status) ? { status: 'RECEIVED' } : {}),
      histo: withHistory({ ...h, stage: 'GROSSING', accessionNo, accession: { ...a, receivedAt: a.receivedAt || now, at: now, by: actor }, assignedTo }, `Accessioned as ${accessionNo}`),
    }, { transaction });
    return accessionNo;
  });
  return res.json({ message: `Accessioned as ${no} - now in Grossing`, accessionNo: no });
}

// POST /api/histo/cases/:id/gross  { description, size: { l, w, h }, color, consistency, otherFindings, blocks: [], action: draft | submit }
async function gross(req, res) {
  const s = await findCase(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Case not found' });
  const st = await stageBlock(req, s, ['GROSSING']);
  if (st.error) return res.status(400).json({ message: st.error });
  const h = s.histo || {};
  const b = req.body;
  const size = b.size && typeof b.size === 'object' ? { l: clip(b.size.l, 8), w: clip(b.size.w, 8), h: clip(b.size.h, 8) } : (h.gross?.size || {});
  const g = {
    ...(h.gross || {}),
    description: b.description === undefined ? (h.gross?.description || '') : clip(b.description, 2000),
    size,
    color: b.color === undefined ? (h.gross?.color || '') : clip(b.color, 40),
    consistency: b.consistency === undefined ? (h.gross?.consistency || '') : clip(b.consistency, 40),
    otherFindings: b.otherFindings === undefined ? (h.gross?.otherFindings || '') : clip(b.otherFindings, 500),
    blocks: b.blocks === undefined ? (h.gross?.blocks || []) : cleanBlocks(b.blocks),
  };
  if (b.action !== 'submit') {
    await s.update({ histo: withHistory({ ...h, gross: g }, 'Gross draft saved') });
    return res.json({ message: 'Draft saved' });
  }
  if (!g.description) return res.status(400).json({ message: 'Enter the gross description' });
  if (!g.blocks.length) return res.status(400).json({ message: 'Add at least one block / cassette' });
  const now = new Date();
  const actor = getCurrentActor();
  // Kept on the sample too (the older Grossing fields): pieces and cassettes.
  const pieces = g.blocks.reduce((n, x) => n + (Number(x.pieces) || 0), 0);
  await s.update({
    grossing: { description: g.description, pieces, cassettes: g.blocks.length, sizeWeight: [size.l, size.w, size.h].filter(Boolean).join(' x ') || null, at: now, by: actor },
    histo: withHistory({ ...h, stage: 'PROCESSING', gross: { ...g, at: now, by: actor } }, 'Grossing completed - sent for processing', `${g.blocks.length} block(s)`),
  });
  return res.json({ message: `Grossing completed - ${g.blocks.length} block(s) sent for processing` });
}

const BENCH_KEY = { PROCESSING: 'processing', EMBEDDING: 'embedding', MICROTOMY: 'microtomy', STAINING: 'staining' };
function benchFields(step, d = {}, before = {}) {
  const pick = (k, n) => (d[k] === undefined ? (before[k] ?? '') : clip(d[k], n));
  const out = { ...before, notes: pick('notes', 500) };
  if (step === 'PROCESSING') Object.assign(out, { processor: pick('processor', 40), batch: pick('batch', 40), program: pick('program', 60), start: pick('start', 30), end: pick('end', 30) });
  if (step === 'EMBEDDING') Object.assign(out, { orientation: pick('orientation', 60) });
  if (step === 'MICROTOMY') Object.assign(out, { thickness: pick('thickness', 10), slides: d.slides === undefined ? (before.slides ?? '') : Math.max(0, Math.min(200, parseInt(d.slides, 10) || 0)) });
  if (step === 'STAINING') {
    Object.assign(out, {
      stains: d.stains === undefined ? (before.stains || []) : [...new Set((Array.isArray(d.stains) ? d.stains : []).map((x) => clip(x, 40)).filter(Boolean))].slice(0, 20),
      qc: d.qc === undefined ? !!before.qc : !!d.qc,
    });
  }
  return out;
}
function benchProblem(step, f) {
  if (step === 'PROCESSING' && !f.start) return 'Enter the processing start time';
  if (step === 'MICROTOMY' && !(Number(f.slides) > 0)) return 'Enter the number of slides cut';
  if (step === 'STAINING' && !f.stains.length) return 'Choose the stain(s)';
  if (step === 'STAINING' && !f.qc) return 'Tick Slide QC passed';
  return null;
}

// POST /api/histo/cases/:id/bench  { step: PROCESSING | EMBEDDING | MICROTOMY | STAINING, data: {...}, action: save | complete }
async function bench(req, res) {
  const step = String(req.body.step || '').toUpperCase();
  if (!BENCH.includes(step)) return res.status(400).json({ message: 'Unknown step' });
  const s = await findCase(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Case not found' });
  const st = await stageBlock(req, s, [step]);
  if (st.error) return res.status(400).json({ message: st.error });
  const h = s.histo || {};
  const key = BENCH_KEY[step];
  const f = benchFields(step, req.body.data || {}, h[key] || {});
  if (req.body.action !== 'complete') {
    await s.update({ histo: withHistory({ ...h, [key]: f }, `${STAGE_LABEL[step]} details saved`) });
    return res.json({ message: 'Saved' });
  }
  const problem = benchProblem(step, f);
  if (problem) return res.status(400).json({ message: problem });
  const next = nextOf(step);
  await s.update({ histo: withHistory({ ...h, [key]: { ...f, at: new Date(), by: getCurrentActor() }, stage: next }, `${STAGE_LABEL[step]} completed`, f.notes) });
  return res.json({ message: `${STAGE_LABEL[step]} completed - now at ${STAGE_LABEL[next]}`, stage: next });
}

// POST /api/histo/bench/complete  { step, ids: [], data: {...} } - several cases of a batch at once.
async function benchComplete(req, res) {
  const step = String(req.body.step || '').toUpperCase();
  if (!BENCH.includes(step)) return res.status(400).json({ message: 'Unknown step' });
  const ids = [...new Set((req.body.ids || []).map(Number).filter(Boolean))].slice(0, 100);
  if (!ids.length) return res.status(400).json({ message: 'Tick the cases first' });
  const done = [];
  const failed = [];
  for (const id of ids) {
    const s = await findCase(req, id); // eslint-disable-line no-await-in-loop
    if (!s) { failed.push(`#${id}: not found`); continue; } // eslint-disable-line no-continue
    const st = await stageBlock(req, s, [step]); // eslint-disable-line no-await-in-loop
    const name = s.histo?.accessionNo || s.barcode;
    if (st.error) { failed.push(`${name}: ${st.error}`); continue; } // eslint-disable-line no-continue
    const h = s.histo || {};
    const key = BENCH_KEY[step];
    const f = benchFields(step, req.body.data || {}, h[key] || {});
    const problem = benchProblem(step, f);
    if (problem) { failed.push(`${name}: ${problem}`); continue; } // eslint-disable-line no-continue
    await s.update({ histo: withHistory({ ...h, [key]: { ...f, at: new Date(), by: getCurrentActor() }, stage: nextOf(step) }, `${STAGE_LABEL[step]} completed (batch)`, f.batch || f.notes) }); // eslint-disable-line no-await-in-loop
    done.push(name);
  }
  return res.json({ message: `${done.length} case(s) moved to ${STAGE_LABEL[nextOf(step)]}${failed.length ? `; ${failed.length} not moved` : ''}`, done, failed });
}

/** Report fields from a body (rich text cleaned). */
function reportFields(b, before = {}) {
  const rows = (list, keys, n) => (Array.isArray(list) ? list.slice(0, n).map((x) => Object.fromEntries(keys.map((k) => [k, clip(x?.[k], k === 'value' || k === 'result' ? 200 : 80)]))).filter((x) => x[keys[0]]) : []);
  return {
    ...before,
    microscopic: b.microscopic === undefined ? (before.microscopic || '') : cleanHtml(String(b.microscopic || '').slice(0, 200000)),
    diagnosis: b.diagnosis === undefined ? (before.diagnosis || '') : cleanHtml(String(b.diagnosis || '').slice(0, 50000)),
    synoptic: b.synoptic === undefined ? (before.synoptic || []) : rows(b.synoptic, ['label', 'value'], 40),
    ancillary: b.ancillary === undefined ? (before.ancillary || []) : rows(b.ancillary, ['test', 'result', 'method'], 30),
    comments: b.comments === undefined ? (before.comments || '') : clip(b.comments, 1000),
  };
}
const REPORT_KEYS = ['microscopic', 'diagnosis', 'synoptic', 'ancillary', 'comments'];
const hasReportEdits = (b) => REPORT_KEYS.some((k) => b[k] !== undefined);

// POST /api/histo/cases/:id/report  { microscopic, diagnosis, synoptic, ancillary, comments, action: draft | submit }
async function saveReport(req, res) {
  const s = await findCase(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Case not found' });
  const st = await stageBlock(req, s, ['REVIEW']);
  if (st.error) return res.status(400).json({ message: st.error });
  const h = s.histo || {};
  const r = { ...reportFields(req.body, h.report || {}), savedAt: new Date(), savedBy: getCurrentActor() };
  if (req.body.action !== 'submit') {
    await s.update({ histo: withHistory({ ...h, report: r }, 'Report draft saved') });
    return res.json({ message: 'Draft saved' });
  }
  if (!htmlHasContent(r.diagnosis)) return res.status(400).json({ message: 'Enter the diagnosis' });
  if (!htmlHasContent(r.microscopic)) return res.status(400).json({ message: 'Enter the microscopic description' });
  const now = new Date();
  const actor = getCurrentActor();
  await sequelize.transaction(async (transaction) => {
    await s.update({
      status: 'RESULT_ENTERED', resultEnteredAt: now, resultEnteredBy: actor,
      histo: withHistory({ ...h, report: r, stage: 'VERIFICATION', reportedAt: now, reportedBy: actor }, 'Report submitted for verification'),
    }, { transaction });
    await Report.update({ status: s.Report?.status === 'REVOKED' ? 'REVOKED' : 'PENDING', verifiedAt: null, verifiedBy: null }, { where: { sampleId: s.id }, transaction });
  });
  return res.json({ message: 'Sent for verification' });
}

async function release(req, s, h, action) {
  const due = Number(s.BillItem?.Bill?.dueAmount || 0);
  if (due > 0) return { error: `This bill has ₹${due.toFixed(2)} still due - collect it (Orders > Due Payment) before releasing the report.` };
  const now = new Date();
  const actor = getCurrentActor();
  const accreditation = await accreditationAtRelease(req.user.clientId, s.BillItem?.testId);
  // Open revoke notes are closed by this release.
  const amendments = (h.amendments || []).map((x) => (x.status === 'Open' ? { ...x, status: 'Closed', closedAt: now } : x));
  await sequelize.transaction(async (transaction) => {
    await s.update({ status: 'RELEASED', histo: withHistory({ ...h, amendments, stage: 'DONE', authenticatedAt: now, authenticatedBy: actor }, action) }, { transaction });
    await Report.update({
      status: 'RELEASED', releasedAt: now, releasedByUserId: req.user.type === 'CLIENT_USER' ? req.user.id : null, releasedBy: actor,
      verifiedAt: h.verifiedAt || now, verifiedBy: h.verifiedBy || actor, ...accreditation,
    }, { where: { sampleId: s.id }, transaction });
  });
  if (s.BillItem?.Bill?.id) queueReportReadyIfComplete(s.BillItem.Bill.id).catch(() => {});
  return { ok: true };
}

/** A note of what changed, printed as "Amendment" when a revoked report is released again. */
function withAmendment(h, text) {
  const t = clip(text, 500);
  if (!t) return h;
  return { ...h, amendments: [...(h.amendments || []), { at: new Date(), by: getCurrentActor(), kind: 'Amendment', text: t }] };
}

// POST /api/histo/cases/:id/verify  { report fields?, action: draft | verify | authenticate, amendment? }
async function verify(req, res) {
  const s = await findCase(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Case not found' });
  const action = String(req.body.action || 'verify');
  // A draft is also saved at Authentication (the authenticator corrects the text).
  const st = await stageBlock(req, s, action === 'draft' ? ['VERIFICATION', 'AUTHENTICATION'] : ['VERIFICATION']);
  if (st.error) return res.status(400).json({ message: st.error });
  let h = { ...(s.histo || {}) };
  if (hasReportEdits(req.body)) h.report = { ...reportFields(req.body, h.report || {}), savedAt: new Date(), savedBy: getCurrentActor() };
  if (action === 'draft') {
    await s.update({ histo: withHistory(h, 'Verification draft saved') });
    return res.json({ message: 'Draft saved' });
  }
  if (!htmlHasContent(h.report?.diagnosis)) return res.status(400).json({ message: 'Enter the diagnosis' });
  if (!can(req)('hp-verify')) return res.status(403).json({ message: 'You do not have the Histopathology Verification screen' });
  if (action === 'authenticate' && !can(req)('hp-authenticate')) return res.status(403).json({ message: 'You do not have the Histopathology Authentication screen' });
  const now = new Date();
  const actor = getCurrentActor();
  h = withHistory({ ...h, stage: 'AUTHENTICATION', verifiedAt: now, verifiedBy: actor }, 'Verified');
  await sequelize.transaction(async (transaction) => {
    await s.update({ status: 'VERIFIED', histo: h }, { transaction });
    await Report.update({ ...(s.Report?.status === 'REVOKED' ? {} : { status: 'VERIFIED' }), verifiedAt: now, verifiedBy: actor }, { where: { sampleId: s.id }, transaction });
  });
  if (action === 'authenticate') {
    const r = await release(req, s, withAmendment(s.histo, req.body.amendment), 'Authenticated - report released');
    if (r.error) return res.status(400).json({ message: `Verified. Not released: ${r.error}` });
    return res.json({ message: 'Verified, authenticated and released - print it from Orders' });
  }
  return res.json({ message: 'Verified - sent for Authentication' });
}

// POST /api/histo/cases/:id/authenticate  { report fields?, amendment? }
async function authenticate(req, res) {
  const s = await findCase(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Case not found' });
  const st = await stageBlock(req, s, ['AUTHENTICATION']);
  if (st.error) return res.status(400).json({ message: st.error });
  let h = { ...(s.histo || {}) };
  if (hasReportEdits(req.body)) h.report = { ...reportFields(req.body, h.report || {}), savedAt: new Date(), savedBy: getCurrentActor() };
  const revoked = s.Report?.status === 'REVOKED';
  if (revoked && !clip(req.body.amendment, 500)) return res.status(400).json({ message: 'This report was revoked - write what was amended (printed on the report)' });
  h = withAmendment(h, req.body.amendment);
  const r = await release(req, s, h, revoked ? 'Amended report authenticated - released' : 'Authenticated - report released');
  if (r.error) return res.status(400).json({ message: r.error });
  return res.json({ message: 'Authenticated and released - print it from Orders' });
}

// POST /api/histo/cases/:id/send-back  { to: REVIEW | STAINING | MICROTOMY | GROSSING, reason }
async function sendBack(req, res) {
  const s = await findCase(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Case not found' });
  const st = await stageBlock(req, s, ['VERIFICATION', 'AUTHENTICATION', 'REVIEW', ...BENCH]);
  if (st.error) return res.status(400).json({ message: st.error });
  const to = ['REVIEW', 'STAINING', 'MICROTOMY', 'EMBEDDING', 'PROCESSING', 'GROSSING'].includes(req.body.to) ? req.body.to : 'REVIEW';
  if (stageIndex(to) >= stageIndex(st.stage)) return res.status(400).json({ message: `It is already at or before ${STAGE_LABEL[to]}` });
  const reason = clip(req.body.reason, 300);
  if (!reason) return res.status(400).json({ message: 'Give a reason for sending it back' });
  const h = s.histo || {};
  await sequelize.transaction(async (transaction) => {
    await s.update({
      status: 'RECEIVED',
      histo: withHistory({ ...h, stage: to, verifiedAt: null, verifiedBy: null }, `Sent back to ${STAGE_LABEL[to]}`, reason),
    }, { transaction });
    await Report.update({ status: s.Report?.status === 'REVOKED' ? 'REVOKED' : 'PENDING', verifiedAt: null, verifiedBy: null }, { where: { sampleId: s.id }, transaction });
  });
  return res.json({ message: `Sent back to ${STAGE_LABEL[to]}` });
}

// POST /api/histo/cases/:id/files (multipart "file", kind: gross | slide | document)
async function addFile(req, res) {
  const s = await findCase(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Case not found' });
  if (s.status === 'RELEASED') return res.status(400).json({ message: 'The report is already released' });
  if (!req.file) return res.status(400).json({ message: 'Choose a file' });
  const isImg = /^image\/(png|jpe?g|gif|webp)$/i.test(req.file.mimetype || '');
  const isPdf = /pdf$/i.test(req.file.mimetype || '');
  if (!isImg && !isPdf) return res.status(400).json({ message: 'Only JPG, PNG, GIF, WebP or PDF' });
  const kind = ['gross', 'slide', 'document'].includes(req.body.kind) ? req.body.kind : (isImg ? 'gross' : 'document');
  const h = s.histo || {};
  if ((h.images || []).length >= 20) return res.status(400).json({ message: 'Up to 20 files per case' });
  const url = await saveUpload(req.user.clientId, `histo-${s.id}-${Date.now()}`, req.file);
  const file = { url, kind, name: clip(req.file.originalname, 80), size: req.file.size, isImage: isImg, label: clip(req.body.label, 40), at: new Date(), by: getCurrentActor() };
  await s.update({ histo: withHistory({ ...h, images: [...(h.images || []), file] }, `${kind === 'slide' ? 'Slide image' : kind === 'gross' ? 'Gross image' : 'Document'} added`, file.name) });
  return res.json({ file });
}

// DELETE /api/histo/cases/:id/files  { url }
async function removeFile(req, res) {
  const s = await findCase(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Case not found' });
  if (s.status === 'RELEASED') return res.status(400).json({ message: 'The report is already released' });
  const h = s.histo || {};
  await s.update({ histo: withHistory({ ...h, images: (h.images || []).filter((f) => f.url !== req.body.url) }, 'File removed') });
  return res.json({ message: 'Removed' });
}

// POST /api/histo/images (multipart "image") - a picture inside the report text (rich editor).
async function uploadImage(req, res) {
  if (!req.file) return res.status(400).json({ message: 'Choose an image' });
  if (!/^image\/(png|jpe?g|gif|webp|bmp)$/i.test(req.file.mimetype || '')) return res.status(400).json({ message: 'Only PNG, JPG, GIF or WebP images' });
  const url = await saveUpload(req.user.clientId, `histo-r-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, req.file);
  return res.json({ url });
}

// PUT /api/histo/cases/:id/assign  { pathologistId } (a saved pathologist) or { assignedTo } (a name)
async function assign(req, res) {
  const s = await findCase(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Case not found' });
  const h = s.histo || {};
  let assignedTo = clip(req.body.assignedTo, 60);
  let assignedPathologistId = null;
  if (req.body.pathologistId) {
    const p = await HistoPathologist.findOne({ where: { id: Number(req.body.pathologistId) || 0, clientId: req.user.clientId } });
    if (!p) return res.status(400).json({ message: 'Pathologist not found' });
    assignedTo = p.name;
    assignedPathologistId = p.id;
  }
  await s.update({ histo: withHistory({ ...h, assignedTo, assignedPathologistId }, assignedTo ? `Assigned to ${assignedTo}` : 'Unassigned') });
  return res.json({ message: assignedTo ? `Assigned to ${assignedTo}` : 'Unassigned' });
}

// PUT /api/histo/cases/:id/specimen  { specimenType, site, description, fixation, fixationDuration, provisionalDiagnosis, clinicalHistory }
// The specimen details, editable from the Case Worklist until the report is released.
async function editSpecimen(req, res) {
  const s = await findCase(req, req.params.id);
  if (!s) return res.status(404).json({ message: 'Case not found' });
  if (s.status === 'RELEASED') return res.status(400).json({ message: 'The report is released - the specimen details can no longer be changed' });
  const h = s.histo || {};
  const allowed = ['specimenType', 'site', 'description', 'fixation', 'fixationDuration', 'provisionalDiagnosis', 'clinicalHistory'];
  const body = Object.fromEntries(allowed.filter((k) => req.body[k] !== undefined).map((k) => [k, req.body[k]]));
  const before = h.accession || {};
  const a = accessionFields(body, before);
  const changed = allowed.filter((k) => (a[k] || '') !== (before[k] || ''));
  if (!changed.length) return res.json({ message: 'No changes' });
  await s.update({ histo: withHistory({ ...h, accession: a }, 'Specimen details changed') });
  return res.json({ message: 'Specimen details saved' });
}

/* ---- Pathologists and departments (saved lists) ---- */

const deptJson = (d) => ({ id: d.id, name: d.name, active: d.active });
const pathJson = (p) => ({ id: p.id, name: p.name, qualification: p.qualification, mobile: p.mobile, active: p.active, departmentId: p.departmentId, department: p.HistoDepartment?.name || null });

// GET /api/histo/departments
async function listDepartments(req, res) {
  const rows = await HistoDepartment.findAll({ where: { clientId: req.user.clientId }, order: [['name', 'ASC']] });
  return res.json(rows.map(deptJson));
}

// POST /api/histo/departments { name } · PUT /api/histo/departments/:id { name, active }
async function saveDepartment(req, res) {
  const { clientId } = req.user;
  const name = clip(req.body.name, 80);
  const existing = req.params.id ? await HistoDepartment.findOne({ where: { id: Number(req.params.id) || 0, clientId } }) : null;
  if (req.params.id && !existing) return res.status(404).json({ message: 'Department not found' });
  if (!existing && !name) return res.status(400).json({ message: 'Enter the department name' });
  if (name) {
    const clash = await HistoDepartment.findOne({ where: { clientId, name: { [Op.iLike]: name }, ...(existing ? { id: { [Op.ne]: existing.id } } : {}) } });
    if (clash) return res.status(400).json({ message: `Department ${clash.name} already exists` });
  }
  if (existing) {
    await existing.update({ ...(name ? { name } : {}), ...(req.body.active !== undefined ? { active: !!req.body.active } : {}) });
    return res.json(deptJson(existing));
  }
  return res.status(201).json(deptJson(await HistoDepartment.create({ clientId, name })));
}

// GET /api/histo/pathologists
async function listPathologists(req, res) {
  const rows = await HistoPathologist.findAll({ where: { clientId: req.user.clientId }, include: [HistoDepartment], order: [['name', 'ASC']] });
  return res.json(rows.map(pathJson));
}

// POST /api/histo/pathologists { name, qualification, mobile, departmentId } · PUT /api/histo/pathologists/:id (+ active)
async function savePathologist(req, res) {
  const { clientId } = req.user;
  const existing = req.params.id ? await HistoPathologist.findOne({ where: { id: Number(req.params.id) || 0, clientId } }) : null;
  if (req.params.id && !existing) return res.status(404).json({ message: 'Pathologist not found' });
  const f = {};
  if (req.body.name !== undefined) f.name = clip(req.body.name, 60);
  if (req.body.qualification !== undefined) f.qualification = clip(req.body.qualification, 80) || null;
  if (req.body.mobile !== undefined) {
    f.mobile = clip(req.body.mobile, 20) || null;
    if (f.mobile && !/^[0-9+\-\s]{6,20}$/.test(f.mobile)) return res.status(400).json({ message: 'Enter a valid mobile number' });
  }
  if (req.body.departmentId !== undefined) {
    f.departmentId = Number(req.body.departmentId) || null;
    if (f.departmentId && !(await HistoDepartment.findOne({ where: { id: f.departmentId, clientId } }))) return res.status(400).json({ message: 'Department not found' });
  }
  if (req.body.active !== undefined) f.active = !!req.body.active;
  if ((existing ? f.name === '' : !f.name)) return res.status(400).json({ message: 'Enter the doctor name' });
  if (!existing && !f.departmentId) return res.status(400).json({ message: 'Select the department' });
  const name = f.name || existing?.name;
  const clash = await HistoPathologist.findOne({ where: { clientId, name: { [Op.iLike]: name }, ...(existing ? { id: { [Op.ne]: existing.id } } : {}) } });
  if (clash) return res.status(400).json({ message: `${clash.name} is already in the list` });
  const row = existing ? await existing.update(f) : await HistoPathologist.create({ clientId, ...f });
  await row.reload({ include: [HistoDepartment] });
  return res.status(existing ? 200 : 201).json(pathJson(row));
}

module.exports = {
  listCases, summary, getCase, accession, gross, bench, benchComplete, saveReport, verify, authenticate, sendBack, addFile, removeFile, uploadImage, assign,
  editSpecimen, listDepartments, saveDepartment, listPathologists, savePathologist,
};
