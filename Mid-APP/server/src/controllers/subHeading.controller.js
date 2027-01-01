const { Op } = require('sequelize');
const { ClientTestSubHeading, TestMaster } = require('../models');

// A client's own sub headings inside a test, printed on its reports above the
// parameters they head (see utils/parameterOrder.js headingsByParameter).

/** { name, sequence } from the request, or { error }. */
function readBody(body) {
  const name = (body.name ?? '').toString().trim();
  const sequence = Number(body.sequence);
  if (!name) return { error: 'Sub heading is required' };
  if (name.length > 150) return { error: 'Sub heading can be up to 150 characters' };
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 999) return { error: 'Sequence must be a whole number from 1 to 999' };
  return { name, sequence };
}

/** True when this client already has the same heading on the test. */
async function isRepeat(clientId, testId, name, exceptId = 0) {
  const rows = await ClientTestSubHeading.findAll({ where: { clientId, testId, id: { [Op.ne]: exceptId } }, attributes: ['name'] });
  return rows.some((r) => r.name.toLowerCase() === name.toLowerCase());
}

const json = (r) => ({ id: r.id, name: r.name, sequence: r.sequence });

// POST /api/test-config/tests/:testId/sub-headings  { name, sequence }
async function addSubHeading(req, res) {
  const { clientId } = req.user;
  const { name, sequence, error } = readBody(req.body);
  if (error) return res.status(400).json({ message: error });
  const test = await TestMaster.findOne({ where: { id: req.params.testId, clientId }, attributes: ['id'] });
  if (!test) return res.status(404).json({ message: 'Test not found' });
  if (await isRepeat(clientId, test.id, name)) return res.status(400).json({ message: `"${name}" is already on this test` });
  return res.status(201).json(json(await ClientTestSubHeading.create({ clientId, testId: test.id, name, sequence })));
}

const findOwn = (req) => ClientTestSubHeading.findOne({ where: { id: req.params.headingId, testId: req.params.testId, clientId: req.user.clientId } });

// PUT /api/test-config/tests/:testId/sub-headings/:headingId  { name, sequence }
async function updateSubHeading(req, res) {
  const { name, sequence, error } = readBody(req.body);
  if (error) return res.status(400).json({ message: error });
  const row = await findOwn(req);
  if (!row) return res.status(404).json({ message: 'Sub heading not found' });
  if (await isRepeat(row.clientId, row.testId, name, row.id)) return res.status(400).json({ message: `"${name}" is already on this test` });
  return res.json(json(await row.update({ name, sequence })));
}

// DELETE /api/test-config/tests/:testId/sub-headings/:headingId
async function deleteSubHeading(req, res) {
  const row = await findOwn(req);
  if (!row) return res.status(404).json({ message: 'Sub heading not found' });
  await row.destroy();
  return res.json({ message: 'Sub heading removed' });
}

module.exports = { addSubHeading, updateSubHeading, deleteSubHeading };
