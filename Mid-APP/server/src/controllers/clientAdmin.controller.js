/**
 * The client's own administration, done inside the lab's URL (care.thevelixa.in)
 * by its ADMIN - or by Chief Admin, who can sign in on any lab URL with their
 * own credentials. Users and roles are created here only, never from the
 * Chief Admin console. Everything is scoped to req.user.clientId.
 */
const bcrypt = require('bcryptjs');
const { Op } = require('sequelize');
const {
  ClientUser, Role, Client, ClientLocation, ClientUserLocation, ClientTestProcessingLocation, TestMaster, ClientTestPrice, HistoDepartment,
} = require('../models');
const { backfillMainLocation } = require('../utils/location');
const { ALL_ROLES, ALL_SCREEN_KEYS } = require('../utils/roles');
const { calculatePlanAmount } = require('../utils/pricing');
const { saveUpload } = require('../utils/fileStore');

const SYSTEM_USERNAME = 'chiefadmin';

// ---- roles --------------------------------------------------------------------

/** The roles this client can assign: the built-in client roles plus its own. */
async function assignableRoles(clientId) {
  return Role.findAll({
    where: { [Op.or]: [{ clientId: null, name: ALL_ROLES }, { clientId }] },
    order: [['clientId', 'ASC NULLS FIRST'], ['name', 'ASC']],
  });
}

function cleanScreens(screens) {
  const list = Array.isArray(screens) ? [...new Set(screens)] : [];
  const invalid = list.filter((s) => !ALL_SCREEN_KEYS.includes(s));
  return { list: list.filter((s) => ALL_SCREEN_KEYS.includes(s)), invalid };
}

