const crypto = require('crypto');
const { Op } = require('sequelize');
const {
  sequelize, Sample, SampleBatch, BillItem, TestMaster, ParameterMaster, Result, Report, Bill, Patient, Client,
  ReferralDoctor, Payor, ClientUser, ClientParameterTrend, ClientTestSpecimen, ClientTestSubHeading, ClientLocation, RadiologyOrder,
} = require('../models');
const { asHtml } = require('../utils/radiology');
const { sampleLocationWhere, barcodeReceiveRequired, workLocationId, processedAt } = require('../utils/location');
const { buildParameterInsight } = require('../utils/trendInsights');
const { resolveNormalRange, printedRangeText } = require('../utils/normalRange');
const { sendEmail, sendWhatsApp } = require('../utils/notify');
const { queueReportReadyIfComplete } = require('../utils/clientNotify');
const { buildReportPdf } = require('../utils/reportPdf');
const { accreditationAtRelease } = require('../utils/accreditation');
const {
  STEP_LABEL, STEP_SCREEN, nextStep, stageOf, workflowFor, needsSend, awaitingReceipt,
} = require('../utils/workflow');

// ---- Test-group workflows (utils/workflow.js) ----
const isWorkflow = (s) => Array.isArray(s.workflowSteps) && s.workflowSteps.length > 0;
const stepName = (step) => STEP_LABEL[step] || 'Completed';

/**
 * Whether this user may do a workflow step: ADMIN, or a role with that step's
 * screen. Collection, Barcode Receive and Result Entry are also allowed from
 * the Laboratory screen, as before.
 */
async function canDoStep(req, step) {
  const { screensForUser } = require('./roleScreen.controller'); // eslint-disable-line global-require
  if (!req.user.screenAccess) req.user.screenAccess = await screensForUser(req.user);
  const { isAdmin, screens } = req.user.screenAccess;
  if (isAdmin) return true;
  const keys = [STEP_SCREEN[step]];
  if (['COLLECTION', 'BARCODE_RECEIVE', 'RESULT_ENTRY'].includes(step)) keys.push('lab');
  return keys.some((k) => screens.includes(k));
}

/** Refuses a workflow action on a sample not at `step` (or a user without its screen). Returns a message or null. */
async function workflowBlock(req, sample, step) {
  if (!isWorkflow(sample)) return null;
  // Processed at another location: it must be sent there first (Sample Send).
  if (step !== 'COLLECTION' && needsSend(sample)) return 'Send this sample to its processing location first (Sample Send)';
  if (!['COLLECTION', 'BARCODE_RECEIVE'].includes(step) && awaitingReceipt(sample)) return 'Receive this sample first (Sample Receiving) - it was sent from the collection center';
  if (sample.currentStep !== step) {
    return `This test is at ${stepName(sample.currentStep)} now, not ${stepName(step)}`;
  }
  if (!(await canDoStep(req, step))) return `You do not have the ${stepName(step)} screen`;
  return null;
}
const { sortParameters, sortResultsByParameter, headingsByParameter } = require('../utils/parameterOrder');
const { getCurrentActor } = require('../utils/auditContext');
const { refreshBatches } = require('./sampleSend.controller');
const { fastingPostLunchConflict } = require('../utils/testType');
const { applyClientRanges } = require('../utils/clientRanges');
const { hiddenKey, hiddenParameterKeys } = require('../utils/hiddenParameters');

const { outsourceInfo } = require('./outsource.controller');
const { isSentOut, IN_HOUSE, SENT_OUT_MESSAGE } = require('../utils/sentOut');

// A client doing result entry sees every universal parameter plus whatever
// parameters it added for itself for that test - never another client's own.
// Also includes parameters *assigned* to the test from elsewhere (see
// TestMaster.AssignedParameters in models/index.js) - merged into
// ParameterMasters by withResolvedRanges below, so result entry shows them
// exactly like the test's own parameters.
// separate: true loads a test's own parameters and a sample's results in their
// own queries instead of joining them all into one: joined, every sample came
// back once per (parameter x assigned parameter x result) combination - 11
// samples took ~9s; separate, ~0.25s with identical data.
function buildSampleIncludes(clientId) {
  const paramWhere = { active: true, [Op.or]: [{ clientId: null }, { clientId }] };
  return [
    {
      model: BillItem,
      include: [
        {
          model: TestMaster,
          include: [
            { model: ParameterMaster, where: paramWhere, required: false, separate: true },
            { model: ParameterMaster, as: 'AssignedParameters', where: paramWhere, required: false, through: { attributes: [] } },
          ],
        },
        // Payor (client) and referring doctor - the worklists filter by them.
        { model: Bill, include: [Patient, { model: Payor, attributes: ['id', 'name'] }, { model: ReferralDoctor, attributes: ['id', 'name', 'mobile'] }] },
      ],
    },
    Report,
    { model: Result, include: [ParameterMaster], separate: true },
  ];
}

// Deliberately NOT eager-loaded via a nested Sequelize `include` anywhere in
// this file - at 3+ levels of nesting (e.g. Sample->BillItem->TestMaster->
// ParameterMaster->ParameterNormalRange), Postgres's 63-byte identifier limit
// truncates the long generated join aliases, and Sequelize then maps the
// truncated columns back onto the wrong/colliding attribute names, silently
// corrupting the nested rows. Fetching ranges with their own flat query and
// attaching them in JS sidesteps that entirely.
// clientId: whose ranges - a clinic that customised a universal parameter
// gets its own copy (and printed text), otherwise the shared rows. See
// utils/clientRanges.js.
async function attachNormalRanges(parameterMasters, clientId) {
  await applyClientRanges(parameterMasters, clientId);
}

/**
 * Overrides every parameter's flat normalRangeLow/High in a sample's JSON
 * with the range resolved for this sample's own patient (age/gender), so
 * callers (result entry UI, isOutOfRange) never need their own age/gender
 * matching logic - they just read normalRangeLow/High as before.
 */
// hidden: this client's removed universal parameters (hiddenParameterKeys) -
// pass it in when resolving many samples so it's fetched only once.
// Merges a sample's test parameters (own + assigned, minus ones this clinic
// removed) into BillItem.TestMaster.ParameterMasters. No database access.
function mergeSampleParameters(sampleJson, hiddenKeys) {
  const testMaster = sampleJson.BillItem?.TestMaster;
  if (!testMaster) return;
  const owned = testMaster.ParameterMasters || [];
  const ownedIds = new Set(owned.map((p) => p.id));
  const assigned = (testMaster.AssignedParameters || []).filter((p) => !ownedIds.has(p.id));
  // A parameter this clinic removed from the test is left out - unless this
  // sample already has a result for it, so nothing entered disappears.
  const withResult = new Set((sampleJson.Results || []).map((r) => r.parameterId));
  testMaster.ParameterMasters = sortParameters([...owned, ...assigned])
    .filter((p) => withResult.has(p.id) || !hiddenKeys.has(hiddenKey(testMaster.id, p.id)));
  delete testMaster.AssignedParameters;
}

// rangesAttached: the caller already ran attachNormalRanges over these
// samples' parameters in one go (listSamples) - skip the per-sample lookup.
async function withResolvedRanges(sampleJson, hidden, { rangesAttached = false } = {}) {
  const patient = sampleJson.BillItem?.Bill?.Patient;
  const age = patient?.age;
  const gender = patient?.gender;
  const ageUnit = patient?.ageUnit;

  if (!rangesAttached) mergeSampleParameters(sampleJson, hidden || await hiddenParameterKeys(sampleJson.clientId));

  const params = sampleJson.BillItem?.TestMaster?.ParameterMasters;
  if (Array.isArray(params) && params.length > 0) {
    if (!rangesAttached) await attachNormalRanges(params, sampleJson.clientId);
    for (const p of params) {
      const resolved = resolveNormalRange(p, age, gender, ageUnit);
      p.normalRangeLow = resolved.normalRangeLow;
      p.normalRangeHigh = resolved.normalRangeHigh;
      // Result entry shows the same gender-wise Normal Range text the report prints.
      p.normalRangeText = printedRangeText(p, gender, resolved);
    }
  }
  return sampleJson;
}

