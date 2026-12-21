const { verifyToken } = require('../utils/jwt');
const {
  ChiefAdmin, ClientUser, Client, Role, ChiefAdminRoleScreen, PayorUser, Payor,
} = require('../models');
const { allowedLocationIds } = require('../utils/location');
const { runWithActor } = require('../utils/auditContext');
const { SALES_ROLES, SALES_SCREEN_KEYS, BUILTIN_SALES_ROLE_SCREENS } = require('../utils/roles');
const { requestSubdomain } = require('../utils/tenant');

/**
 * Verifies the JWT and attaches `req.user`, re-deriving roles/active status
 * from the database on every request rather than trusting whatever was
 * baked into the token at login time. Without this, revoking a role or
 * deactivating a user would have no effect until that token expired or the
 * user logged in again - a stale-permissions bug, not just a UX gap.
 */
async function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ message: 'Authentication token missing' });

  let payload;
  try {
    payload = verifyToken(token);
  } catch (err) {
    return res.status(401).json({ message: 'Invalid or expired token' });
  }

  if (payload.type === 'CHIEF_ADMIN') {
    const admin = await ChiefAdmin.findByPk(payload.id, { include: [Role] });
    if (!admin || !admin.active) {
      return res.status(401).json({ message: 'This account is no longer active' });
    }
    if (admin.currentSessionId !== payload.sessionId) {
      return res.status(401).json({ message: 'You have been logged out because this account signed in elsewhere' });
    }
    req.user = { ...payload, roles: admin.Roles.map((r) => r.name) };
    return runWithActor(`${admin.username} (CHIEF_ADMIN)`, next);
  }

  if (payload.type === 'CLIENT_USER') {
    const user = await ClientUser.findByPk(payload.id, { include: [Role, Client] });
    if (!user || !user.active || !user.Client || !user.Client.active) {
      return res.status(401).json({ message: 'This account is no longer active' });
    }
    // A session belongs to the lab URL it was opened on: a token from
    // care.thevelixa.in is refused on mani.thevelixa.in.
    const urlSubdomain = requestSubdomain(req);
    if (urlSubdomain && urlSubdomain !== user.Client.subdomain) {
      return res.status(401).json({ message: 'This login belongs to another lab. Please sign in again on this URL.' });
    }
    // One session at a time per user - except the client's shared Chief Admin
    // Support login, which several Chief Admin users may have open at once
    // (one opening the client must not log another out).
    if (!user.isSystemUser && user.currentSessionId !== payload.sessionId) {
      return res.status(401).json({ message: 'You have been logged out because this account signed in elsewhere' });
    }
    // A user tagged to some locations works at (and sees only) the one this
    // session was opened at - re-checked here, so un-tagging applies at once.
    const allowed = await allowedLocationIds(user);
    let ownLocation = null;
    if (allowed) {
      ownLocation = allowed.includes(payload.locationId) ? payload.locationId : null;
      if (!ownLocation) return res.status(401).json({ message: 'Your location access has changed. Please sign in again.' });
    }
    req.user = {
      ...payload,
      clientId: user.clientId,
      roles: user.Roles.map((r) => r.name),
      // Built-in roles (clientId null) and this client's own roles, for screen checks.
      roleRows: user.Roles.filter((r) => r.clientId == null || r.clientId === user.clientId)
        .map((r) => ({ name: r.name, clientId: r.clientId, screens: r.screens || [] })),
      locationId: ownLocation || payload.locationId || null,
      locationFilter: ownLocation,
      actor: `${user.username} (${user.Client.clientCode})`, // as saved in createdBy
    };
    return runWithActor(`${user.username} (${user.Client.clientCode})`, next);
  }

  if (payload.type === 'PAYOR_USER') {
    // A payor's login opens the Payor Portal only - never a lab screen.
    const path = (req.originalUrl || '').split('?')[0];
    if (!PAYOR_PATHS.some((p) => path.startsWith(p))) {
      return res.status(403).json({ message: 'This screen is not available for a payor login' });
    }
    const user = await PayorUser.findByPk(payload.id, { include: [Payor, Client] });
    if (!user || !user.active || !user.Payor || user.Payor.active === false || !user.Client || !user.Client.active) {
      return res.status(401).json({ message: 'This account is no longer active' });
    }
    const urlSubdomain = requestSubdomain(req);
    if (urlSubdomain && urlSubdomain !== user.Client.subdomain) {
      return res.status(401).json({ message: 'This login belongs to another lab. Please sign in again on this URL.' });
    }
    if (user.currentSessionId !== payload.sessionId) {
      return res.status(401).json({ message: 'You have been logged out because this account signed in elsewhere' });
    }
    req.user = {
      type: 'PAYOR_USER', id: user.id, clientId: user.clientId, payorId: user.payorId, username: user.username,
      actor: `${user.username} (Payor: ${user.Payor.name})`,
    };
    return runWithActor(req.user.actor, next);
  }

  return res.status(401).json({ message: 'Invalid token' });
}