function cleanRoleName(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

// GET /api/client-admin/roles
async function listRoles(req, res) {
  const { clientId } = req.user;
  const roles = await assignableRoles(clientId);
  const counts = await ClientUser.findAll({
    where: { clientId, isSystemUser: false },
    include: [{ model: Role, attributes: ['id'], through: { attributes: [] } }],
    attributes: ['id'],
  });
  const usersByRole = new Map();
  for (const u of counts) for (const r of u.Roles) usersByRole.set(r.id, (usersByRole.get(r.id) || 0) + 1);
  return res.json({
    screens: ALL_SCREEN_KEYS,
    roles: roles.map((r) => ({
      id: r.id, name: r.name, builtIn: r.clientId == null, screens: r.clientId == null ? null : r.screens,
      userCount: usersByRole.get(r.id) || 0,
    })),
  });
}

// POST /api/client-admin/roles  { name, screens: [...] }
async function createRole(req, res) {
  const { clientId } = req.user;
  const name = cleanRoleName(req.body.name);
  if (!name) return res.status(400).json({ message: 'Role name is required' });
  if (name.length > 60) return res.status(400).json({ message: 'Role name cannot be more than 60 characters' });
  const { list, invalid } = cleanScreens(req.body.screens);
  if (invalid.length) return res.status(400).json({ message: `Unknown screen(s): ${invalid.join(', ')}` });
  if (list.length === 0) return res.status(400).json({ message: 'Tick at least one screen for the role' });

  const clash = await Role.findOne({
    where: { name: { [Op.iLike]: name }, [Op.or]: [{ clientId: null }, { clientId }] },
  });
  if (clash) return res.status(409).json({ message: `A role named "${clash.name}" already exists` });

  const role = await Role.create({ name, clientId, screens: list });
  return res.status(201).json({ id: role.id, name: role.name, builtIn: false, screens: role.screens });
}

// PUT /api/client-admin/roles/:id  { name?, screens? }  (own roles only)
async function updateRole(req, res) {
  const { clientId } = req.user;
  const role = await Role.findOne({ where: { id: req.params.id, clientId } });
  if (!role) return res.status(404).json({ message: 'Role not found (built-in roles are changed from Role Screens)' });

  const updates = {};
  if (req.body.name !== undefined) {
    const name = cleanRoleName(req.body.name);
    if (!name) return res.status(400).json({ message: 'Role name is required' });
    const clash = await Role.findOne({
      where: { id: { [Op.ne]: role.id }, name: { [Op.iLike]: name }, [Op.or]: [{ clientId: null }, { clientId }] },
    });
    if (clash) return res.status(409).json({ message: `A role named "${clash.name}" already exists` });
    updates.name = name;
  }
  if (req.body.screens !== undefined) {
    const { list, invalid } = cleanScreens(req.body.screens);
    if (invalid.length) return res.status(400).json({ message: `Unknown screen(s): ${invalid.join(', ')}` });
    if (list.length === 0) return res.status(400).json({ message: 'Tick at least one screen for the role' });
    updates.screens = list;
  }
  await role.update(updates);
  return res.json({ id: role.id, name: role.name, builtIn: false, screens: role.screens });
}

// DELETE /api/client-admin/roles/:id  (own roles, and only while no user holds it)
async function deleteRole(req, res) {
  const { clientId } = req.user;
  const role = await Role.findOne({ where: { id: req.params.id, clientId } });
  if (!role) return res.status(404).json({ message: 'Role not found' });
  const holders = await role.countClientUsers();
  if (holders > 0) return res.status(409).json({ message: `${holders} user(s) still have this role - change their roles first` });
  await role.destroy();
  return res.json({ message: 'Role deleted' });
}

// ---- users --------------------------------------------------------------------

async function resolveRoleIds(clientId, roleIds) {
  const ids = (Array.isArray(roleIds) ? roleIds : []).map(Number).filter(Boolean);
  if (ids.length === 0) return { error: 'Select at least one role' };
  const roles = await Role.findAll({
    where: { id: ids, [Op.or]: [{ clientId: null, name: ALL_ROLES }, { clientId }] },
  });
  if (roles.length !== new Set(ids).size) return { error: 'One of the selected roles is not available for this lab' };
  return { roles };
}

/**
 * Location access from the body: { allLocations: true } = every location,
 * else { locationIds: [...] } = only those (one or more of this lab's
 * active locations). Returns {} when the body doesn't touch locations.
 */
async function locationAccess(clientId, body) {
  if (body.allLocations === undefined && body.locationIds === undefined) return {};
  if (body.allLocations === true) return { allLocations: true, locationId: null, locationIds: [] };
  const ids = [...new Set((Array.isArray(body.locationIds) ? body.locationIds : []).map(Number).filter(Boolean))];
  if (ids.length === 0) return { error: 'Tag the user to at least one location, or give All locations' };
  const rows = await ClientLocation.findAll({ where: { id: ids, clientId } });
  if (rows.length !== ids.length) return { error: 'Selected location not found' };
  const inactive = rows.find((l) => !l.active);
  if (inactive) return { error: `${inactive.name} is inactive` };
  return { allLocations: false, locationId: ids[0], locationIds: ids };
}

/** Saves a user's tagged locations (none when they have all locations). */
async function saveLocationTags(userId, locationIds) {
  await ClientUserLocation.destroy({ where: { userId } });
  if (locationIds.length) await ClientUserLocation.bulkCreate(locationIds.map((locationId) => ({ userId, locationId })));
}

const USER_TYPES = ['EMPLOYEE', 'DOCTOR'];

async function refreshPlanAmount(clientId) {
  const client = await Client.findByPk(clientId);
  const userCount = await ClientUser.count({ where: { clientId, isSystemUser: false } });
  await client.update({ monthlyAmount: calculatePlanAmount(userCount) + Number(client.marketingPersonPrice || 0) });
}

function userJson(u) {
  return {
    id: u.id, username: u.username, name: u.name, email: u.email, mobile: u.mobile,
    department: u.department, designation: u.designation, active: u.active,
    allLocations: u.allLocations, locationId: u.locationId, signaturePath: u.signaturePath, signatureName: u.signatureName,
    userType: u.userType || 'EMPLOYEE', qualification: u.qualification,
    locationIds: u.allLocations ? [] : ((u.AllowedLocations || []).length ? u.AllowedLocations.map((l) => l.id) : (u.locationId ? [u.locationId] : [])),
    roles: (u.Roles || []).map((r) => ({ id: r.id, name: r.name, builtIn: r.clientId == null })),
  };
}

// GET /api/client-admin/users  (the support login is never listed)
async function listUsers(req, res) {
  const users = await ClientUser.findAll({
    where: { clientId: req.user.clientId, isSystemUser: false },
    include: [{ model: Role, through: { attributes: [] } }, { model: ClientLocation, as: 'AllowedLocations', attributes: ['id'], through: { attributes: [] } }],
    order: [['username', 'ASC']],
  });
  return res.json(users.map(userJson));
}

// POST /api/client-admin/users  { username, password, name, email, mobile, department, designation, roleIds, locationId }
async function createUser(req, res) {
  const { clientId } = req.user;
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  if (!username || !password) return res.status(400).json({ message: 'Username and password are required' });
  if (password.length < 4) return res.status(400).json({ message: 'Password must be at least 4 characters' });
  if (username.toLowerCase() === SYSTEM_USERNAME) return res.status(400).json({ message: `"${SYSTEM_USERNAME}" is reserved - please choose another username` });

  const { roles, error } = await resolveRoleIds(clientId, req.body.roleIds);
  if (error) return res.status(400).json({ message: error });
  const existing = await ClientUser.findOne({ where: { clientId, username: { [Op.iLike]: username } } });
  if (existing) return res.status(409).json({ message: 'Username already exists in this lab' });
  const { error: locationError, locationIds = [], ...access } = await locationAccess(clientId, req.body);
  if (locationError) return res.status(400).json({ message: locationError });
  const userType = USER_TYPES.includes(req.body.userType) ? req.body.userType : 'EMPLOYEE';

  const { name, email, mobile, department, designation, qualification, signatureName } = req.body;
  const user = await ClientUser.create({
    clientId, username, passwordHash: await bcrypt.hash(password, 10), name, email, mobile, department, designation,
    userType, qualification: userType === 'DOCTOR' ? qualification : null, signatureName: userType === 'DOCTOR' ? signatureName : null, ...access,
  });
  await user.setRoles(roles);
  await saveLocationTags(user.id, locationIds);
  user.AllowedLocations = locationIds.map((id) => ({ id }));
  await refreshPlanAmount(clientId);
  user.Roles = roles;
  return res.status(201).json(userJson(user));
}

async function findOwnUser(req) {
  return ClientUser.findOne({ where: { id: req.params.id, clientId: req.user.clientId, isSystemUser: false } });
}

// PUT /api/client-admin/users/:id  { name, email, mobile, department, designation, active, roleIds, locationId, signatureName }
async function updateUser(req, res) {
  const user = await findOwnUser(req);
  if (!user) return res.status(404).json({ message: 'User not found' });
  const { clientId } = req.user;

  const updates = {};
  for (const key of ['name', 'email', 'mobile', 'department', 'designation', 'active', 'signatureName', 'qualification']) {
    if (req.body[key] !== undefined) updates[key] = req.body[key];
  }
  if (req.body.userType !== undefined) {
    if (!USER_TYPES.includes(req.body.userType)) return res.status(400).json({ message: 'User type must be Employee or Doctor' });
    updates.userType = req.body.userType;
  }
  if (user.id === req.user.id && updates.active === false) {
    return res.status(400).json({ message: 'You cannot deactivate your own login' });
  }
  const { error: locationError, locationIds, ...access } = await locationAccess(clientId, req.body);
  if (locationError) return res.status(400).json({ message: locationError });
  Object.assign(updates, access);
  if (locationIds) await saveLocationTags(user.id, locationIds);

  if (req.body.roleIds !== undefined) {
    const { roles, error } = await resolveRoleIds(clientId, req.body.roleIds);
    if (error) return res.status(400).json({ message: error });
    await user.setRoles(roles);
  }
  await user.update(updates);
  const fresh = await ClientUser.findByPk(user.id, {
    include: [{ model: Role, through: { attributes: [] } }, { model: ClientLocation, as: 'AllowedLocations', attributes: ['id'], through: { attributes: [] } }],
  });
  return res.json(userJson(fresh));
}

// PUT /api/client-admin/users/:id/password  { password }
async function resetPassword(req, res) {
  const user = await findOwnUser(req);
  if (!user) return res.status(404).json({ message: 'User not found' });
  const password = String(req.body.password || '');
  if (password.length < 4) return res.status(400).json({ message: 'Password must be at least 4 characters' });
  // A reset logs that user out everywhere.
  await user.update({ passwordHash: await bcrypt.hash(password, 10), currentSessionId: null });
  return res.json({ message: `Password changed for ${user.username}` });
}

// POST /api/client-admin/users/:id/signature  (multipart: signature)
async function uploadSignature(req, res) {
  const user = await findOwnUser(req);
  if (!user) return res.status(404).json({ message: 'User not found' });
  if (!req.file) return res.status(400).json({ message: 'A signature image file is required' });
  const signaturePath = await saveUpload(req.user.clientId, `signature-${user.id}`, req.file);
  await user.update({ signaturePath });
  return res.json({ signaturePath });
}

// ---- locations ------------------------------------------------------------

const LOCATION_TYPES = ['PROCESSING', 'COLLECTION', 'BOTH'];

function locationJson(l, userCount = 0) {
  return {
    id: l.id, name: l.name, address: l.address, phone: l.phone, isMain: l.isMain, active: l.active,
    locationType: l.locationType || 'BOTH', userCount,
  };
}

// GET /api/client-admin/locations  (the Locations screen and the user form)
async function listLocations(req, res) {
  const { clientId } = req.user;
  const rows = await ClientLocation.findAll({ where: { clientId }, order: [['isMain', 'DESC'], ['name', 'ASC']] });
  const tags = rows.length ? await ClientUserLocation.findAll({ where: { locationId: rows.map((l) => l.id) } }) : [];
  const counts = new Map();
  for (const t of tags) counts.set(t.locationId, (counts.get(t.locationId) || 0) + 1);
  return res.json(rows.map((l) => locationJson(l, counts.get(l.id) || 0)));
}

function locationFields(body) {
  const out = {};
  if (body.name !== undefined) out.name = String(body.name || '').trim();
  if (body.address !== undefined) out.address = String(body.address || '').trim() || null;
  if (body.phone !== undefined) out.phone = String(body.phone || '').trim() || null;
  if (body.locationType !== undefined) out.locationType = body.locationType;
  return out;
}

// POST /api/client-admin/locations  { name, locationType, address, phone }
// The lab's first location becomes its Main location.
async function createLocation(req, res) {
  const { clientId } = req.user;
  const f = locationFields(req.body);
  if (!f.name) return res.status(400).json({ message: 'Location name is required' });
  if (!LOCATION_TYPES.includes(f.locationType)) return res.status(400).json({ message: 'Choose Processing Location, Collection Centre or Both' });
  const clash = await ClientLocation.findOne({ where: { clientId, name: { [Op.iLike]: f.name } } });
  if (clash) return res.status(409).json({ message: `A location named ${clash.name} already exists` });
  const isMain = (await ClientLocation.count({ where: { clientId } })) === 0;
  const location = await ClientLocation.create({ clientId, ...f, isMain });
  if (isMain) await backfillMainLocation(clientId, location.id);
  return res.status(201).json(locationJson(location));
}

// PUT /api/client-admin/locations/:id  { name, locationType, address, phone, active }
async function updateLocation(req, res) {
  const { clientId } = req.user;
  const location = await ClientLocation.findOne({ where: { id: req.params.id, clientId } });
  if (!location) return res.status(404).json({ message: 'Location not found' });
  const f = locationFields(req.body);
  if (f.name !== undefined) {
    if (!f.name) return res.status(400).json({ message: 'Location name is required' });
    const clash = await ClientLocation.findOne({ where: { clientId, name: { [Op.iLike]: f.name }, id: { [Op.ne]: location.id } } });
    if (clash) return res.status(409).json({ message: `A location named ${clash.name} already exists` });
  }
  if (f.locationType !== undefined && !LOCATION_TYPES.includes(f.locationType)) {
    return res.status(400).json({ message: 'Choose Processing Location, Collection Centre or Both' });
  }
  // A location that processes tests must stay a processing location until they are moved.
  const stopsProcessing = (f.locationType === 'COLLECTION' && location.locationType !== 'COLLECTION') || req.body.active === false;
  if (stopsProcessing) {
    const routed = await ClientTestProcessingLocation.count({ where: { clientId, locationId: location.id } });
    if (routed) {
      return res.status(400).json({ message: `${routed} test${routed === 1 ? ' is' : 's are'} processed at ${location.name}. Move ${routed === 1 ? 'it' : 'them'} to another location in Test Processing Locations first.` });
    }
  }
  if (req.body.active !== undefined) {
    if (typeof req.body.active !== 'boolean') return res.status(400).json({ message: 'active must be true or false' });
    if (!req.body.active && location.isMain) return res.status(400).json({ message: 'The Main location cannot be made inactive' });
    f.active = req.body.active;
  }
  await location.update(f);
  return res.json(locationJson(location));
}

// ---- Test-wise processing location (multi-location labs) ----

/** Locations that can process tests: active, Processing Location or Both. */
function processingLocations(clientId) {
  return ClientLocation.findAll({
    where: { clientId, active: true, locationType: { [Op.in]: ['PROCESSING', 'BOTH'] } },
    order: [['isMain', 'DESC'], ['name', 'ASC']],
  });
}

// GET /api/client-admin/processing-locations
// The lab's tests, each with the location that processes it (null = where collected).
async function listProcessingLocations(req, res) {
  const { clientId } = req.user;
  const priced = await ClientTestPrice.findAll({ where: { clientId }, attributes: ['testId'] });
  const tests = await TestMaster.findAll({
    where: { active: true, [Op.or]: [{ clientId }, { id: priced.map((p) => p.testId) }] },
    attributes: ['id', 'testCode', 'testName', 'category', 'sampleType'],
    order: [['testName', 'ASC']],
  });
  const routes = await ClientTestProcessingLocation.findAll({ where: { clientId } });
  const byTest = new Map(routes.map((r) => [r.testId, r.locationId]));
  const locations = await processingLocations(clientId);
  const allLocations = await ClientLocation.findAll({ where: { clientId }, attributes: ['id', 'name', 'locationType', 'active', 'isMain'] });
  return res.json({
    locations: locations.map((l) => ({ id: l.id, name: l.name, locationType: l.locationType, isMain: l.isMain })),
    locationCount: allLocations.length,
    tests: tests.map((t) => ({ ...t.toJSON(), locationId: byTest.get(t.id) || null })),
  });
}

// PUT /api/client-admin/processing-locations  { testIds: [..], locationId: number | null }
// locationId null: processed where the sample is collected.
async function setProcessingLocation(req, res) {
  const { clientId } = req.user;
  const testIds = [...new Set((req.body.testIds || []).map(Number).filter(Boolean))];
  if (!testIds.length) return res.status(400).json({ message: 'Select at least one test' });
  const locationId = req.body.locationId == null || req.body.locationId === '' ? null : Number(req.body.locationId);
  if (locationId !== null) {
    const ok = (await processingLocations(clientId)).some((l) => l.id === locationId);
    if (!ok) return res.status(400).json({ message: 'Choose an active Processing Location (or a Both location)' });
  }
  const priced = await ClientTestPrice.findAll({ where: { clientId, testId: testIds }, attributes: ['testId'] });
  const own = await TestMaster.findAll({ where: { id: testIds, [Op.or]: [{ clientId }, { id: priced.map((p) => p.testId) }] }, attributes: ['id'] });
  if (own.length !== testIds.length) return res.status(404).json({ message: 'Some tests were not found in this lab' });

  await ClientTestProcessingLocation.destroy({ where: { clientId, testId: testIds } });
  if (locationId !== null) {
    await ClientTestProcessingLocation.bulkCreate(testIds.map((testId) => ({ clientId, testId, locationId })));
  }
  return res.json({ updated: testIds.length, message: `${testIds.length} test${testIds.length === 1 ? '' : 's'} updated` });
}

/* ---- Departments ---- */
// The lab's departments, picked on a user's form. A department marked `histo`
// makes its users the pathologists offered on Histopathology cases.
const deptJson = (d, users = 0) => ({ id: d.id, name: d.name, histo: !!d.histo, active: d.active, users });

// GET /api/client-admin/departments
async function listDepartments(req, res) {
  const { clientId } = req.user;
  const rows = await HistoDepartment.findAll({ where: { clientId }, order: [['name', 'ASC']] });
  const users = await ClientUser.findAll({ where: { clientId, isSystemUser: { [Op.not]: true } }, attributes: ['department'] });
  const count = (n) => users.filter((u) => (u.department || '').trim().toLowerCase() === n.toLowerCase()).length;
  return res.json(rows.map((d) => deptJson(d, count(d.name))));
}

// POST /api/client-admin/departments { name, histo } · PUT /api/client-admin/departments/:id { name, histo, active }
async function saveDepartment(req, res) {
  const { clientId } = req.user;
  const name = String(req.body.name ?? '').trim().slice(0, 80);
  const existing = req.params.id ? await HistoDepartment.findOne({ where: { id: Number(req.params.id) || 0, clientId } }) : null;
  if (req.params.id && !existing) return res.status(404).json({ message: 'Department not found' });
  if (!existing && !name) return res.status(400).json({ message: 'Enter the department name' });
  if (existing && req.body.name !== undefined && !name) return res.status(400).json({ message: 'Enter the department name' });
  if (name) {
    const clash = await HistoDepartment.findOne({ where: { clientId, name: { [Op.iLike]: name }, ...(existing ? { id: { [Op.ne]: existing.id } } : {}) } });
    if (clash) return res.status(400).json({ message: `Department ${clash.name} already exists` });
  }
  const f = {};
  if (name) f.name = name;
  if (req.body.histo !== undefined) f.histo = !!req.body.histo;
  if (req.body.active !== undefined) f.active = !!req.body.active;
  if (existing) {
    const oldName = existing.name;
    await existing.update(f);
    // A rename carries over to the users of that department.
    if (f.name && f.name !== oldName) await ClientUser.update({ department: f.name }, { where: { clientId, department: { [Op.iLike]: oldName } } });
    return res.json(deptJson(existing));
  }
  return res.status(201).json(deptJson(await HistoDepartment.create({ clientId, histo: false, ...f })));
}

module.exports = {
  listDepartments, saveDepartment,
  listProcessingLocations, setProcessingLocation,
  listRoles, createRole, updateRole, deleteRole,
  listUsers, createUser, updateUser, resetPassword, uploadSignature,
  listLocations, createLocation, updateLocation,
};
