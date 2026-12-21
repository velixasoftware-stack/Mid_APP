const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { Op } = require('sequelize');
const {
  ChiefAdmin, Client, ClientUser, Role, PayorUser, Payor,
} = require('../models');
const { SALES_ROLES } = require('../utils/roles');
const { signToken } = require('../utils/jwt');
const { syncClientPaymentStatus } = require('./subscription.controller');
const { mintSystemUserSession } = require('./client.controller');
const { screensForUser } = require('./roleScreen.controller');
const {
  activeLocations, resolveLoginLocation, locationInfo, barcodeReceiveRequired, allowedLocationIds,
} = require('../utils/location');
const { requestSubdomain, clientForRequest } = require('../utils/tenant');

// POST /api/auth/chief-admin/login
async function chiefAdminLogin(req, res) {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ message: 'username and password are required' });
  }

  // Case-insensitive: "Karthik" and "karthik" are the same login.
  const admin = await ChiefAdmin.findOne({ where: { username: { [Op.iLike]: username } }, include: [Role] });
  if (!admin || !admin.active || !(await bcrypt.compare(password, admin.passwordHash))) {
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  const roles = admin.Roles.map((r) => r.name);
  // A fresh session id evicts any session already active elsewhere for this
  // account - see the comparison in auth.middleware.js.
  const sessionId = crypto.randomUUID();
  await admin.update({ currentSessionId: sessionId });
  const token = signToken({ type: 'CHIEF_ADMIN', id: admin.id, username: admin.username, roles, sessionId });
  return res.json({
    token,
    user: { id: admin.id, username: admin.username, name: admin.name, roles, type: 'CHIEF_ADMIN' },
  });
}

// GET /api/auth/tenant  (public - the login screen)
// Which lab this URL belongs to (care.thevelixa.in -> "care"), for the login
// page's heading, plus its locations when it has more than one.
// { tenant: null } on the main domain or an unknown subdomain.
async function getLoginTenant(req, res) {
  const subdomain = requestSubdomain(req);
  const client = await clientForRequest(req);
  if (!client) return res.json({ tenant: null, subdomain, unknown: !!subdomain });
  if (!client.active) return res.json({ tenant: null, subdomain, inactive: true });
  const locations = await activeLocations(client.id);
  return res.json({
    tenant: {
      subdomain: client.subdomain,
      name: client.brandingName || client.clientName,
      logoPath: client.reportLogoPath || null,
      locations: locations.length > 1 ? locations.map((l) => ({ id: l.id, name: l.name, isMain: l.isMain })) : [],
    },
  });
}

// GET /api/auth/tenant/locations?username=
// The login screen's location list for the username typed: only the locations
// that user may log in at. An unknown username (or one with all locations)
// gets the full list, so the answer doesn't reveal which usernames exist.
async function getLoginLocations(req, res) {
  const client = await clientForRequest(req);
  if (!client || !client.active) return res.json({ locations: [] });
  const all = await activeLocations(client.id);
  if (all.length <= 1) return res.json({ locations: [] });
  let usable = all;
  const username = String(req.query.username || '').trim();
  if (username) {
    const user = await ClientUser.findOne({ where: { clientId: client.id, username: { [Op.iLike]: username }, active: true } });
    const allowed = user ? await allowedLocationIds(user) : null;
    if (allowed) usable = all.filter((l) => allowed.includes(l.id));
  }
  return res.json({ locations: usable.map((l) => ({ id: l.id, name: l.name, isMain: l.isMain })) });
}