// GET /api/lab/samples?status=PENDING_COLLECTION
async function listSamples(req, res) {
  const { clientId } = req.user;
  const { status } = req.query;
  const wantStage = req.query.stage ? String(req.query.stage) : null; // a workflow step's own screen
  // Not collected yet: the billing location's. Collected: the processing location's.
  const stage = wantStage ? (wantStage === 'COLLECTION' ? 'collection' : 'both') : !status ? 'both' : status === 'PENDING_COLLECTION' ? 'collection' : 'processing';
  // Radiology tests live in the Radiology module, not on the lab screens.
  const where = { clientId, isRadiology: false, ...sampleLocationWhere(req, stage) };
  if (status) where.status = status;
  // Sample Receiving lists only what is processed at the center logged in at - a
  // sample sent from AMEERPET to KUKATPALLY shows at KUKATPALLY, not AMEERPET.
  if (wantStage === 'BARCODE_RECEIVE' && workLocationId(req)) where[Op.and] = [processedAt(workLocationId(req))];

  const needReceive = await barcodeReceiveRequired(clientId);
  let samples = await Sample.findAll({ where, include: buildSampleIncludes(clientId), order: [['createdAt', 'DESC']] });
  if (wantStage) samples = samples.filter((s) => stageOf(s, needReceive) === wantStage && s.BillItem?.status !== 'CANCELLED');
  // Culture tests in the Microbiology culture workflow are worked there, not on the lab screens.
  samples = samples.filter((s) => !['CULTURE', 'HISTO'].includes(stageOf(s, needReceive)));
  const hidden = await hiddenParameterKeys(clientId);
  // Every sample's parameters get their ranges from ONE lookup (a few queries
  // in total), not one lookup per sample - each lookup is a round trip to the
  // database, and a busy lab screen lists hundreds of samples.
  const jsons = samples.map((s) => s.toJSON());
  jsons.forEach((j) => mergeSampleParameters(j, hidden));
  await attachNormalRanges(jsons.flatMap((j) => j.BillItem?.TestMaster?.ParameterMasters || []), clientId);
  const withRanges = await Promise.all(jsons.map((j) => withResolvedRanges(j, hidden, { rangesAttached: true })));
  // canRevoke: released and still inside the revoke window - the lab screen
  // offers Revoke only for these (the server re-checks on revoke anyway).
  for (const s of withRanges) {
    s.canRevoke = !revokeBlockReason(s);
    s.stage = stageOf(s, needReceive); // the step it is at (workflow or original flow)
  }
  // Sample Send: the bunch each sample came in (Sample Receiving searches by it).
  const batchIds = [...new Set(withRanges.map((s) => s.sampleBatchId).filter(Boolean))];
  if (batchIds.length) {
    const sendNo = new Map((await SampleBatch.findAll({ where: { id: batchIds }, attributes: ['id', 'sendNo'], raw: true })).map((b) => [b.id, b.sendNo]));
    for (const s of withRanges) s.sendNo = sendNo.get(s.sampleBatchId) || null;
  }
  // Multi-location labs: where each sample was collected and where it is processed.
  const locations = await ClientLocation.findAll({ where: { clientId }, attributes: ['id', 'name'] });
  if (locations.length > 1) {
    const name = new Map(locations.map((l) => [l.id, l.name]));
    for (const s of withRanges) {
      s.collectionLocationName = name.get(s.locationId) || null;
      s.processingLocationName = name.get(s.processingLocationId || s.locationId) || null;
    }
  }
  // A test sent to another lab needs no collection or result entry here: it
  // appears only once its report is uploaded (as released).
  return res.json(withRanges.filter((s) => !isSentOut(s.BillItem) || ['RELEASED', 'CANCELLED'].includes(s.status)));
}

// GET /api/lab/samples/:id
async function getSample(req, res) {
  const { clientId } = req.user;
  const sample = await Sample.findOne({ where: { id: req.params.id, clientId }, include: buildSampleIncludes(clientId) });
  if (!sample) return res.status(404).json({ message: 'Sample not found' });
  return res.json(await withResolvedRanges(sample.toJSON()));
}

// POST /api/lab/samples/:id/collect
async function collectSample(req, res) {
  const { clientId } = req.user;
  const sample = await Sample.findOne({ where: { id: req.params.id, clientId } });
  if (!sample) return res.status(404).json({ message: 'Sample not found' });
  if (sample.status !== 'PENDING_COLLECTION') {
    return res.status(400).json({ message: `Sample already ${sample.status}` });
  }
  const blocked = await workflowBlock(req, sample, 'COLLECTION');
  if (blocked) return res.status(400).json({ message: blocked });

  await sample.update({
    status: 'COLLECTED', collectedAt: new Date(), collectedBy: getCurrentActor(),
    ...(isWorkflow(sample) ? { currentStep: nextStep(sample.workflowSteps, 'COLLECTION') } : {}),
  });
  return res.json(sample);
}

// POST /api/lab/bills/:billId/collect  { sampleIds: [] }
// Collects the chosen tests of one order together. Fasting and Post Lunch
// samples are drawn at different times, so one call may include either
// (plus any Regular tests) but never both - the other is collected later.
async function collectSamples(req, res) {
  const { clientId } = req.user;
  const ids = [...new Set((req.body.sampleIds || []).map(Number).filter(Boolean))];
  if (ids.length === 0) return res.status(400).json({ message: 'Select at least one test to collect' });

  const samples = await Sample.findAll({
    where: { id: ids, clientId, isRadiology: false },
    include: [{ model: BillItem, where: { billId: req.params.billId }, include: [TestMaster] }],
  });
  if (samples.length !== ids.length) return res.status(404).json({ message: 'Some selected tests were not found on this order' });
  const notPending = samples.filter((s) => s.status !== 'PENDING_COLLECTION');
  if (notPending.length) {
    return res.status(400).json({ message: `Already ${notPending[0].status}: ${notPending.map((s) => s.BillItem.TestMaster?.testName).join(', ')}` });
  }
  const conflict = fastingPostLunchConflict(samples.map((s) => s.BillItem.TestMaster));
  if (conflict) return res.status(400).json({ message: conflict });
  for (const s of samples) {
    const blocked = await workflowBlock(req, s, 'COLLECTION'); // eslint-disable-line no-await-in-loop
    if (blocked) return res.status(400).json({ message: `${s.BillItem.TestMaster?.testName}: ${blocked}` });
  }

  const legacyIds = samples.filter((s) => !isWorkflow(s)).map((s) => s.id);
  if (legacyIds.length) {
    await Sample.update(
      { status: 'COLLECTED', collectedAt: new Date(), collectedBy: getCurrentActor() },
      { where: { id: legacyIds, clientId, status: 'PENDING_COLLECTION' } },
    );
  }
  for (const s of samples.filter(isWorkflow)) {
    await s.update({ status: 'COLLECTED', collectedAt: new Date(), collectedBy: getCurrentActor(), currentStep: nextStep(s.workflowSteps, 'COLLECTION') }); // eslint-disable-line no-await-in-loop
  }
  return res.json({ collected: ids.length });
}

// POST /api/lab/receive  { barcodes?: [..], sampleIds?: [..] }
// Barcode Received: the lab scans in collected samples (a scanner types the
// barcode + Enter). Each one moves COLLECTED -> RECEIVED; anything else is
// reported back (not found, not collected yet, already received ...).
async function receiveSamples(req, res) {
  const { clientId } = req.user;
  const barcodes = [...new Set((req.body.barcodes || []).map((b) => String(b || '').trim()).filter(Boolean))];
  const ids = [...new Set((req.body.sampleIds || []).map(Number).filter(Boolean))];
  if (barcodes.length === 0 && ids.length === 0) return res.status(400).json({ message: 'Scan or enter a barcode, order number or Send No' });

  // Received at the location that processes the test (the center logged in at).
  const where = { clientId, isRadiology: false, ...sampleLocationWhere(req, 'processing'), ...(workLocationId(req) ? { [Op.and]: [processedAt(workLocationId(req))] } : {}) };
  const include = [{ model: BillItem, attributes: ['id', 'status'], include: [{ model: TestMaster, attributes: ['testName'] }, { model: Bill, attributes: ['billNo'], include: [{ model: Patient, attributes: ['name'] }] }] }];
  const or = [];
  if (barcodes.length) or.push({ barcode: barcodes });
  if (ids.length) or.push({ id: ids });
  const samples = await Sample.findAll({ where: { [Op.and]: [where, { [Op.or]: or }] }, include });

  // Sample Receiving also takes a Send No (the whole bunch) or an order number
  // (that order's samples waiting here) for a code that is not a barcode.
  const byCode = new Set(samples.map((x) => x.barcode));
  const expanded = new Set(); // samples found through a Send No / order number
  const codeHits = new Map(); // code -> how many samples it found
  const codeIds = new Map(); // code -> the sample ids it found
  for (const code of barcodes.filter((c) => !byCode.has(c))) {
    // eslint-disable-next-line no-await-in-loop
    const batch = await SampleBatch.findOne({ where: { clientId, sendNo: code.toUpperCase() }, attributes: ['id'] });
    const codeWhere = batch ? { sampleBatchId: batch.id } : { '$BillItem.Bill.billNo$': code };
    // eslint-disable-next-line no-await-in-loop
    const more = await Sample.findAll({ where: { [Op.and]: [where, codeWhere, { id: { [Op.notIn]: samples.map((x) => x.id).concat(0) } }] }, include });
    const waiting = batch ? more : more.filter((x) => !x.receivedAt && x.status !== 'CANCELLED' && x.BillItem?.status !== 'CANCELLED');
    codeHits.set(code, waiting.length);
    codeIds.set(code, waiting.map((x) => x.id));
    waiting.forEach((x) => { expanded.add(x.id); samples.push(x); });
  }

  const now = new Date();
  const actor = getCurrentActor();
  const results = [];
  const toReceive = [];
  const wfReceive = [];
  const arrived = [];
  for (const s of samples) {
    const info = { id: s.id, barcode: s.barcode, testName: s.BillItem?.TestMaster?.testName, billNo: s.BillItem?.Bill?.billNo, patientName: s.BillItem?.Bill?.Patient?.name };
    if (s.BillItem?.status === 'CANCELLED' || s.status === 'CANCELLED') results.push({ ...info, ok: false, message: 'Test was cancelled' });
    else if (needsSend(s)) results.push({ ...info, ok: false, message: 'Not sent yet - the collection center must send it first (Sample Send)' });
    else if (s.receivedAt && !(isWorkflow(s) && s.currentStep === 'BARCODE_RECEIVE')) results.push({ ...info, ok: false, already: true, message: 'Already received' });
    else if (isWorkflow(s) && awaitingReceipt(s) && s.currentStep !== 'BARCODE_RECEIVE') {
      // Sent from a collection center: received here even if its workflow has no receive step (its step stays).
      arrived.push(s); results.push({ ...info, ok: true, message: 'Received' });
    } else if (isWorkflow(s)) {
      // A workflow sample is received only at its Barcode Receive step.
      if (s.currentStep === 'BARCODE_RECEIVE') { wfReceive.push(s); results.push({ ...info, ok: true, message: 'Received' }); } else {
        const done = s.workflowSteps.indexOf(s.currentStep) > s.workflowSteps.indexOf('BARCODE_RECEIVE') || !s.currentStep;
        results.push({ ...info, ok: false, already: done && s.workflowSteps.includes('BARCODE_RECEIVE'), message: s.workflowSteps.includes('BARCODE_RECEIVE') ? (done ? 'Already received' : `At ${stepName(s.currentStep)} first`) : 'Its workflow has no Barcode Receive step' });
      }
    } else if (s.status === 'PENDING_COLLECTION') results.push({ ...info, ok: false, message: 'Not collected yet - collect it first' });
    else if (s.status !== 'COLLECTED') results.push({ ...info, ok: false, already: true, message: 'Already received' });
    else { toReceive.push(s.id); results.push({ ...info, ok: true, message: 'Received' }); }
  }
  if (toReceive.length) {
    await Sample.update({ status: 'RECEIVED', receivedAt: now, receivedBy: actor }, { where: { id: toReceive, clientId, status: 'COLLECTED' } });
  }
  for (const s of wfReceive) {
    await s.update({ status: s.status === 'PENDING_COLLECTION' || s.status === 'COLLECTED' ? 'RECEIVED' : s.status, receivedAt: now, receivedBy: actor, currentStep: nextStep(s.workflowSteps, 'BARCODE_RECEIVE') }); // eslint-disable-line no-await-in-loop
  }
  for (const s of arrived) {
    await s.update({ status: s.status === 'COLLECTED' ? 'RECEIVED' : s.status, receivedAt: now, receivedBy: actor }); // eslint-disable-line no-await-in-loop
  }
  const receivedIds = new Set([...toReceive, ...wfReceive.map((x) => x.id), ...arrived.map((x) => x.id)]);
  await refreshBatches(samples.filter((x) => receivedIds.has(x.id)).map((x) => x.sampleBatchId));
  const found = new Set(samples.map((s) => s.barcode));
  for (const b of barcodes) {
    if (!found.has(b) && !codeHits.get(b)) results.push({ barcode: b, ok: false, message: codeHits.has(b) ? 'Nothing from this Send No / order is waiting here' : 'No sample, order or Send No with this number' });
  }
  // A Send No / order brings its other samples too - leave out the ones already done.
  const shown = results.filter((r) => !(expanded.has(r.id) && r.already));
  for (const [code, idsOf] of codeIds) {
    if (idsOf.length && !shown.some((r) => idsOf.includes(r.id))) shown.push({ barcode: code, ok: false, already: true, message: 'Already received - every sample of this send / order is in' });
  }
  return res.json({ received: receivedIds.size, results: shown });
}

