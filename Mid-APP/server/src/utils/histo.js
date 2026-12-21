/**
 * Histopathology helpers. A histopathology test is a Test Master test with
 * "Is Histopathology" ticked. Once its specimen is collected it goes to the
 * Histopathology module instead of Result Entry, through the case life cycle:
 *   Accessioning -> Grossing -> Processing -> Embedding -> Microtomy -> Staining
 *   -> Slide Review (reporting) -> Verification -> Authentication (= released;
 *   Delivery: the report prints from Orders).
 * The case's data lives on the sample (Sample.histo, JSONB).
 */

const STAGES = ['ACCESSION', 'GROSSING', 'PROCESSING', 'EMBEDDING', 'MICROTOMY', 'STAINING', 'REVIEW', 'VERIFICATION', 'AUTHENTICATION', 'DONE'];
const STAGE_LABEL = {
  WAITING: 'Awaiting specimen',
  ACCESSION: 'Accessioning',
  GROSSING: 'Grossing',
  PROCESSING: 'Tissue Processing',
  EMBEDDING: 'Embedding',
  MICROTOMY: 'Microtomy',
  STAINING: 'Staining',
  REVIEW: 'Slide Review & Reporting',
  VERIFICATION: 'Verification',
  AUTHENTICATION: 'Authentication',
  DONE: 'Delivered (report released)',
};
// The bench steps worked on the Tissue Processing & Slide screen.
const BENCH = ['PROCESSING', 'EMBEDDING', 'MICROTOMY', 'STAINING'];

/** The step a case is at ('WAITING' = specimen not collected / not here yet). */
function histoStage(sample, ready) {
  if (sample.status === 'RELEASED') return 'DONE';
  const saved = sample.histo?.stage;
  if (saved && STAGES.includes(saved)) return saved;
  return ready ? 'ACCESSION' : 'WAITING';
}
const stageIndex = (s) => (s === 'WAITING' ? -1 : STAGES.indexOf(s));
const nextOf = (s) => STAGES[STAGES.indexOf(s) + 1] || null;

const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const historyEntry = (action, by, remarks = '') => ({ at: new Date(), by, action, ...(remarks ? { remarks: clip(remarks, 300) } : {}) });

/** Block / cassette rows from a form: [{ id: 'A1', tissue, pieces, remarks }]. */
function cleanBlocks(list) {
  const out = [];
  const seen = new Set();
  for (const b of (Array.isArray(list) ? list : []).slice(0, 60)) {
    const id = clip(b?.id, 12).toUpperCase();
    if (!id || seen.has(id)) continue; // eslint-disable-line no-continue
    seen.add(id);
    const pieces = b?.pieces === '' || b?.pieces == null ? null : Math.max(0, Math.min(99, parseInt(b.pieces, 10) || 0));
    out.push({ id, tissue: clip(b?.tissue, 120), pieces, remarks: clip(b?.remarks, 120) });
  }
  return out;
}

const DEFAULT_SYNOPTIC = ['Specimen Adequacy', 'Histologic Type', 'Grade', 'Margins', 'Lymphovascular Invasion', 'Malignancy'];

module.exports = {
  STAGES, STAGE_LABEL, BENCH, DEFAULT_SYNOPTIC, histoStage, stageIndex, nextOf, clip, historyEntry, cleanBlocks,
};
