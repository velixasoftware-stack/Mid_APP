const { Client, ClientUser, AccreditationLogo, ClientTestAccreditation } = require('../models');
const { istToday, logoValidOn } = require('../utils/accreditation');
const { saveUpload } = require('../utils/fileStore');

// GET /api/clients/branding  (current client's report branding - separate
// from the clientName/address/mobile/email Chief Admin set at client
// creation; falls back to those only until this client sets its own)
async function getBranding(req, res) {
  const client = await Client.findByPk(req.user.clientId);
  return res.json({
    logoUrl: client.reportLogoPath || null,
    letterheadUrl: client.reportLetterheadPath || null,
    letterheadTopMm: client.reportTopMarginMm,
    letterheadBottomMm: client.reportBottomMarginMm,
    clientName: client.brandingName || client.clientName,
    address: client.brandingAddress || client.address,
    mobile: client.brandingMobile || client.mobile,
    email: client.brandingEmail || client.email,
  });
}

// POST /api/clients/branding  (multipart: logo, letterhead - either/both/neither -
// plus optional text fields clientName/address/mobile/email, all shown on the
// bill/report header so a clinic can keep its own patient-facing details
// current without needing Chief Admin to do it, and without touching the
// administrative clientName/address/mobile/email Chief Admin has on file)
async function uploadBranding(req, res) {
  const client = await Client.findByPk(req.user.clientId);
  const updates = {};

  if (req.files?.logo?.[0]) {
    updates.reportLogoPath = await saveUpload(client.id, 'logo', req.files.logo[0]);
  }
  if (req.files?.letterhead?.[0]) {
    updates.reportLetterheadPath = await saveUpload(client.id, 'letterhead', req.files.letterhead[0]);
  }
  const { clientName, address, mobile, email } = req.body;
  if (clientName !== undefined) {
    if (!clientName.trim()) return res.status(400).json({ message: 'Branding name cannot be empty' });
    updates.brandingName = clientName.trim();
  }
  if (address !== undefined) updates.brandingAddress = address.trim() || null;
  if (mobile !== undefined) updates.brandingMobile = mobile.trim() || null;
  if (email !== undefined) updates.brandingEmail = email.trim() || null;
  // Full-page letterhead margins (mm); blank = back to the report's default.
  for (const [field, column] of [['letterheadTopMm', 'reportTopMarginMm'], ['letterheadBottomMm', 'reportBottomMarginMm']]) {
    const raw = req.body[field];
    if (raw === undefined) continue;
    if (raw === '' || raw === null) { updates[column] = null; continue; }
    const mm = Number(raw);
    if (!Number.isInteger(mm) || mm < 0 || mm > 120) {
      return res.status(400).json({ message: 'Letterhead top/bottom space must be a whole number of mm between 0 and 120' });
    }
    updates[column] = mm;
  }

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ message: 'Nothing to update - choose a file or change a branding detail' });
  }

  await client.update(updates);
  return res.json({
    logoUrl: client.reportLogoPath || null,
    letterheadUrl: client.reportLetterheadPath || null,
    letterheadTopMm: client.reportTopMarginMm,
    letterheadBottomMm: client.reportBottomMarginMm,
    clientName: client.brandingName || client.clientName,
    address: client.brandingAddress || client.address,
    mobile: client.brandingMobile || client.mobile,
    email: client.brandingEmail || client.email,
  });
}

// GET /api/branding/doctors  (MANAGER) - this client's own staff, so the
// client can pick which of them needs a doctor signature/designation printed
// on the report footer whenever that user releases a report. Deliberately
// scoped to req.user.clientId only - never another client's users.
async function listDoctorUsers(req, res) {
  const users = await ClientUser.findAll({
    where: { clientId: req.user.clientId, isSystemUser: false },
    attributes: ['id', 'username', 'name', 'designation', 'signaturePath', 'signatureName'],
    order: [['name', 'ASC']],
  });
  return res.json(users);
}

// PUT /api/branding/doctors/:userId  Body: { designation, signatureName }
// signatureName is whatever name should print with the signature - any name
// at all, not necessarily this login's own account name.
async function setDoctorDesignation(req, res) {
  const user = await ClientUser.findOne({ where: { id: req.params.userId, clientId: req.user.clientId } });
  if (!user) return res.status(404).json({ message: 'User not found' });
  await user.update({
    designation: req.body.designation?.trim() || null,
    signatureName: req.body.signatureName?.trim() || null,
  });
  return res.json({ id: user.id, designation: user.designation, signatureName: user.signatureName });
}