// POST /api/auth/login  { username, password, locationId }
// No client code: the lab is the one this URL belongs to (utils/tenant.js).
// locationId is needed only when the client has more than one location.
async function clientUserLogin(req, res) {
  const { username, password, locationId } = req.body;
  if (!username || !password) {
    return res.status(400).json({ message: 'username and password are required' });
  }

  const client = await clientForRequest(req);
  if (!client) {
    return res.status(400).json({ message: 'Open your lab\'s own address to sign in (for example care.thevelixa.in)' });
  }
  if (!client.active) {
    return res.status(401).json({ message: 'This lab\'s account is inactive. Please contact Velixa.' });
  }

  const user = await ClientUser.findOne({
    where: { clientId: client.id, username: { [Op.iLike]: username } },
    include: [Role],
  });
  const userOk = user && user.active && (await bcrypt.compare(password, user.passwordHash));

  if (!userOk) {
    // Fallback: a Chief Admin (ADMIN role) can log into ANY lab's URL using
    // their own Chief Admin username/password. They act as that lab's hidden
    // "Chief Admin Support" login (an ADMIN of that lab only), which is also
    // how a brand-new lab gets its first users and roles.
    const chiefAdmin = await ChiefAdmin.findOne({ where: { username: { [Op.iLike]: username } }, include: [Role] });
    const chiefAdminOk = chiefAdmin && chiefAdmin.active && (await bcrypt.compare(password, chiefAdmin.passwordHash));
    // ADMIN may do this for any client; MARKETING only for clients assigned to them.
    const isAdmin = chiefAdminOk && chiefAdmin.Roles.some((r) => r.name === 'ADMIN');
    const isAssignedMarketing = chiefAdminOk && chiefAdmin.Roles.some((r) => SALES_ROLES.includes(r.name))
      && (client.salesPerson || '').toLowerCase() === chiefAdmin.username.toLowerCase();
    if (isAdmin || isAssignedMarketing) {
      const session = await mintSystemUserSession(client, locationId);
      if (session.error) return res.status(400).json({ message: session.error });
      console.log(`Chief Admin "${chiefAdmin.username}" logged into client ${client.clientCode} (${client.clientName}) using their own credentials.`);
      return res.json(session);
    }
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  const { location, error: locationError } = await resolveLoginLocation(client.id, user, locationId);
  if (locationError) return res.status(400).json({ message: locationError });

  const roles = user.Roles.map((r) => r.name);

  // A fresh session id evicts any session already active elsewhere for this
  // account - see the comparison in auth.middleware.js.
  const sessionId = crypto.randomUUID();
  await user.update({ currentSessionId: sessionId });

  const token = signToken({
    type: 'CLIENT_USER',
    id: user.id,
    clientId: client.id,
    clientCode: client.clientCode,
    roles,
    sessionId,
    locationId: location?.id || null,
  });

  // Re-derive from the subscription's Start Date/End Date so a lapsed window
  // shows up immediately at login, not just on the next protected request.
  const paymentStatus = await syncClientPaymentStatus(client.id);

  const access = await screensForUser({
    clientId: client.id,
    roleRows: user.Roles.filter((r) => r.clientId == null || r.clientId === client.id)
      .map((r) => ({ name: r.name, clientId: r.clientId, screens: r.screens || [] })),
  });

  return res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      name: user.name,
      roles,
      type: 'CLIENT_USER',
      isAdmin: access.isAdmin,
      screens: access.screens,
    },
    client: {
      id: client.id,
      subdomain: client.subdomain,
      clientCode: client.clientCode,
      clientName: client.clientName,
      paymentStatus,
      allowBillCancellationRefund: client.allowBillCancellationRefund,
      qrPaymentRequired: client.qrPaymentRequired,
      requireBarcodeReceive: await barcodeReceiveRequired(client.id),
      ...(await locationInfo(client.id, location)),
    },
  });
}


// POST /api/auth/payor/login  { username, password }
// The Payor Portal's own login (a separate page from the lab staff login).
// The lab comes from the URL, as for staff; the account is a PayorUser.
async function payorLogin(req, res) {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ message: 'username and password are required' });
  const client = await clientForRequest(req);
  if (!client) return res.status(400).json({ message: 'Open your lab\'s own address to sign in (for example care.thevelixa.in)' });
  if (!client.active) return res.status(401).json({ message: 'This lab\'s account is inactive. Please contact the lab.' });
  const user = await PayorUser.findOne({ where: { clientId: client.id, username: { [Op.iLike]: String(username).trim() } }, include: [Payor] });
  const ok = user && user.active && user.Payor?.active !== false && (await bcrypt.compare(password, user.passwordHash));
  if (!ok) return res.status(401).json({ message: 'Invalid credentials' });
  const sessionId = crypto.randomUUID();
  await user.update({ currentSessionId: sessionId, lastLoginAt: new Date() });
  const token = signToken({ type: 'PAYOR_USER', id: user.id, clientId: client.id, payorId: user.payorId, sessionId });
  return res.json({
    token,
    user: { id: user.id, username: user.username, name: user.name || user.Payor.name, type: 'PAYOR_USER', payorId: user.payorId, payorName: user.Payor.name },
    client: { id: client.id, subdomain: client.subdomain, clientName: client.brandingName || client.clientName },
  });
}

/** The account table behind the signed-in session. */
function accountModel(req) {
  if (req.user.type === 'CHIEF_ADMIN') return ChiefAdmin;
  if (req.user.type === 'PAYOR_USER') return PayorUser;
  return ClientUser;
}

/**
 * Self-service password change, shared by every logged-in account (Chief
 * Admin staff and every Client role) - always requires the current password,
 * unlike the ADMIN/MARKETING-initiated resets elsewhere which don't.
 */
// PUT /api/auth/change-password  (any authenticated account)
// Body: { currentPassword, newPassword }
async function changeOwnPassword(req, res) {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ message: 'currentPassword and newPassword are required' });
  }

  const Model = accountModel(req);
  const account = await Model.findByPk(req.user.id);
  if (!account || !(await bcrypt.compare(currentPassword, account.passwordHash))) {
    return res.status(401).json({ message: 'Current password is incorrect' });
  }

  await account.update({ passwordHash: await bcrypt.hash(newPassword, 10) });
  return res.json({ message: 'Password updated.' });
}

// POST /api/auth/logout  (any authenticated account)
// Clears the account's current session id so its token can no longer pass
// the single-session check in auth.middleware.js, even before it expires.
async function logout(req, res) {
  const Model = accountModel(req);
  // The shared Chief Admin Support login: one admin logging out must not end
  // the others' sessions (it has no single session - see auth.middleware.js).
  await Model.update({ currentSessionId: null }, { where: { id: req.user.id, ...(Model === ClientUser ? { isSystemUser: false } : {}) } });
  return res.json({ message: 'Logged out.' });
}

module.exports = {
  chiefAdminLogin, clientUserLogin, payorLogin, getLoginTenant, getLoginLocations, changeOwnPassword, logout,
};