// Parameters are optional at result entry - one left blank has no value to
// print, compare or share, so it is skipped everywhere a result is read back.
function hasValue(r) {
  return r.value != null && r.value.toString().trim() !== '';
}

function isOutOfRange(value, low, high) {
  const v = Number(value);
  if (Number.isNaN(v) || low == null || high == null) return false;
  const l = Number(low);
  const h = Number(high);
  if (Number.isNaN(l) || Number.isNaN(h)) return false;
  return v < l || v > h;
}

// POST /api/lab/samples/:id/results  { results: [{ parameterId, value }], remarks?, remarksBig? }
// Allowed up to and including VERIFIED - editing an already-verified result
// moves the sample back to RESULT_ENTERED, since a value change invalidates
// the earlier verification and it must be re-verified before release.
// remarks (optional free text, printed on the report under "Remarks") is saved
// alongside; omitting it leaves any existing remarks untouched.
async function enterResults(req, res) {
  const { clientId } = req.user;
  const { results = [], remarks, remarksBig } = req.body;
  if (!Array.isArray(results) || (results.length === 0 && remarks === undefined)) {
    return res.status(400).json({ message: 'results array is required' });
  }

  const sample = await Sample.findOne({
    where: { id: req.params.id, clientId },
    include: [Report, { model: BillItem, include: [{ model: Bill, include: [Patient] }] }],
  });
  if (!sample) return res.status(404).json({ message: 'Sample not found' });
  if (isSentOut(sample.BillItem)) return res.status(400).json({ message: SENT_OUT_MESSAGE });
  if (sample.isCulture) return res.status(400).json({ message: 'This is a culture test - its result is entered in Microbiology' });
  if (sample.isHisto) return res.status(400).json({ message: 'This is a histopathology test - it is reported in Histopathology' });
  if (isWorkflow(sample) && ['QUALITY_REVIEW', 'DOCTOR_APPROVAL'].includes(sample.currentStep)) {
    // Corrected by the reviewer before approval: the test stays at its step.
    const blocked = await workflowBlock(req, sample, sample.currentStep);
    if (blocked) return res.status(400).json({ message: blocked });
    await saveSampleResults(sample, clientId, results, { remarks, remarksBig, keepStage: true });
    console.log(`Sample ${sample.id}: results corrected at ${stepName(sample.currentStep)} by ${getCurrentActor()}`);
    return res.json({ message: 'Results corrected' });
  }
  if (isWorkflow(sample)) {
    // Workflow: results are entered at the Result Entry step (and corrected at the review steps above).
    const blocked = await workflowBlock(req, sample, 'RESULT_ENTRY');
    if (blocked) {
      const after = sample.workflowSteps.indexOf(sample.currentStep) > sample.workflowSteps.indexOf('RESULT_ENTRY');
      return res.status(400).json({ message: after ? `${blocked}. Use Send Back to correct results.` : blocked });
    }
    await saveSampleResults(sample, clientId, results, { remarks, remarksBig });
    return res.json({ message: 'Results saved' });
  }
  // A client using the Barcode Received step enters results only once the
  // sample was received at the lab; otherwise straight after collection.
  const requireBarcodeReceive = await barcodeReceiveRequired(clientId);
  const allowed = requireBarcodeReceive
    ? ['RECEIVED', 'RESULT_ENTERED', 'VERIFIED']
    : ['COLLECTED', 'RECEIVED', 'RESULT_ENTERED', 'VERIFIED'];
  if (!allowed.includes(sample.status)) {
    return res.status(400).json({
      message: requireBarcodeReceive && sample.status === 'COLLECTED'
        ? 'Receive this sample first (Sample Receiving), then enter results'
        : 'Sample must be collected before entering results',
    });
  }

  await saveSampleResults(sample, clientId, results, { remarks, remarksBig });
  return res.json({ message: 'Results saved' });
}

/**
 * Saves result values on a sample and moves it to RESULT_ENTERED (its report
 * back to PENDING) - shared by manual result entry and the analyzer interface,
 * so both apply this clinic's normal ranges and abnormal flags the same way.
 * sample must include Report and BillItem > Bill > Patient.
 * results: [{ parameterId, value }]; extraUpdate: more Sample fields to set.
 */
// keepStage: a correction made at Quality Review / Doctor Approval - the values
// change, the test stays at its step (status and verification untouched).
async function saveSampleResults(sample, clientId, results, { remarks, remarksBig, extraUpdate = {}, keepStage = false } = {}) {
  const patient = sample.BillItem?.Bill?.Patient;

  // All parameters, their ranges and the existing results in a handful of
  // queries - not ~10 per parameter (a 20-parameter test was ~200 sequential
  // round trips to the database, minutes on a slow link) - then everything
  // written in one transaction.
  const ids = [...new Set(results.map((r) => Number(r.parameterId)).filter(Boolean))];
  const parameters = ids.length ? await ParameterMaster.findAll({ where: { id: ids, clientId } }) : [];
  await attachNormalRanges(parameters, clientId); // this clinic's ranges decide the abnormal flag
  const paramById = new Map(parameters.map((p) => [p.id, p]));
  const existing = ids.length ? await Result.findAll({ where: { sampleId: sample.id, parameterId: ids } }) : [];
  const existingByParam = new Map(existing.map((r) => [r.parameterId, r]));

  await sequelize.transaction(async (transaction) => {
    const toCreate = [];
    for (const r of results) {
      const parameter = paramById.get(Number(r.parameterId));
      if (!parameter) continue;
      const range = resolveNormalRange(parameter, patient?.age, patient?.gender, patient?.ageUnit);
      const isAbnormal = isOutOfRange(r.value, range.normalRangeLow, range.normalRangeHigh);
      const record = existingByParam.get(parameter.id);
      if (!record) {
        toCreate.push({ sampleId: sample.id, parameterId: parameter.id, value: r.value, isAbnormal });
        existingByParam.set(parameter.id, { value: r.value }); // a repeated parameterId in one request isn't created twice
      } else if (record.update && record.value !== r.value) {
        await record.update({ value: r.value, isAbnormal }, { transaction }); // eslint-disable-line no-await-in-loop
      }
    }
    if (toCreate.length) await Result.bulkCreate(toCreate, { transaction });

    const update = keepStage ? { ...extraUpdate } : { ...extraUpdate, status: 'RESULT_ENTERED', resultEnteredAt: new Date(), resultEnteredBy: getCurrentActor() };
    if (remarks !== undefined) {
      update.remarks = remarks?.toString().trim() || null;
      update.remarksBig = !!remarksBig;
    }
    await sample.update(update, { transaction });
    if (!keepStage && sample.Report.status !== 'PENDING') {
      await sample.Report.update({ status: 'PENDING', verifiedAt: null }, { transaction });
    }
  });
}

