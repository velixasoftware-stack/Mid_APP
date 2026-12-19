/**
 * Workflow Configuration: per test group, the steps its samples go through
 * and their order. Used by the lab's ADMIN (<masters>/workflows in the lab
 * login) and by Chief Admin for a lab (/admin/masters/labs/:labId/workflows).
 * Samples already billed keep the steps they were billed with.
 */
const { Op } = require('sequelize');
const { TestMaster, ClientWorkflow } = require('../models');
const {
  STEPS, STEP_LABEL, groupKey, defaultPrefix, stepsProblem,
} = require('../utils/workflow');
const { barcodeReceiveRequired } = require('../utils/location');

/** The lab this request configures, or an error. Lab side: its ADMIN only. */
async function labFor(req) {
  if (req.user?.type === 'CLIENT_USER') {
    const { screensForUser } = require('./roleScreen.controller'); // eslint-disable-line global-require
    if (!req.user.screenAccess) req.user.screenAccess = await screensForUser(req.user);
    if (!req.user.screenAccess.isAdmin) return { error: 'Only the lab Admin can change the workflow' };
    return { clientId: req.user.clientId };
  }
  if (!req.masterClientId) return { error: 'Workflows are set per lab - choose a lab first' };
  return { clientId: req.masterClientId };
}

// GET <base>/workflows - every test group of the lab with its steps.
async function listWorkflows(req, res) {
  const { clientId, error } = await labFor(req);
  if (error) return res.status(403).json({ message: error });
  const tests = await TestMaster.findAll({ where: { clientId, active: { [Op.ne]: false } }, attributes: ['category'] });
  const groups = new Map();
  for (const t of tests) {
    const key = groupKey(t.category);
    if (!groups.has(key)) groups.set(key, { groupKey: key, groupName: (t.category || '').trim() || 'No group', testCount: 0 });
    groups.get(key).testCount += 1;
  }
  const saved = await ClientWorkflow.findAll({ where: { clientId } });
  for (const w of saved) {
    if (!groups.has(w.groupKey)) groups.set(w.groupKey, { groupKey: w.groupKey, groupName: w.groupName || 'No group', testCount: 0 });
  }
  const needReceive = await barcodeReceiveRequired(clientId);
  const defaultSteps = ['COLLECTION', ...(needReceive ? ['BARCODE_RECEIVE'] : []), 'RESULT_ENTRY', 'QUALITY_REVIEW', 'DOCTOR_APPROVAL'];
  const byKey = new Map(saved.map((w) => [w.groupKey, w]));
  return res.json({
    steps: STEPS.map((key) => ({ key, label: STEP_LABEL[key] })),
    defaultSteps,
    groups: [...groups.values()].sort((a, b) => a.groupName.localeCompare(b.groupName)).map((g) => {
      const w = byKey.get(g.groupKey);
      return {
        ...g,
        configured: !!w,
        steps: w ? w.steps : defaultSteps,
        accessionPrefix: w?.accessionPrefix || defaultPrefix(g.groupName),
      };
    }),
  });
}

// PUT <base>/workflows  { groupName, steps: [..in order..], accessionPrefix }
async function saveWorkflow(req, res) {
  const { clientId, error } = await labFor(req);
  if (error) return res.status(403).json({ message: error });
  const groupName = String(req.body.groupName ?? '').trim();
  const key = groupKey(groupName === 'No group' ? '' : groupName);
  const steps = req.body.steps;
  const problem = stepsProblem(steps);
  if (problem) return res.status(400).json({ message: problem });
  let accessionPrefix = String(req.body.accessionPrefix || '').trim().toUpperCase() || null;
  if (accessionPrefix && !/^[A-Z0-9]{1,6}$/.test(accessionPrefix)) {
    return res.status(400).json({ message: 'Accession prefix: up to 6 letters or numbers (e.g. HP)' });
  }
  if (!steps.includes('ACCESSION')) accessionPrefix = null;
  const [row, created] = await ClientWorkflow.findOrCreate({
    where: { clientId, groupKey: key },
    defaults: { groupName: groupName || 'No group', steps, accessionPrefix },
  });
  if (!created) await row.update({ groupName: groupName || 'No group', steps, accessionPrefix });
  return res.json({ message: `Workflow saved for ${groupName || 'tests with no group'}. New bills follow it; tests already billed keep their steps.` });
}

// POST <base>/workflows/reset  { groupName } - back to the original flow for new bills.
async function resetWorkflow(req, res) {
  const { clientId, error } = await labFor(req);
  if (error) return res.status(403).json({ message: error });
  const groupName = String(req.body.groupName ?? '').trim();
  await ClientWorkflow.destroy({ where: { clientId, groupKey: groupKey(groupName === 'No group' ? '' : groupName) } });
  return res.json({ message: 'Back to the standard flow for new bills' });
}

module.exports = { listWorkflows, saveWorkflow, resetWorkflow };
