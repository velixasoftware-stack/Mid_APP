/**
 * Test-group workflows. A lab (or Chief Admin for it) picks, per test group,
 * which steps its samples go through and in what order. A sample keeps the
 * steps it was billed with (workflowSteps) and the step it is at
 * (currentStep); each step has its own screen. A group with no workflow saved
 * keeps the original flow (Collect -> [Sample Send] -> [Sample Receiving] -> Results -> Verify ->
 * Release) - those samples have workflowSteps null.
 */
const { ClientWorkflow } = require('../models');

const STEPS = ['COLLECTION', 'ACCESSION', 'BARCODE_RECEIVE', 'GROSSING', 'RESULT_ENTRY', 'QUALITY_REVIEW', 'DOCTOR_APPROVAL'];
const PRE_RESULT = new Set(['COLLECTION', 'ACCESSION', 'BARCODE_RECEIVE', 'GROSSING']);
const STEP_LABEL = {
  COLLECTION: 'Sample Collection',
  ACCESSION: 'Accession',
  BARCODE_RECEIVE: 'Sample Receiving',
  // Not a workflow step: a culture test in the Microbiology culture workflow.
  CULTURE: 'Microbiology (Culture)',
  HISTO: 'Histopathology',
  // Not a step a workflow picks: it comes in on its own for a sample processed at
  // another location than where it was billed (see needsSend).
  SAMPLE_SEND: 'Sample Send',
  GROSSING: 'Grossing',
  RESULT_ENTRY: 'Result Entry',
  QUALITY_REVIEW: 'Quality Review',
  DOCTOR_APPROVAL: 'Doctor Approval',
};
// The screen (role permission) that does each step.
const STEP_SCREEN = {
  COLLECTION: 'wf-collection',
  ACCESSION: 'wf-accession',
  BARCODE_RECEIVE: 'barcode-receive',
  SAMPLE_SEND: 'sample-send',
  GROSSING: 'wf-grossing',
  RESULT_ENTRY: 'wf-result-entry',
  QUALITY_REVIEW: 'wf-quality-review',
  DOCTOR_APPROVAL: 'wf-doctor-approval',
};

/** "Histopathology" -> "histopathology"; no group -> "" (the key a workflow is saved under). */
function groupKey(category) {
  return String(category || '').trim().toLowerCase();
}

/** Default accession prefix from the group name: "Histo Pathology" -> "HP", "Cytology" -> "CY". */
function defaultPrefix(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return (words[0] || 'AC').slice(0, 2).toUpperCase();
}

/** Checks a workflow's steps. Returns an error message, or null when fine. */
function stepsProblem(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return 'Choose the steps for this group';
  if (steps.some((s) => !STEPS.includes(s))) return 'Unknown step in the workflow';
  if (new Set(steps).size !== steps.length) return 'Each step can be used only once';
  if (!steps.includes('RESULT_ENTRY')) return 'Result Entry is required';
  if (!steps.includes('DOCTOR_APPROVAL')) return 'Doctor Approval is required';
  if (steps[steps.length - 1] !== 'DOCTOR_APPROVAL') return 'Doctor Approval must be the last step';
  const resultAt = steps.indexOf('RESULT_ENTRY');
  if (steps.some((s, i) => PRE_RESULT.has(s) && i > resultAt)) {
    return 'Sample Collection, Accession, Sample Receiving and Grossing must come before Result Entry';
  }
  if (steps.includes('QUALITY_REVIEW') && steps.indexOf('QUALITY_REVIEW') < resultAt) return 'Quality Review must come after Result Entry';
  return null;
}

/** The saved workflow for a lab's test group, or null (original flow). */
async function workflowFor(clientId, category, transaction) {
  const row = await ClientWorkflow.findOne({ where: { clientId, groupKey: groupKey(category) }, transaction });
  return row ? { steps: row.steps, accessionPrefix: row.accessionPrefix || defaultPrefix(row.groupName) } : null;
}