// POST /api/lab/samples/:id/verify
async function verifySample(req, res) {
  const { clientId } = req.user;
  const sample = await Sample.findOne({ where: { id: req.params.id, clientId }, include: [Report] });
  if (!sample) return res.status(404).json({ message: 'Sample not found' });
  if (sample.isCulture) return res.status(400).json({ message: 'This is a culture test - it is verified in Microbiology' });
  if (sample.isHisto) return res.status(400).json({ message: 'This is a histopathology test - it is verified in Histopathology' });
  if (sample.status !== 'RESULT_ENTERED') {
    return res.status(400).json({ message: 'Results must be entered before verification' });
  }
  if (isWorkflow(sample)) {
    // At Result Entry this submits the results to the next step; at Quality Review it approves them.
    const step = sample.currentStep;
    if (step !== 'RESULT_ENTRY' && step !== 'QUALITY_REVIEW') {
      return res.status(400).json({ message: `This test is at ${stepName(step)} now` });
    }
    const blocked = await workflowBlock(req, sample, step);
    if (blocked) return res.status(400).json({ message: blocked });
    const next = nextStep(sample.workflowSteps, step);
    if (next === 'QUALITY_REVIEW') {
      await sample.update({ currentStep: next });
      return res.json({ message: 'Sent to Quality Review', currentStep: next });
    }
    await sample.update({ status: 'VERIFIED', currentStep: next });
    await sample.Report.update({ status: 'VERIFIED', verifiedAt: new Date(), verifiedBy: getCurrentActor() });
    return res.json({ message: step === 'QUALITY_REVIEW' ? 'Quality Review done - sent to Doctor Approval' : 'Sent to Doctor Approval', currentStep: next });
  }

  await sample.update({ status: 'VERIFIED' });
  await sample.Report.update({ status: 'VERIFIED', verifiedAt: new Date(), verifiedBy: getCurrentActor() });
  return res.json({ message: 'Sample verified' });
}

// POST /api/lab/samples/:id/release
async function releaseSample(req, res) {
  const { clientId } = req.user;
  const sample = await Sample.findOne({
    where: { id: req.params.id, clientId },
    include: [Report, { model: BillItem, include: [Bill] }],
  });
  if (!sample) return res.status(404).json({ message: 'Sample not found' });
  if (sample.isCulture) return res.status(400).json({ message: 'This is a culture test - it is authenticated and released in Microbiology' });
  if (sample.isHisto) return res.status(400).json({ message: 'This is a histopathology test - it is authenticated and released in Histopathology' });
  if (isWorkflow(sample)) {
    const blocked = await workflowBlock(req, sample, 'DOCTOR_APPROVAL');
    if (blocked) return res.status(400).json({ message: blocked });
  }
  if (sample.status !== 'VERIFIED') {
    return res.status(400).json({ message: 'Sample must be verified before release' });
  }
  const dueAmount = Number(sample.BillItem?.Bill?.dueAmount || 0);
  if (dueAmount > 0) {
    return res.status(400).json({
      message: `This bill has ₹${dueAmount.toFixed(2)} still due - collect it (Orders > Due Payment) before releasing the report.`,
    });
  }

  await sample.update({ status: 'RELEASED', ...(isWorkflow(sample) ? { currentStep: null } : {}) });
  // The accreditation logo (NABL etc.) valid today is fixed on this report now.
  const accreditation = await accreditationAtRelease(clientId, sample.BillItem?.testId);
  await sample.Report.update({
    status: 'RELEASED', releasedAt: new Date(), releasedByUserId: req.user.id, releasedBy: getCurrentActor(), ...accreditation,
  });
  // "Report ready" WhatsApp/SMS/email once every test on the bill is released.
  if (sample.BillItem?.billId) queueReportReadyIfComplete(sample.BillItem.billId).catch(() => {});
  return res.json({ message: 'Report released' });
}

// PUT /api/lab/samples/:id/revoke  Body: { reason }
// Undoes a release (e.g. a mistake was found after the fact) - the report is
// never deleted, just stamped as revoked, and the sample rolls back to
// VERIFIED so results can be corrected and it can go through release again.
async function revokeReport(req, res) {
  const { clientId } = req.user;
  const { reason } = req.body;
  if (!reason?.trim()) return res.status(400).json({ message: 'A reason is required to revoke a released report' });

  const sample = await Sample.findOne({ where: { id: req.params.id, clientId }, include: [Report, BillItem] });
  if (!sample) return res.status(404).json({ message: 'Sample not found' });
  const blocked = revokeBlockReason(sample);
  if (blocked) return res.status(400).json({ message: blocked });

  await sample.update({ status: 'VERIFIED', ...(isWorkflow(sample) ? { currentStep: 'DOCTOR_APPROVAL' } : {}), ...cultureRevoked(sample, reason.trim()) });
  await sample.Report.update({ status: 'REVOKED', revokedAt: new Date(), revokedReason: reason.trim(), revokedBy: getCurrentActor() });
  return res.json({ message: 'Report revoked' });
}

// A revoked culture report goes back to Microbiology > Authentication.
function cultureRevoked(sample, reason) {
  if (sample.isHisto) {
    // A revoked histopathology report goes back to Authentication, kept as an amendment.
    const h = sample.histo || {};
    const entry = { at: new Date(), by: getCurrentActor(), action: 'Report revoked', remarks: reason };
    return { histo: { ...h, stage: 'AUTHENTICATION', authenticatedAt: null, authenticatedBy: null, amendments: [...(h.amendments || []), { at: entry.at, by: entry.by, kind: 'Revoked', text: reason, status: 'Open' }], history: [...(h.history || []), entry] } };
  }
  if (!sample.isCulture) return {};
  const c = sample.culture || {};
  return { culture: { ...c, stage: 'AUTHENTICATION', authenticatedAt: null, authenticatedBy: null, history: [...(c.history || []), { at: new Date(), by: getCurrentActor(), action: 'Report revoked', remarks: reason }] } };
}

// A released report can be revoked for this many days after its release -
// after that the result is final and Revoke is no longer offered.
const REVOKE_WINDOW_DAYS = 5;

function revokeBlockReason(sample, testName = 'This test') {
  if (sample.status !== 'RELEASED') return `${testName}: only a released report can be revoked`;
  if (isSentOut(sample.BillItem)) return `${testName}: reported by an outside lab - delete its report from Orders > Send Out`;
  const releasedAt = sample.Report?.releasedAt;
  if (releasedAt && Date.now() - new Date(releasedAt).getTime() > REVOKE_WINDOW_DAYS * 24 * 60 * 60 * 1000) {
    return `${testName}: can only be revoked within ${REVOKE_WINDOW_DAYS} days of release`;
  }
  return null;
}

// PUT /api/lab/bills/:billId/revoke  { sampleIds: [], reason }
// Revokes the chosen released tests of one order together, with one reason.
// All-or-nothing: if any chosen test can't be revoked, none are.
async function revokeReports(req, res) {
  const { clientId } = req.user;
  const reason = req.body.reason?.trim();
  if (!reason) return res.status(400).json({ message: 'A reason is required to revoke a released report' });
  const ids = [...new Set((req.body.sampleIds || []).map(Number).filter(Boolean))];
  if (ids.length === 0) return res.status(400).json({ message: 'Select at least one test to revoke' });

  const samples = await Sample.findAll({
    where: { id: ids, clientId },
    include: [Report, { model: BillItem, where: { billId: req.params.billId }, include: [TestMaster] }],
  });
  if (samples.length !== ids.length) return res.status(404).json({ message: 'Some selected tests were not found on this order' });
  for (const s of samples) {
    const blocked = revokeBlockReason(s, s.BillItem.TestMaster?.testName);
    if (blocked) return res.status(400).json({ message: blocked });
  }

  const actor = getCurrentActor();
  await sequelize.transaction(async (transaction) => {
    for (const s of samples) {
      await s.update({ status: 'VERIFIED', ...(isWorkflow(s) ? { currentStep: 'DOCTOR_APPROVAL' } : {}), ...cultureRevoked(s, reason) }, { transaction });
      await s.Report.update({ status: 'REVOKED', revokedAt: new Date(), revokedReason: reason, revokedBy: actor }, { transaction });
    }
  });
  return res.json({ revoked: samples.length });
}

// GET /api/lab/bills/:billId/report
// A single consolidated report covering every RELEASED test on this bill -
// a patient with several tests on one visit gets one combined report, and
// tests not yet released simply aren't included until they are.
// GET /api/report-view/bills/:billId/provisional?ids=1,2
// The chosen tests as entered so far, in the report's layout, marked provisional.
async function getProvisionalReport(req, res) {
  const { clientId } = req.user;
  const bill = await Bill.findOne({ where: { id: req.params.billId, clientId }, include: [Patient, Client, ReferralDoctor, Payor] });
  if (!bill) return res.status(404).json({ message: 'Bill not found' });
  const ids = String(req.query.ids || '').split(',').map(Number).filter(Boolean);
  if (!ids.length) return res.status(400).json({ message: 'Choose the tests to preview' });
  const report = await buildBillReport(bill, { provisionalIds: ids });
  if (!report) return res.status(404).json({ message: 'Nothing to preview for these tests' });
  return res.json({ ...report, provisional: true, accreditations: [] });
}

async function getBillReport(req, res) {
  const { clientId } = req.user;
  const bill = await Bill.findOne({ where: { id: req.params.billId, clientId }, include: [Patient, Client, ReferralDoctor, Payor] });
  if (!bill) return res.status(404).json({ message: 'Bill not found' });
  // Tests sent to outside labs print as those labs' uploaded reports - on
  // their own when nothing was tested here, else beside the in-house report.
  const [report, outsource] = await Promise.all([buildBillReport(bill), outsourceInfo(bill)]);
  if (!report && outsource?.reports.length) return res.json({ outsource });
  if (!report) return res.status(404).json({ message: 'No released reports for this bill yet' });
  // The QR code printed on the report links to /r/<reportToken>.
  if (!bill.reportToken) await bill.update({ reportToken: crypto.randomBytes(16).toString('hex') });
  return res.json({ ...report, reportToken: bill.reportToken, outsourced: outsource });
}

// GET /api/public/reports/:token - no login: what the QR code on a printed
// report opens. Same released report as the lab sees (nothing unreleased or
// revoked); the token is 32 random hex characters, so it can't be guessed.
async function getPublicReport(req, res) {
  const token = String(req.params.token || '');
  if (!/^[a-f0-9]{32}$/.test(token)) return res.status(404).json({ message: 'Report not found' });
  const bill = await Bill.findOne({ where: { reportToken: token }, include: [Patient, Client, ReferralDoctor, Payor] });
  const report = bill && await buildBillReport(bill);
  if (!report) return res.status(404).json({ message: 'Report not found' });
  return res.json({ ...report, reportToken: token, isPublic: true });
}

