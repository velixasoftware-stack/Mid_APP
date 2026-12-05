const { Op } = require('sequelize');
const { PatientTitle } = require('../models');

const GENDERS = ['Male', 'Female', 'Other'];

// Each lab keeps its own list of titles (it starts empty, like the rest of its masters).
const DEFAULT_TITLES = [
  ['Mr.', 'Male'], ['Mrs.', 'Female'], ['Ms.', 'Female'], ['Miss', 'Female'],
  ['Master', 'Male'], ['Baby', null], ['Dr.', null],
];

/** Whose titles: a lab user's own lab; Chief Admin's picked lab, or the central list (null). */
function scopeId(req) {
  if (req.user?.type === 'CLIENT_USER') return req.user.clientId;
  return req.masterClientId ?? null;
}

function parseGender(raw) {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  return GENDERS.includes(raw) ? raw : false;
}

// GET /api/masters/patient-titles (Masters screen) and
// GET /api/patients/titles (billing dropdown) - the signed-in lab's own list.
async function listPatientTitles(req, res) {
  const titles = await PatientTitle.findAll({ where: { clientId: scopeId(req) }, attributes: ['id', 'name', 'gender', 'sequence'], order: [['sequence', 'ASC'], ['name', 'ASC']] });
  return res.json(titles);
}

// POST /api/masters/patient-titles  Body: { name, gender? }
async function createPatientTitle(req, res) {
  const name = req.body.name?.trim();
  if (!name) return res.status(400).json({ message: 'Title is required' });
  if (name.length > 20) return res.status(400).json({ message: 'Title cannot be more than 20 characters' });
  const gender = parseGender(req.body.gender);
  if (gender === false) return res.status(400).json({ message: `Gender must be one of: ${GENDERS.join(', ')}` });

  const clientId = scopeId(req);
  const existing = await PatientTitle.findOne({ where: { clientId, name: { [Op.iLike]: name } } });
  if (existing) return res.status(409).json({ message: `"${existing.name}" already exists` });

  const sequence = (await PatientTitle.max('sequence', { where: { clientId } })) || 0;
  const title = await PatientTitle.create({ clientId, name, gender: gender ?? null, sequence: sequence + 1 });
  return res.status(201).json(title);
}

// PUT /api/masters/patient-titles/:id  Body: { gender }
async function updatePatientTitle(req, res) {
  const title = await PatientTitle.findOne({ where: { id: req.params.id, clientId: scopeId(req) } });
  if (!title) return res.status(404).json({ message: 'Title not found' });
  const gender = parseGender(req.body.gender);
  if (gender === false) return res.status(400).json({ message: `Gender must be one of: ${GENDERS.join(', ')}` });
  if (gender !== undefined) await title.update({ gender });
  return res.json(title);
}

// DELETE /api/masters/patient-titles/:id - patients already saved with
// this title keep it (Patient.title is plain text); it just stops being offered.
async function deletePatientTitle(req, res) {
  const deleted = await PatientTitle.destroy({ where: { id: req.params.id, clientId: scopeId(req) } });
  if (!deleted) return res.status(404).json({ message: 'Title not found' });
  return res.status(204).end();
}

// POST /api/masters/patient-titles/defaults - adds the common titles (Mr., Mrs. ...)
// the lab doesn't have yet, so it needn't type them one by one.
async function addDefaultPatientTitles(req, res) {
  const clientId = scopeId(req);
  // A lab gets the central list (set by Chief Admin) when there is one.
  const central = clientId ? await PatientTitle.findAll({ where: { clientId: null }, order: [['sequence', 'ASC']] }) : [];
  const source = central.length ? central.map((c) => [c.name, c.gender]) : DEFAULT_TITLES;
  const have = new Set((await PatientTitle.findAll({ where: { clientId }, attributes: ['name'] })).map((t) => t.name.toLowerCase()));
  let sequence = (await PatientTitle.max('sequence', { where: { clientId } })) || 0;
  const add = source.filter(([name]) => !have.has(name.toLowerCase()))
    .map(([name, gender]) => ({ clientId, name, gender, sequence: (sequence += 1) }));
  if (add.length) await PatientTitle.bulkCreate(add);
  return res.json({ added: add.length });
}

module.exports = { addDefaultPatientTitles, listPatientTitles, createPatientTitle, updatePatientTitle, deletePatientTitle };