// POST /api/branding/doctors/:userId/signature  (multipart: signature)
async function uploadDoctorSignature(req, res) {
  const user = await ClientUser.findOne({ where: { id: req.params.userId, clientId: req.user.clientId } });
  if (!user) return res.status(404).json({ message: 'User not found' });
  if (!req.file) return res.status(400).json({ message: 'A signature image file is required' });

  const signaturePath = await saveUpload(req.user.clientId, `signature-${user.id}`, req.file);
  await user.update({ signaturePath });
  return res.json({ signaturePath });
}

// ---- Accreditation logos (NABL, CAP ...) ----

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

async function logoJson(logo, today = istToday()) {
  const testCount = await ClientTestAccreditation.count({ where: { clientId: logo.clientId, logoId: logo.id } });
  return {
    id: logo.id, name: logo.name, logoUrl: logo.imagePath, active: logo.active,
    validFrom: logo.validFrom || null, validTo: logo.validTo || null,
    validToday: logoValidOn(logo, today), testCount,
  };
}

/** Name / active / dates from the request, checked. Returns { fields } or { error }. */
function logoFields(body, existing) {
  const fields = {};
  if (body.name !== undefined) {
    const name = String(body.name || '').trim();
    if (!name) return { error: 'Logo name is required (e.g. NABL)' };
    if (name.length > 60) return { error: 'Logo name can be at most 60 characters' };
    fields.name = name;
  }
  for (const key of ['validFrom', 'validTo']) {
    if (body[key] === undefined) continue;
    const v = String(body[key] || '').trim();
    if (v && !DATE_RE.test(v)) return { error: 'Dates must be in YYYY-MM-DD format' };
    fields[key] = v || null;
  }
  if (body.active !== undefined) fields.active = body.active === true || body.active === 'true';
  const from = fields.validFrom !== undefined ? fields.validFrom : existing?.validFrom;
  const to = fields.validTo !== undefined ? fields.validTo : existing?.validTo;
  if (from && to && String(from) > String(to)) return { error: 'Valid To date must be on or after the Valid From date' };
  return { fields };
}

// GET /api/branding/accreditation-logos
async function listAccreditationLogos(req, res) {
  const logos = await AccreditationLogo.findAll({ where: { clientId: req.user.clientId }, order: [['active', 'DESC'], ['name', 'ASC']] });
  const today = istToday();
  return res.json(await Promise.all(logos.map((l) => logoJson(l, today))));
}

// POST /api/branding/accreditation-logos  (multipart: image, name, validFrom, validTo, active)
async function createAccreditationLogo(req, res) {
  if (!req.file) return res.status(400).json({ message: 'Choose the logo image to upload' });
  const { fields, error } = logoFields({ active: true, ...req.body });
  if (error) return res.status(400).json({ message: error });
  if (!fields.name) return res.status(400).json({ message: 'Logo name is required (e.g. NABL)' });
  // A new file name for every upload, so reports approved with an older image keep it.
  const imagePath = await saveUpload(req.user.clientId, `accreditation-${Date.now()}`, req.file);
  const logo = await AccreditationLogo.create({ clientId: req.user.clientId, ...fields, imagePath });
  return res.status(201).json(await logoJson(logo));
}

// PUT /api/branding/accreditation-logos/:id  (multipart, all optional: image, name, validFrom, validTo, active)
// Reports already approved keep the logo they were approved with.
async function updateAccreditationLogo(req, res) {
  const logo = await AccreditationLogo.findOne({ where: { id: req.params.id, clientId: req.user.clientId } });
  if (!logo) return res.status(404).json({ message: 'Logo not found' });
  const { fields, error } = logoFields(req.body, logo);
  if (error) return res.status(400).json({ message: error });
  if (req.file) fields.imagePath = await saveUpload(req.user.clientId, `accreditation-${Date.now()}`, req.file);
  await logo.update(fields);
  return res.json(await logoJson(logo));
}

module.exports = {
  listAccreditationLogos, createAccreditationLogo, updateAccreditationLogo, getBranding, uploadBranding, listDoctorUsers, setDoctorDesignation, uploadDoctorSignature };