// GET /api/public/orders/:token - no login: what the QR code on the bill
// receipt opens. Only that one order (the bill whose 32-hex random token it
// is): its tests and whether each report is ready. Ready (released) ones are
// viewed / printed from /r/<token>, which shows released tests only.
async function getPublicOrder(req, res) {
  const token = String(req.params.token || '');
  if (!/^[a-f0-9]{32}$/.test(token)) return res.status(404).json({ message: 'Order not found' });
  const bill = await Bill.findOne({
    where: { reportToken: token },
    include: [
      Patient, Client,
      { model: BillItem, include: [{ model: TestMaster, attributes: ['testName'] }, { model: Sample, attributes: ['id', 'status'], include: [{ model: Report, attributes: ['status'] }] }] },
    ],
  });
  if (!bill) return res.status(404).json({ message: 'Order not found' });
  const tests = (bill.BillItems || [])
    .filter((i) => i.status !== 'CANCELLED')
    .sort((a, b) => a.id - b.id)
    .map((i) => {
      const released = i.Sample?.Report?.status === 'RELEASED';
      // An outside lab's report is printed at the front desk - it isn't on the online report.
      if (isSentOut(i)) return { name: i.TestMaster?.testName || 'Test', status: i.outsourceReportId ? 'AT_LAB' : 'IN_PROGRESS' };
      const collected = i.Sample && !['PENDING_COLLECTION'].includes(i.Sample.status);
      return { name: i.TestMaster?.testName || 'Test', status: released ? 'READY' : (collected ? 'IN_PROGRESS' : 'PENDING') };
    });
  const p = bill.Patient || {};
  const c = bill.Client || {};
  return res.json({
    lab: { name: c.brandingName || c.clientName, mobile: c.brandingMobile || c.mobile || null, logoUrl: c.reportLogoPath || null },
    billNo: bill.billNo,
    billDate: bill.walkInDate || bill.createdAt,
    patient: { name: p.name, umr: p.umr, age: p.age, ageUnit: p.ageUnit, gender: p.gender },
    tests,
    readyCount: tests.filter((t) => t.status === 'READY').length,
  });
}

// GET /api/public/reports/:token/pdf - the same report (released tests only)
// as a PDF, for the WhatsApp/email attachment and the Download PDF button.
// Same rule as above: only the exact random token opens it, no login.
async function getPublicReportPdf(req, res) {
  const token = String(req.params.token || '');
  if (!/^[a-f0-9]{32}$/.test(token)) return res.status(404).json({ message: 'Report not found' });
  const bill = await Bill.findOne({ where: { reportToken: token }, include: [Patient, Client, ReferralDoctor, Payor] });
  const report = bill && await buildBillReport(bill);
  if (!report) return res.status(404).json({ message: 'Report not found' });
  const pdf = await buildReportPdf(report);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="Report-${String(report.bill.billNo).replace(/[^\w.-]+/g, '_')}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  return res.send(pdf);
}

/** The released report for one bill (null when nothing is released yet). */
/**
 * The report data for a bill: its released tests - or, with provisionalIds,
 * those tests as entered so far (not released yet) for a provisional preview.
 */
async function buildBillReport(bill, { provisionalIds = null } = {}) {
  const { clientId } = bill;
  // A sent-out test's report is the uploaded file (outsource.controller.js),
  // not built from results - so it isn't on this report, QR page or WhatsApp/email copy.
  const samples = await Sample.findAll({
    where: { clientId },
    include: [
      { model: BillItem, where: { billId: bill.id, ...IN_HOUSE }, include: [TestMaster] },
      { model: Report, include: [{ model: ClientUser, as: 'ReleasedByUser', attributes: ['name', 'username', 'designation', 'qualification', 'signaturePath', 'signatureName'] }] },
      { model: Result, include: [ParameterMaster] },
    ],
  });
  const releasedSamples = provisionalIds
    ? samples.filter((s) => provisionalIds.includes(s.id) && s.status !== 'CANCELLED' && s.BillItem?.status !== 'CANCELLED')
    : samples.filter((s) => s.status === 'RELEASED');
  if (releasedSamples.length === 0) return null;
  // Radiology exams: their report text (Findings / Impression) from the Radiology module.
  const radIds = releasedSamples.filter((s) => s.isRadiology).map((s) => s.id);
  const radBySample = new Map(radIds.length ? (await RadiologyOrder.findAll({ where: { clientId, sampleId: radIds } })).map((o) => [o.sampleId, o]) : []);
  // This client's own specimen per test, where it set one (else Chief Admin's sample type).
  const specimenByTestId = new Map((await ClientTestSpecimen.findAll({
    where: { clientId: bill.clientId, testId: [...new Set(releasedSamples.map((s) => s.BillItem.TestMaster.id))] },
    attributes: ['testId', 'sampleType'],
  })).map((r) => [r.testId, r.sampleType]));
  // This client's own sub headings inside those tests (e.g. "Differential Count" in a CBC).
  const subHeadings = await ClientTestSubHeading.findAll({
    where: { clientId, testId: [...new Set(releasedSamples.map((s) => s.BillItem.TestMaster.id))] }, raw: true,
  });

  const age = bill.Patient?.age;
  const gender = bill.Patient?.gender;
  const ageUnit = bill.Patient?.ageUnit;
  await attachNormalRanges(releasedSamples.flatMap((s) => s.Results.map((r) => r.ParameterMaster)), clientId);

  // A signature for a set of released tests: whoever released the most recent
  // of them represents it. Only a user who has actually set up a signature
  // (via Report Branding) shows one; otherwise none is printed.
  const signatureFor = (list) => {
    const latest = [...list].sort((a, b) => new Date(b.Report.releasedAt) - new Date(a.Report.releasedAt))[0];
    const user = latest?.Report?.ReleasedByUser;
    return user?.signaturePath
      ? { name: user.signatureName || user.name || user.username, designation: user.designation, qualification: user.qualification, signatureUrl: user.signaturePath }
      : null;
  };
  const doctor = signatureFor(releasedSamples);
  // Histopathology co-doctors (chosen at authentication) sign beside the authenticating doctor.
  const coIds = [...new Set(releasedSamples.map((s) => (s.isHisto && s.histo?.coDoctorId) || null).filter(Boolean))];
  const coById = new Map(coIds.length ? (await ClientUser.findAll({ where: { id: coIds, clientId: bill.clientId }, attributes: ['id', 'name', 'username', 'designation', 'qualification', 'signaturePath', 'signatureName'] }))
    .map((u) => [u.id, { name: u.signatureName || u.name || u.username, designation: u.designation, qualification: u.qualification, signatureUrl: u.signaturePath || null }]) : []);
  const coDoctorFor = (list, main) => {
    const s = list.find((x) => x.isHisto && coById.has(x.histo?.coDoctorId) && x.histo.coDoctorId !== x.Report?.releasedByUserId);
    const co = s ? coById.get(s.histo.coDoctorId) : null;
    return co && co.name !== main?.name ? co : null;
  };

  const radiologyJson = (s) => {
    const o = radBySample.get(s.id);
    if (!s.isRadiology || !o) return null;
    return { modality: o.modality, findings: asHtml(o.report?.findings), impression: asHtml(o.report?.impression) };
  };
  // Above which printed row each of the test's sub headings goes (free-text blocks print below the table).
  const headingsFor = (s) => headingsByParameter(
    sortResultsByParameter(s.Results.filter((r) => hasValue(r) && !r.ParameterMaster.isInterpretation)).map((r) => r.ParameterMaster),
    subHeadings.filter((h) => h.testId === s.BillItem.TestMaster.id),
  );

  const testJson = (s, headings = headingsFor(s)) => ({
    radiology: radiologyJson(s),
    culture: cultureReportJson(s),
    histo: histoReportJson(s),
    testName: s.BillItem.TestMaster.testName,
    testCode: s.BillItem.TestMaster.testCode,
    // This client's own specimen if it set one, else Chief Admin's - printed in bold under the test's results.
    sampleType: s.isRadiology ? null : (specimenByTestId.get(s.BillItem.TestMaster.id) || s.BillItem.TestMaster.sampleType || null),
    interpretation: s.isRadiology || s.isCulture || s.isHisto ? null : s.BillItem.TestMaster.interpretation,
    barcode: s.barcode,
    collectedAt: s.collectedAt,
    releasedAt: s.Report.releasedAt,
    // Histopathology cases print these inside their own section (histo).
    accessionNo: s.isHisto ? null : (s.accessionNo || null),
    grossing: !s.isHisto && s.grossing?.description ? { description: s.grossing.description, pieces: s.grossing.pieces, cassettes: s.grossing.cassettes, sizeWeight: s.grossing.sizeWeight } : null,
    // Fixed at release: the accreditation logo this test was approved under (or none).
    accreditationLogoName: s.Report.accreditationLogoName || null,
    accreditationLogoPath: s.Report.accreditationLogoPath || null,
    remarks: s.remarks || null,
    remarksBig: s.remarksBig,
    // Signature of whoever released this test - used when the report is printed test-wise (one test per page).
    doctor: signatureFor([s]),
    coDoctor: coDoctorFor([s], signatureFor([s])),
    compactSign: !!s.isHisto,
    parameters: sortResultsByParameter(s.Results.filter(hasValue)).map((r) => {
      const range = resolveNormalRange(r.ParameterMaster, age, gender, ageUnit);
      return {
        parameterCode: r.ParameterMaster.parameterCode,
        parameterName: r.ParameterMaster.parameterName,
        subHeadings: headings.get(r.ParameterMaster.id) || [], // printed just above this row
        value: r.value,
        unit: r.ParameterMaster.unit,
        method: r.ParameterMaster.method || null, // testing method (this clinic's own label if set), printed under the parameter name
        normalRangeLow: range.normalRangeLow,
        normalRangeHigh: range.normalRangeHigh,
        normalRangeText: printedRangeText(r.ParameterMaster, gender, range), // the matching age/gender row's text (or the parameter's), printed instead of low - high when set
        isAbnormal: r.isAbnormal,
        isInterpretation: r.ParameterMaster.isInterpretation,
      };
    }),
  });

  // The report is printed group by group (each group on its own page(s), its
  // name above its tests, its own signature after them) - see
  // groupReportSamples for the order.
  const groups = groupReportSamples(releasedSamples).map((g) => ({
    name: g.name,
    tests: g.samples.map((s) => testJson(s)),
    doctor: signatureFor(g.samples),
    coDoctor: coDoctorFor(g.samples, signatureFor(g.samples)),
    compactSign: g.samples.every((s) => s.isHisto),
  }));

  return {
    groups,
    doctor,
    // Print the QR code on the report only when Chief Admin enabled it for this client.
    showQr: !!bill.Client?.reportQrEnabled,
    bill: {
      id: bill.id, billNo: bill.billNo, createdAt: bill.createdAt, walkInDate: bill.walkInDate,
      referredDoctor: bill.ReferralDoctor?.name || null,
      payor: bill.Payor?.name || null,
    },
    patient: bill.Patient,
    // Branding details (set from Report Branding) shown on the report -
    // separate from clientName/address/mobile/email Chief Admin set at
    // client creation, falling back to those until this client sets its own.
    client: {
      clientName: bill.Client.brandingName || bill.Client.clientName,
      address: bill.Client.brandingAddress || bill.Client.address,
      mobile: bill.Client.brandingMobile || bill.Client.mobile,
      email: bill.Client.brandingEmail || bill.Client.email,
      logoUrl: bill.Client.reportLogoPath,
      letterheadUrl: bill.Client.reportLetterheadPath,
      letterheadTopMm: bill.Client.reportTopMarginMm,
      letterheadBottomMm: bill.Client.reportBottomMarginMm,
    },
    // Same tests, flat in group order - kept for anything reading the old shape.
    tests: groups.flatMap((g) => g.tests),
    // The accreditation logos the released tests were approved under (one each).
    accreditations: [...new Map(groups.flatMap((g) => g.tests)
      .filter((t) => t.accreditationLogoPath)
      .map((t) => [t.accreditationLogoPath, { name: t.accreditationLogoName, logoUrl: t.accreditationLogoPath }])).values()],
  };
}