/** The step after `step` in a sample's workflow (null after the last). */
function nextStep(steps, step) {
  const i = steps.indexOf(step);
  return i >= 0 && i < steps.length - 1 ? steps[i + 1] : null;
}

/**
 * Sample Send: a collected sample processed at another location than the one
 * it was billed/collected at must be sent (in a send batch) before it is
 * received or worked on there. Billed and processed at the same place: no send.
 */
function needsSend(sample) {
  if (!sample || sample.sentAt || sample.receivedAt) return false;
  if (['PENDING_COLLECTION', 'CANCELLED', 'RELEASED'].includes(sample.status)) return false;
  return !!sample.processingLocationId && !!sample.locationId && sample.processingLocationId !== sample.locationId;
}

/**
 * Sent in a Sample Send bunch and not received yet: the processing center
 * receives it (Sample Receiving) before any work there - even when its
 * group's workflow has no receive step of its own.
 */
function awaitingReceipt(sample) {
  if (!sample || !sample.sampleBatchId || !sample.sentAt || sample.receivedAt) return false;
  return !['PENDING_COLLECTION', 'CANCELLED', 'RELEASED'].includes(sample.status);
}

/**
 * Where a sample is now, as a step name, for every sample: a workflow sample's
 * current step; an original-flow sample's step from its status.
 */
function stageOf(sample, needReceive) {
  const base = baseStageOf(sample, needReceive);
  // A culture test leaves the lab screens once it is ready for results: the
  // Microbiology culture workflow takes it from there (see utils/culture.js).
  if (sample.isCulture && ['RESULT_ENTRY', 'QUALITY_REVIEW', 'DOCTOR_APPROVAL'].includes(base)) return 'CULTURE';
  // A histopathology test goes to Histopathology > Accessioning right after
  // collection (accessioning is its receiving) - unless it was sent from
  // another center and still has to be received there.
  if (sample.isHisto && (['RESULT_ENTRY', 'QUALITY_REVIEW', 'DOCTOR_APPROVAL'].includes(base) || (base === 'BARCODE_RECEIVE' && !awaitingReceipt(sample)))) return 'HISTO';
  return base;
}

function baseStageOf(sample, needReceive) {
  if (sample.status === 'CANCELLED') return 'CANCELLED';
  if (sample.status === 'RELEASED') return 'COMPLETED';
  if (needsSend(sample) && !(Array.isArray(sample.workflowSteps) && sample.workflowSteps.length && sample.currentStep === 'COLLECTION')) return 'SAMPLE_SEND';
  if (awaitingReceipt(sample)) return 'BARCODE_RECEIVE';
  if (Array.isArray(sample.workflowSteps) && sample.workflowSteps.length) return sample.currentStep || 'COMPLETED';
  switch (sample.status) {
    case 'PENDING_COLLECTION': return 'COLLECTION';
    case 'COLLECTED': return needReceive ? 'BARCODE_RECEIVE' : 'RESULT_ENTRY';
    case 'RECEIVED':
    case 'RESULT_ENTERED': return 'RESULT_ENTRY';
    case 'VERIFIED': return 'DOCTOR_APPROVAL';
    default: return 'COMPLETED';
  }
}

/** Fields that start a new sample on its group's workflow (none for the original flow). */
function startFields(workflow) {
  if (!workflow) return {};
  const steps = workflow.steps;
  return {
    workflowSteps: steps,
    currentStep: steps[0],
    // A workflow without Sample Collection receives the specimen already collected (e.g. a biopsy).
    ...(steps.includes('COLLECTION') ? {} : { status: 'COLLECTED', collectedAt: new Date() }),
  };
}

module.exports = {
  STEPS, PRE_RESULT, STEP_LABEL, STEP_SCREEN, needsSend, awaitingReceipt, groupKey, defaultPrefix, stepsProblem, workflowFor, nextStep, stageOf, startFields,
};