// The only API paths a payor login may call.
const PAYOR_PATHS = ['/api/payor-portal/', '/api/auth/change-password', '/api/auth/logout'];

function requireChiefAdmin(req, res, next) {
  if (req.user?.type !== 'CHIEF_ADMIN') {
    return res.status(403).json({ message: 'Chief Admin access required' });
  }
  return next();
}

/** Restricts a route to Chief-Admin-side staff holding at least one of the given roles. */
function requireChiefAdminRole(...allowedRoles) {
  return (req, res, next) => {
    if (req.user?.type !== 'CHIEF_ADMIN') {
      return res.status(403).json({ message: 'Chief Admin access required' });
    }
    const userRoles = req.user.roles || [];
    if (userRoles.some((r) => allowedRoles.includes(r))) {
      return next();
    }
    return res.status(403).json({ message: 'You do not have permission to access this screen' });
  };
}

/**
 * A Chief-Admin-side MARKETING user without the ADMIN role: sees only the
 * clients assigned to them (Client.salesPerson = their username), can't change
 * existing clients, and never sees platform-wide revenue totals.
 */
function isMarketingOnly(req) {
  const roles = req.user?.roles || [];
  return req.user?.type === 'CHIEF_ADMIN' && roles.some((r) => SALES_ROLES.includes(r)) && !roles.includes('ADMIN');
}

/** The Chief Admin screens a sales role has: ADMIN's saved choice, else the built-in list. */
async function salesRoleScreens() {
  const rows = await ChiefAdminRoleScreen.findAll({ where: { role: SALES_ROLES } });
  const saved = new Map(rows.map((r) => [r.role, r.screens]));
  return Object.fromEntries(SALES_ROLES.map((role) => [
    role, (saved.get(role) || BUILTIN_SALES_ROLE_SCREENS[role] || []).filter((k) => SALES_SCREEN_KEYS.includes(k)),
  ]));
}

/** Screens the signed-in Chief Admin user can open (ADMIN: all of them). */
async function chiefAdminScreensFor(req) {
  const roles = req.user?.roles || [];
  if (roles.includes('ADMIN')) return [...SALES_SCREEN_KEYS];
  const byRole = await salesRoleScreens();
  return [...new Set(roles.flatMap((r) => byRole[r] || []))];
}

/**
 * Lets ADMIN through, and a sales user only when one of their roles has been
 * given this screen (Chief Admin > Sales Role Screens) - enforced here, not
 * just by hiding the menu item.
 */
function requireChiefAdminScreen(...screenKeys) {
  return async (req, res, next) => {
    if (req.user?.type !== 'CHIEF_ADMIN') return res.status(403).json({ message: 'Chief Admin access required' });
    if ((req.user.roles || []).includes('ADMIN')) return next();
    const screens = await chiefAdminScreensFor(req);
    if (screenKeys.some((k) => screens.includes(k))) return next();
    return res.status(403).json({ message: 'This screen is not assigned to your role' });
  };
}

/**
 * A sales (MARKETING / MARKETING_LEAD) user may act only on clients assigned
 * to them. True for ADMIN, or when every given client id is theirs.
 */
async function clientsAssignedToRequester(req, clientIds) {
  if (!isMarketingOnly(req)) return true;
  const ids = [...new Set(clientIds.map(Number).filter(Boolean))];
  if (ids.length === 0) return true;
  const clients = await Client.findAll({ where: { id: ids }, attributes: ['id', 'salesPerson'] });
  const me = (req.user.username || '').toLowerCase();
  return clients.length === ids.length && clients.every((c) => (c.salesPerson || '').toLowerCase() === me);
}

module.exports = {
  authenticate, requireChiefAdmin, requireChiefAdminRole, isMarketingOnly,
  salesRoleScreens, chiefAdminScreensFor, requireChiefAdminScreen, clientsAssignedToRequester,
};