/**
 * A culture test on the report: growth, organisms with their antibiotic
 * sensitivity (only the antibiotics ticked to report), remarks and who
 * prepared / verified / authenticated it. null for any other test.
 */
function cultureReportJson(s) {
  if (!s.isCulture || !s.culture) return null;
  const c = s.culture;
  const plain = (by) => String(by || '').replace(/\s*\([^)]*\)\s*$/, '') || null;
  const organisms = c.growth === 'NO_GROWTH' ? [] : (c.organisms || []).filter((o) => o.name).map((o) => ({
    name: o.name,
    colonyCount: o.colonyCount || null,
    unit: o.unit || null,
    method: o.method || null,
    remarks: o.remarks || null,
    astMethod: o.ast?.method || null,
    astStandard: o.ast?.standard || null,
    ast: (o.ast?.rows || []).filter((r) => r.report !== false && r.antibiotic && (r.interp || r.zone || r.mic)).map((r) => ({
      antibiotic: r.antibiotic, code: r.code || null, disc: r.disc || null, zone: r.zone || null, mic: r.mic || null, interp: r.interp || null, comment: r.comment || null,
    })),
  }));
  return {
    growth: c.growth || null,
    growthLabel: ({ NO_GROWTH: 'No Growth', SIGNIFICANT: 'Significant Growth', MIXED: 'Mixed Growth' })[c.growth] || null,
    growthType: c.growthType || null,
    noGrowthText: c.growth === 'NO_GROWTH' ? (c.noGrowthText || null) : null,
    media: (c.processing?.media || []).join(', ') || null,
    incubation: [c.incubation?.temperature, c.incubation?.period, c.incubation?.atmosphere].filter(Boolean).join(', ') || null,
    organisms,
    interpretation: c.interpretation || null,
    comment: c.comment || null,
    critical: c.critical || null,
    images: (c.images || []).slice(0, 2),
    preparedBy: plain(c.enteredBy),
    verifiedBy: plain(c.verifiedBy),
    authenticatedBy: plain(c.authenticatedBy),
  };
}

/**
 * A histopathology case on the report: specimen, clinical history, gross,
 * microscopic description, diagnosis, synoptic checklist, ancillary tests,
 * comments and amendments, and who reported / verified / authenticated it.
 */
function histoReportJson(s) {
  if (!s.isHisto || !s.histo) return null;
  const h = s.histo;
  const a = h.accession || {};
  const g = h.gross || {};
  const r = h.report || {};
  const plain = (by) => String(by || '').replace(/\s*\([^)]*\)\s*$/, '') || null;
  const size = [g.size?.l, g.size?.w, g.size?.h].filter((x) => x !== '' && x != null);
  return {
    accessionNo: h.accessionNo || s.accessionNo || null,
    specimenType: a.specimenType || null,
    site: a.site || null,
    description: a.description || null,
    fixation: [a.fixation, a.fixationDuration].filter(Boolean).join(', ') || null,
    clinicalHistory: a.clinicalHistory || null,
    provisionalDiagnosis: a.provisionalDiagnosis || null,
    gross: g.description ? {
      description: g.description,
      size: size.length ? `${size.join(' x ')} cm` : null,
      color: g.color || null,
      consistency: g.consistency || null,
      otherFindings: g.otherFindings || null,
      blocks: (g.blocks || []).map((b) => ({ id: b.id, tissue: b.tissue || null, pieces: b.pieces })),
    } : null,
    stains: (h.staining?.stains || []).join(', ') || null,
    microscopic: asHtml(r.microscopic) || null,
    diagnosis: asHtml(r.diagnosis) || null,
    synoptic: (r.synoptic || []).filter((x) => x.label && x.value),
    ancillary: (r.ancillary || []).filter((x) => x.test && x.result),
    comments: r.comments || null,
    amendments: (h.amendments || []).filter((x) => x.kind === 'Amendment' && x.text).map((x) => ({ at: x.at, text: x.text })),
    images: (h.images || []).filter((f) => f?.isImage && f.kind === 'slide').slice(0, 2).map((f) => f.url),
    reportedBy: plain(h.reportedBy),
    verifiedBy: plain(h.verifiedBy),
    authenticatedBy: plain(h.authenticatedBy),
  };
}

// Report group order: Haematology first, Biochemistry next, then any other
// service group alphabetically, and tests with no group last. Group names are
// free-ish text (e.g. "Hae", "Hematology", "BIO", "Clinical Biochemistry"),
// so the first two are recognised by spelling rather than exact name.
function groupRank(name) {
  if (!name) return 3;
  // "bio" first: "Biochemistry" itself contains "hem".
  if (/bio/i.test(name)) return 1;
  if (/haem|hemat|^hae|^hem/i.test(name)) return 0;
  return 2;
}

// Groups samples by their test's service group (case-insensitive), in report order.
function groupReportSamples(samples) {
  const byKey = new Map();
  for (const s of samples) {
    const name = s.BillItem.TestMaster.category?.trim() || '';
    const key = name.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, { name: name || 'Other Tests', rank: groupRank(name), samples: [] });
    byKey.get(key).samples.push(s);
  }
  return [...byKey.values()].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
}

// POST /api/report-view/bills/:billId/report/share  Body: { channel: 'whatsapp' | 'email', to? }
// `to` defaults to the patient's own mobile/email on file. Sends a text/HTML
// summary of released results, not a copy of the printed report - sendWhatsApp/
// sendEmail don't support attachments today (see utils/notify.js).
async function shareReport(req, res) {
  const { clientId } = req.user;
  const { channel, to } = req.body;
  if (channel !== 'whatsapp' && channel !== 'email') {
    return res.status(400).json({ message: 'channel must be "whatsapp" or "email"' });
  }

  const bill = await Bill.findOne({ where: { id: req.params.billId, clientId }, include: [Patient, Client] });
  if (!bill) return res.status(404).json({ message: 'Bill not found' });

  const samples = await Sample.findAll({
    where: { clientId, status: 'RELEASED' },
    include: [
      { model: BillItem, where: { billId: bill.id, ...IN_HOUSE }, include: [TestMaster] },
      Report,
      { model: Result, include: [ParameterMaster] },
    ],
  });
  if (samples.length === 0) return res.status(404).json({ message: 'No released reports for this bill yet' });

  const age = bill.Patient?.age;
  const gender = bill.Patient?.gender;
  const ageUnit = bill.Patient?.ageUnit;
  await attachNormalRanges(samples.flatMap((s) => s.Results.map((r) => r.ParameterMaster)), clientId);

  const lines = samples.map((s) => {
    const testLine = `${s.BillItem.TestMaster.testName}:`;
    const paramLines = sortResultsByParameter(s.Results.filter(hasValue)).map((r) => {
      if (r.ParameterMaster.isInterpretation) {
        return `  ${r.ParameterMaster.parameterName}: ${r.value}`;
      }
      const range = resolveNormalRange(r.ParameterMaster, age, gender, ageUnit);
      const flag = r.isAbnormal ? ' (abnormal)' : '';
      return `  ${r.ParameterMaster.parameterName}: ${r.value} ${r.ParameterMaster.unit || ''} (Normal: ${printedRangeText(r.ParameterMaster, bill.Patient?.gender, range) || `${range.normalRangeLow}-${range.normalRangeHigh}`})${flag}`;
    }).join('\n');
    const remarksLine = s.remarks ? `\n  Remarks: ${s.remarks.replace(/\t/g, ' | ')}` : '';
    return `${testLine}\n${paramLines}${remarksLine}`;
  }).join('\n\n');

  if (channel === 'whatsapp') {
    const mobile = to || bill.Patient?.mobile;
    if (!mobile) return res.status(400).json({ message: "No mobile number on file for this patient - provide 'to'" });
    const result = await sendWhatsApp({
      to: mobile,
      message: `Hi ${bill.Patient?.name || ''}, here is your lab report from ${bill.Client.clientName}.\n\n${lines}\n\nThank you!`,
    });
    return res.json(result);
  }

  const email = to || bill.Patient?.email;
  if (!email) return res.status(400).json({ message: "No email on file for this patient - provide 'to'" });
  const result = await sendEmail({
    to: email,
    subject: `Your lab report from ${bill.Client.clientName} - Bill ${bill.billNo}`,
    html: `<p>Hi ${bill.Patient?.name || ''},</p><p>Here is your lab report from ${bill.Client.clientName}.</p><pre>${lines}</pre><p>Thank you!</p>`,
  });
  return res.json(result);
}

