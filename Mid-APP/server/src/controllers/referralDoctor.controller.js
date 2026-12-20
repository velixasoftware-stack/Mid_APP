const { Op } = require('sequelize');
const { ReferralDoctor } = require('../models');
const { listSalesPeople, salesPersonProblem } = require('../utils/salesPeople');

const FIELDS = ['name', 'doctorCode', 'qualification', 'hospital', 'mobile', 'email', 'whatsapp', 'address'];
const PHONE = /^[0-9+\-\s]{6,20}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// GET /api/doctors?search=name  - most recently used first, so the last doctor
// added/picked surfaces readily for the next patient too. ?all=1 lists every
// doctor by name (the Ref Doctor master on the Payors screen).
async function listDoctors(req, res) {
  const { clientId } = req.user;
  const { search, all } = req.query;
  const where = { clientId };
  if (search) where[Op.or] = [{ name: { [Op.iLike]: `%${search}%` } }, { doctorCode: { [Op.iLike]: `%${search}%` } }, { mobile: { [Op.iLike]: `%${search}%` } }];
  if (all) return res.json(await ReferralDoctor.findAll({ where, order: [['name', 'ASC']], limit: 1000 }));
  where.active = { [Op.ne]: false };
  const doctors = await ReferralDoctor.findAll({ where, order: [['lastUsedAt', 'DESC']], limit: 50 });
  return res.json(doctors);
}

/** The next free auto code for this lab: DR0001, DR0002 … */
async function nextDoctorCode(clientId) {
  const rows = await ReferralDoctor.findAll({ where: { clientId, doctorCode: { [Op.iLike]: 'DR%' } }, attributes: ['doctorCode'] });
  const max = rows.reduce((m, r) => Math.max(m, Number(String(r.doctorCode).replace(/^DR/i, '')) || 0), 0);
  return `DR${String(max + 1).padStart(4, '0')}`;
}

// GET /api/doctors/next-code
async function getNextCode(req, res) {
  return res.json({ doctorCode: await nextDoctorCode(req.user.clientId) });
}

/** The doctor fields from the request, checked. Returns { fields } or { error }. */
function doctorFields(body) {
  const fields = {};
  for (const k of FIELDS) if (body[k] !== undefined) fields[k] = String(body[k] ?? '').trim() || null;
  if ('name' in fields && !fields.name) return { error: 'Doctor name is required' };
  if (fields.doctorCode && !/^[A-Za-z0-9-]{1,30}$/.test(fields.doctorCode)) return { error: 'Doctor code: letters, numbers or -, up to 30' };
  if (fields.mobile && !PHONE.test(fields.mobile)) return { error: 'Enter a valid mobile number' };
  if (fields.whatsapp && !PHONE.test(fields.whatsapp)) return { error: 'Enter a valid WhatsApp number' };
  if (fields.email && !EMAIL.test(fields.email)) return { error: 'Enter a valid email ID' };
  for (const k of ['sendEmail', 'sendWhatsApp', 'active']) if (body[k] !== undefined) fields[k] = !!body[k];
  if (body.salesUserId !== undefined) fields.salesUserId = body.salesUserId === '' || body.salesUserId == null ? null : Number(body.salesUserId);
  return { fields };
}

/** Email / WhatsApp reports need the address to send to. */
function sendingProblem(d) {
  if (d.sendEmail && !d.email) return 'Enter the email ID to send reports by email';
  if (d.sendWhatsApp && !(d.whatsapp || d.mobile)) return 'Enter the WhatsApp number to send reports on WhatsApp';
  return null;
}

async function clash(clientId, fields, exceptId) {
  const notMe = exceptId ? { id: { [Op.ne]: exceptId } } : {};
  if (fields.name && await ReferralDoctor.findOne({ where: { clientId, name: { [Op.iLike]: fields.name }, ...notMe } })) return `A doctor named ${fields.name} already exists`;
  if (fields.doctorCode && await ReferralDoctor.findOne({ where: { clientId, doctorCode: { [Op.iLike]: fields.doctorCode }, ...notMe } })) return `Doctor code ${fields.doctorCode} is already used`;
  return null;
}

// POST /api/doctors  { name, doctorCode? (blank = auto), qualification, hospital, mobile, whatsapp, email, address, sendEmail, sendWhatsApp }
async function createDoctor(req, res) {
  const { clientId } = req.user;
  const { fields, error } = doctorFields(req.body);
  if (error) return res.status(400).json({ message: error });
  if (!fields.name) return res.status(400).json({ message: 'Doctor name is required' });
  if (!fields.doctorCode) fields.doctorCode = await nextDoctorCode(clientId);
  const problem = sendingProblem(fields) || await salesPersonProblem(clientId, fields.salesUserId) || await clash(clientId, fields);
  if (problem) return res.status(400).json({ message: problem });
  const doctor = await ReferralDoctor.create({ clientId, ...fields, lastUsedAt: new Date() });
  return res.status(201).json(doctor);
}

// PUT /api/doctors/:id
async function updateDoctor(req, res) {
  const { clientId } = req.user;
  const doctor = await ReferralDoctor.findOne({ where: { id: req.params.id, clientId } });
  if (!doctor) return res.status(404).json({ message: 'Doctor not found' });
  const { fields, error } = doctorFields(req.body);
  if (error) return res.status(400).json({ message: error });
  if ('doctorCode' in fields && !fields.doctorCode) fields.doctorCode = doctor.doctorCode || await nextDoctorCode(clientId);
  const problem = sendingProblem({ ...doctor.toJSON(), ...fields }) || await salesPersonProblem(clientId, fields.salesUserId) || await clash(clientId, fields, doctor.id);
  if (problem) return res.status(400).json({ message: problem });
  await doctor.update(fields);
  return res.json(doctor);
}

/** Finds a doctor by name (case-insensitive) for this client, creating it if new, and bumps lastUsedAt. */
async function findOrCreateDoctor(clientId, name) {
  if (!name || !name.trim()) return null;
  const trimmed = name.trim();

  let doctor = await ReferralDoctor.findOne({ where: { clientId, name: { [Op.iLike]: trimmed } } });
  if (!doctor) {
    // A doctor typed in at billing gets the next code too.
    doctor = await ReferralDoctor.create({ clientId, name: trimmed, doctorCode: await nextDoctorCode(clientId), lastUsedAt: new Date() });
  } else {
    await doctor.update({ lastUsedAt: new Date() });
  }
  return doctor;
}

// GET /api/doctors/sales-persons - the lab's users with the Marketing role.
async function getSalesPeople(req, res) {
  return res.json(await listSalesPeople(req.user.clientId));
}

module.exports = {
  getSalesPeople,
  listDoctors, getNextCode, createDoctor, updateDoctor, findOrCreateDoctor,
};