/** Every past RELEASED value this patient has for one parameter, oldest first. */
// The same test parameter often exists as several ParameterMaster rows over
// time (e.g. "Hemoglobin" re-created, or an old row switched off and a new one
// made) - a patient's earlier values sit under whichever row was live then.
// For each given parameter, returns every row this client can see with the
// same name and unit (inactive ones too), so history spans all of them.
// Units only have to match when both rows have one.
async function equivalentParameterIds(clientId, params) {
  const nameKey = (p) => p.parameterName.trim().toLowerCase();
  const unitKey = (p) => (p.unit || '').replace(/\s+/g, '').toLowerCase();
  const names = [...new Set(params.map(nameKey))];
  if (names.length === 0) return new Map();
  const candidates = await ParameterMaster.findAll({
    where: {
      [Op.and]: [
        sequelize.where(sequelize.fn('lower', sequelize.fn('trim', sequelize.col('parameterName'))), { [Op.in]: names }),
        { [Op.or]: [{ clientId: null }, { clientId }] },
      ],
    },
    attributes: ['id', 'parameterName', 'unit', 'isInterpretation'],
  });
  return new Map(params.map((p) => [p.id, [...new Set([p.id, ...candidates
    .filter((c) => nameKey(c) === nameKey(p) && !!c.isInterpretation === !!p.isInterpretation
      && (!unitKey(c) || !unitKey(p) || unitKey(c) === unitKey(p)))
    .map((c) => c.id)])]]));
}

// parameterIds: the parameter plus its equivalents (equivalentParameterIds).
// Only orders made up to `asOf` (the bill being viewed), so an older report never shows values from later visits.
async function getPatientParameterHistory(clientId, patientId, parameterIds, asOf) {
  const results = await Result.findAll({
    where: { parameterId: parameterIds },
    include: [
      {
        model: Sample,
        required: true,
        where: { clientId, status: 'RELEASED' },
        include: [
          { model: BillItem, required: true, include: [{ model: Bill, required: true, where: { patientId, createdAt: { [Op.lte]: asOf } } }] },
          { model: Report, required: true },
        ],
      },
    ],
  });

  return onePerVisit(results.filter(hasValue).filter((r) => r.Sample.Report.releasedAt));
}

// How many visits the report's AI Trend section shows per parameter.
const TREND_VISITS = 3;

// One point per visit (order): the same parameter can hold a value under two
// equivalent rows on one order (e.g. an old and a new "Hemoglobin" both on
// that day's CBC) - counting both would double that visit in the trend.
// Ordered by visit (the order's date), not release time - an older order
// released or re-released later must still sit at its own place.
// Where one visit has two, the newest parameter row's value is used.
function onePerVisit(results) {
  const byBill = new Map();
  for (const r of [...results].sort((a, b) => b.parameterId - a.parameterId)) {
    const bill = r.Sample.BillItem.Bill;
    if (!byBill.has(bill.id)) {
      byBill.set(bill.id, {
        date: r.Sample.Report.releasedAt, visitedAt: bill.createdAt, value: r.value, isAbnormal: r.isAbnormal, billNo: bill.billNo,
      });
    }
  }
  return [...byBill.values()].sort((a, b) => new Date(a.visitedAt) - new Date(b.visitedAt));
}

const PENDING_STATUS_LABEL = {
  PENDING_COLLECTION: 'Pending collection',
  COLLECTED: 'Collected',
  RESULT_ENTERED: 'Result entered',
  VERIFIED: 'Verified',
};

// GET /api/report-view/pending-tests?from=YYYY-MM-DD&to=YYYY-MM-DD[&format=xlsx]
// Every test still in progress - from registration (billing) up to, but not
// including, report release - for the client's pending worklist. Filtered by
// the bill's walk-in date; cancelled tests are left out. format=xlsx returns
// the same rows as an Excel download instead of JSON.
async function getPendingTests(req, res) {
  const { clientId } = req.user;
  const { from, to, format, status, q } = req.query;
  const billWhere = {};
  if (from || to) {
    billWhere.walkInDate = {};
    if (from) billWhere.walkInDate[Op.gte] = from;
    if (to) billWhere.walkInDate[Op.lte] = to;
  }

  const samples = await Sample.findAll({
    where: {
      clientId,
      isRadiology: false, // radiology tests: Radiology module
      [Op.and]: [sampleLocationWhere(req, 'both')],
      status: { [Op.in]: PENDING_STATUS_LABEL[status] ? [status] : Object.keys(PENDING_STATUS_LABEL) },
    },
    include: [{
      model: BillItem,
      required: true,
      where: { status: 'ACTIVE' },
      include: [
        TestMaster,
        { model: Bill, required: true, where: billWhere, include: [Patient] },
      ],
    }],
    order: [['id', 'DESC']],
  });

  // Optional free-text search (same fields the screen searches), so an export
  // contains exactly the rows on screen.
  const needle = (q || '').toString().trim().toLowerCase();
  const rows = samples.map((s) => {
    const bill = s.BillItem.Bill;
    return {
      sampleId: s.id,
      patientName: bill.Patient?.name || '',
      age: bill.Patient?.age ?? null,
      ageUnit: bill.Patient?.ageUnit || 'Years',
      gender: bill.Patient?.gender || '',
      mobile: bill.Patient?.mobile || '',
      barcode: s.barcode,
      billNo: bill.billNo,
      umr: bill.Patient?.umr || '',
      testName: s.BillItem.TestMaster?.testName || '',
      status: s.status,
      statusLabel: PENDING_STATUS_LABEL[s.status],
      priority: bill.priority || 'ROUTINE',
      walkInDate: bill.walkInDate,
      registeredAt: bill.createdAt,
      updatedAt: s.updatedAt,
    };
  }).filter((r) => !needle || [r.patientName, r.barcode, r.billNo, r.umr, r.testName, r.mobile]
    .some((f) => (f || '').toString().toLowerCase().includes(needle)));

  if (format === 'xlsx') {
    const XLSX = require('xlsx');
    const sheet = XLSX.utils.json_to_sheet(rows.map((r) => ({
      'Patient Name': r.patientName,
      Barcode: r.barcode,
      'Bill No': r.billNo,
      'UMR No': r.umr,
      'Test Name': r.testName,
      'Test Status': r.statusLabel,
      'Walk-in Date': r.walkInDate,
      Priority: r.priority,
      Mobile: r.mobile,
    })));
    sheet['!cols'] = [{ wch: 24 }, { wch: 20 }, { wch: 20 }, { wch: 12 }, { wch: 28 }, { wch: 18 }, { wch: 12 }, { wch: 10 }, { wch: 13 }];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Pending Tests');
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="pending-tests_${from || 'all'}_to_${to || 'all'}.xlsx"`);
    return res.send(buffer);
  }
  return res.json(rows);
}

// GET /api/lab/bills/:billId/previous-results
// For delta checks during result entry: this patient's most recent RELEASED
// value of each parameter on this bill, taken from any *earlier* bill (never
// this one). Shape: { [parameterId]: { value, date, isAbnormal, billNo } }.
async function getPreviousResults(req, res) {
  const { clientId } = req.user;
  const bill = await Bill.findOne({ where: { id: req.params.billId, clientId } });
  if (!bill) return res.status(404).json({ message: 'Bill not found' });

  // The bill's parameters: each test's own plus those *assigned* to it from
  // another test (e.g. a shared Hemoglobin) - same set result entry shows.
  const items = await BillItem.findAll({
    where: { billId: bill.id },
    include: [{
      model: TestMaster,
      include: [
        { model: ParameterMaster, required: false },
        { model: ParameterMaster, as: 'AssignedParameters', required: false, through: { attributes: [] } },
      ],
    }],
  });
  const params = new Map();
  for (const p of items.flatMap((i) => [...(i.TestMaster?.ParameterMasters || []), ...(i.TestMaster?.AssignedParameters || [])])) {
    if (p.active !== false && !p.isInterpretation) params.set(p.id, p);
  }
  if (params.size === 0) return res.json({});

  // A previous value may sit under an older row of the same parameter -
  // map each such row back to the bill's own parameter id(s).
  const equivalents = await equivalentParameterIds(clientId, [...params.values()]);
  const targetsById = new Map();
  for (const [paramId, ids] of equivalents) {
    for (const id of ids) targetsById.set(id, [...(targetsById.get(id) || []), paramId]);
  }

  const results = await Result.findAll({
    where: { parameterId: [...targetsById.keys()] },
    include: [{
      model: Sample,
      required: true,
      where: { clientId, status: 'RELEASED' },
      include: [
        { model: BillItem, required: true, include: [{ model: Bill, required: true, where: { patientId: bill.patientId, id: { [Op.ne]: bill.id }, createdAt: { [Op.lt]: bill.createdAt } } }] },
        { model: Report, required: true },
      ],
    }],
  });

  // Every earlier visit per parameter, oldest first - shown at result entry
  // for all parameters (the report's Trend tick box doesn't apply here).
  const resultsById = {};
  for (const r of results) {
    if (!r.Sample.Report.releasedAt || !hasValue(r)) continue;
    for (const paramId of targetsById.get(r.parameterId) || []) (resultsById[paramId] ||= []).push(r);
  }

  // Latest *visit* wins, not latest release - see onePerVisit.
  const latest = {};
  for (const [paramId, paramResults] of Object.entries(resultsById)) {
    const history = onePerVisit(paramResults);
    latest[paramId] = { ...history[history.length - 1], history };
  }
  return res.json(latest);
}

// GET /api/lab/bills/:billId/trend  ("AI Report" - each parameter on this bill
// compared against this same patient's own history of that same parameter,
// with a short rule-based interpretation of the trend).
async function getBillTrendReport(req, res) {
  const { clientId } = req.user;
  const bill = await Bill.findOne({ where: { id: req.params.billId, clientId }, include: [Patient] });
  if (!bill) return res.status(404).json({ message: 'Bill not found' });

  const samples = await Sample.findAll({
    where: { clientId, status: 'RELEASED' },
    include: [
      { model: BillItem, where: { billId: bill.id, ...IN_HOUSE }, include: [TestMaster] },
      Report,
      { model: Result, include: [ParameterMaster] },
    ],
  });
  if (samples.length === 0) {
    return res.status(404).json({ message: 'No released reports for this bill yet' });
  }
  await attachNormalRanges(samples.flatMap((s) => s.Results.map((r) => r.ParameterMaster)), clientId);

  // Only parameters this client ticked "Trend" for (Test Parameters screen) -
  // set per parameter, so it applies on every test the parameter is mapped to.
  const trended = new Set((await ClientParameterTrend.findAll({ where: { clientId }, attributes: ['parameterId'] }))
    .map((r) => r.parameterId));
  // A tick follows the parameter, not one exact row: an older order may hold
  // its value under an earlier row of the same parameter (same name + unit),
  // so a parameter counts as ticked when any of its equivalent rows is.
  const equivalents = await equivalentParameterIds(clientId, samples
    .flatMap((s) => s.Results.map((r) => r.ParameterMaster))
    .filter((p) => !p.isInterpretation));
  const isTrended = (paramId) => (equivalents.get(paramId) || [paramId]).some((id) => trended.has(id));

  const parameters = [];
  const trendedKeys = new Set(); // one row per parameter, even if this order holds it under two equivalent rows
  for (const sample of samples) {
    for (const result of sortResultsByParameter([...sample.Results])) {
      const param = result.ParameterMaster;
      if (!isTrended(param.id)) continue;
      if (param.isInterpretation) continue; // a trend/sparkline over free text is meaningless
      if (!hasValue(result)) continue; // left blank at entry - nothing to trend
      const key = `${sample.BillItem.testId}:${Math.min(...(equivalents.get(param.id) || [param.id]))}`;
      if (trendedKeys.has(key)) continue;
      trendedKeys.add(key);
      const fullHistory = await getPatientParameterHistory(clientId, bill.patientId, equivalents.get(param.id) || [param.id], bill.createdAt);
      // This visit's point is the value printed on this report (another
      // equivalent row on the same order may hold a different one).
      const current = fullHistory.find((h) => h.billNo === bill.billNo);
      if (current) Object.assign(current, { value: result.value, isAbnormal: result.isAbnormal });
      // The report shows the last TREND_VISITS visits, this one included.
      const history = fullHistory.slice(-TREND_VISITS);
      const range = resolveNormalRange(param, bill.Patient?.age, bill.Patient?.gender, bill.Patient?.ageUnit);
      parameters.push({
        barcode: sample.barcode, // ties the row to its test on the report (printed right under that test)
        testName: sample.BillItem.TestMaster.testName,
        parameterCode: param.parameterCode,
        parameterName: param.parameterName,
        unit: param.unit,
        normalRangeLow: range.normalRangeLow,
        normalRangeHigh: range.normalRangeHigh,
        history,
        insight: buildParameterInsight(history),
      });
    }
  }

  return res.json({
    patient: { name: bill.Patient.name, umr: bill.Patient.umr },
    parameters,
  });
}

// POST /api/lab/samples/:id/send-back  { reason }
// Quality Review / Doctor Approval returns a test to Result Entry for correction.
async function sendBackSample(req, res) {
  const { clientId } = req.user;
  const sample = await Sample.findOne({ where: { id: req.params.id, clientId }, include: [Report] });
  if (!sample) return res.status(404).json({ message: 'Sample not found' });
  if (!isWorkflow(sample) || !['QUALITY_REVIEW', 'DOCTOR_APPROVAL'].includes(sample.currentStep)) {
    return res.status(400).json({ message: 'Only a test at Quality Review or Doctor Approval can be sent back' });
  }
  const blocked = await workflowBlock(req, sample, sample.currentStep);
  if (blocked) return res.status(400).json({ message: blocked });
  const reason = String(req.body.reason || '').trim();
  if (!reason) return res.status(400).json({ message: 'Give a reason for sending it back' });
  await sample.update({ status: 'RESULT_ENTERED', currentStep: 'RESULT_ENTRY', remarks: sample.remarks });
  await sample.Report.update({ status: 'PENDING', verifiedAt: null, verifiedBy: null });
  console.log(`Sample ${sample.id} sent back to Result Entry by ${getCurrentActor()}: ${reason}`);
  return res.json({ message: 'Sent back to Result Entry', currentStep: 'RESULT_ENTRY' });
}

const clip = (v, n) => { const t = String(v ?? '').trim(); return t ? t.slice(0, n) : null; };
const istYear = () => new Date(Date.now() + 330 * 60000).getUTCFullYear();

// POST /api/lab/samples/:id/accession  { containers, condition, notes }
// Gives the specimen its accession number (e.g. HP-2026-00001, per group prefix).
async function accessionSample(req, res) {
  const { clientId } = req.user;
  const sample = await Sample.findOne({ where: { id: req.params.id, clientId }, include: [{ model: BillItem, include: [TestMaster] }] });
  if (!sample) return res.status(404).json({ message: 'Sample not found' });
  if (!isWorkflow(sample)) return res.status(400).json({ message: 'This test has no Accession step' });
  const blocked = await workflowBlock(req, sample, 'ACCESSION');
  if (blocked) return res.status(400).json({ message: blocked });
  const containers = req.body.containers === '' || req.body.containers == null ? null : Number(req.body.containers);
  if (containers !== null && (!Number.isInteger(containers) || containers < 0 || containers > 99)) {
    return res.status(400).json({ message: 'Containers must be a whole number' });
  }
  const wf = await workflowFor(clientId, sample.BillItem?.TestMaster?.category);
  const prefix = `${(wf?.accessionPrefix || 'AC').toUpperCase()}-${istYear()}-`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const last = await Sample.findOne({
      where: { clientId, accessionNo: { [Op.like]: `${prefix}%` } }, order: [['accessionNo', 'DESC']], attributes: ['accessionNo'],
    }); // eslint-disable-line no-await-in-loop
    const n = last ? Number(String(last.accessionNo).slice(prefix.length)) + 1 : 1;
    const accessionNo = `${prefix}${String(n).padStart(5, '0')}`;
    try {
      await sample.update({ // eslint-disable-line no-await-in-loop
        accessionNo,
        accession: { containers, condition: clip(req.body.condition, 120), notes: clip(req.body.notes, 1000), at: new Date(), by: getCurrentActor() },
        ...(sample.status === 'PENDING_COLLECTION' ? { status: 'COLLECTED', collectedAt: new Date(), collectedBy: getCurrentActor() } : {}),
        currentStep: nextStep(sample.workflowSteps, 'ACCESSION'),
      });
      return res.json({ message: `Accessioned as ${accessionNo}`, accessionNo, currentStep: sample.currentStep });
    } catch (err) {
      if (err.name !== 'SequelizeUniqueConstraintError') throw err; // another accession took that number - try the next
    }
  }
  return res.status(409).json({ message: 'Could not give an accession number - please try again' });
}

// POST /api/lab/samples/:id/grossing  { description, pieces, cassettes, sizeWeight }
async function grossSample(req, res) {
  const { clientId } = req.user;
  const sample = await Sample.findOne({ where: { id: req.params.id, clientId } });
  if (!sample) return res.status(404).json({ message: 'Sample not found' });
  if (!isWorkflow(sample)) return res.status(400).json({ message: 'This test has no Grossing step' });
  const blocked = await workflowBlock(req, sample, 'GROSSING');
  if (blocked) return res.status(400).json({ message: blocked });
  const description = clip(req.body.description, 5000);
  if (!description) return res.status(400).json({ message: 'Enter the gross (macroscopic) description' });
  const num = (v) => (v === '' || v == null ? null : Number(v));
  const pieces = num(req.body.pieces);
  const cassettes = num(req.body.cassettes);
  if ([pieces, cassettes].some((v) => v !== null && (!Number.isInteger(v) || v < 0 || v > 999))) {
    return res.status(400).json({ message: 'Pieces and cassettes must be whole numbers' });
  }
  await sample.update({
    grossing: { description, pieces, cassettes, sizeWeight: clip(req.body.sizeWeight, 120), at: new Date(), by: getCurrentActor() },
    currentStep: nextStep(sample.workflowSteps, 'GROSSING'),
  });
  return res.json({ message: 'Grossing saved', currentStep: sample.currentStep });
}

module.exports = {
  getProvisionalReport,
  sendBackSample, accessionSample, grossSample,
  listSamples, getSample, collectSample, collectSamples, receiveSamples, enterResults, verifySample, releaseSample, revokeReport, revokeReports, getBillReport, getPublicReport, getBillTrendReport, shareReport,
  getPreviousResults, getPendingTests,
  getPublicReportPdf, buildBillReport, getPublicOrder,
  saveSampleResults,
};
