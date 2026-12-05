const { RoleScreenDefault, ClientRoleScreen, Role } = require('../models');
const { ALL_SCREEN_KEYS, CONFIGURABLE_ROLES, BUILTIN_ROLE_SCREEN_DEFAULTS } = require('../utils/roles');

/** The platform-wide baseline: a RoleScreenDefault row if one's been saved, else the built-in fallback. */
async function getDefaultsMap() {
  const rows = await RoleScreenDefault.findAll();
  const map = { ...BUILTIN_ROLE_SCREEN_DEFAULTS };
  for (const row of rows) map[row.role] = row.screens;
  return map;
}

async function getOverrideMap(clientId) {
  const rows = await ClientRoleScreen.findAll({ where: { clientId } });
  return Object.fromEntries(rows.map((r) => [r.role, r.screens]));
}

// Screens Chief Admin granted each role of this client beyond the platform default.
async function getGrantMap(clientId) {
  const rows = await ClientRoleScreen.findAll({ where: { clientId } });
  return Object.fromEntries(rows.map((r) => [r.role, r.grantedScreens || []]));
}

// What a role of this client may be given: the platform default plus anything
// Chief Admin granted on top.
function allowedFor(role, defaults, grants) {
  return [...new Set([...(defaults[role] || []), ...((grants || {})[role] || [])])];
}

/**
 * Combines a client's saved override with the current platform default,
 * always intersecting against the default - so if Chief Admin later tightens
 * the default after a client saved a wider override, the client's effective
 * access shrinks immediately too, without needing them to resave anything.
 */
function computeEffective(defaults, overrides, grants = {}) {
  const effective = {};
  for (const role of CONFIGURABLE_ROLES) {
    const allowed = allowedFor(role, defaults, grants);
    const chosen = overrides[role] ?? allowed;
    effective[role] = chosen.filter((s) => allowed.includes(s));
  }
  return effective;
}

// GET /api/role-screen-defaults  (Chief Admin, ADMIN only)
async function getRoleScreenDefaults(req, res) {
  const defaults = await getDefaultsMap();
  return res.json({ roles: CONFIGURABLE_ROLES, screens: ALL_SCREEN_KEYS, defaults });
}

// PUT /api/role-screen-defaults  { role, screens: [...] }
async function updateRoleScreenDefault(req, res) {
  const { role, screens } = req.body;
  if (!CONFIGURABLE_ROLES.includes(role)) {
    return res.status(400).json({ message: 'Unknown or non-configurable role' });
  }
  const screenList = Array.isArray(screens) ? screens : [];
  const invalid = screenList.filter((s) => !ALL_SCREEN_KEYS.includes(s));
  if (invalid.length) return res.status(400).json({ message: `Unknown screen(s): ${invalid.join(', ')}` });

  const [row] = await RoleScreenDefault.findOrCreate({ where: { role }, defaults: { screens: screenList } });
  if (JSON.stringify(row.screens) !== JSON.stringify(screenList)) await row.update({ screens: screenList });
  return res.json({ role, screens: screenList });
}

// GET /api/role-screens  (Client ADMIN - their own client, scoped via JWT)
async function getClientRoleScreens(req, res) {
  const clientId = req.user.clientId;
  const [defaults, overrides, grants] = await Promise.all([getDefaultsMap(), getOverrideMap(clientId), getGrantMap(clientId)]);
  const effective = computeEffective(defaults, overrides, grants);
  // "defaults" here = what this client may switch on (platform default + Chief Admin grants).
  const available = Object.fromEntries(CONFIGURABLE_ROLES.map((r) => [r, allowedFor(r, defaults, grants)]));
  return res.json({ roles: CONFIGURABLE_ROLES, screens: ALL_SCREEN_KEYS, defaults: available, effective });
}

// PUT /api/role-screens  { role, screens: [...] }
// A client can only ever narrow the platform default for a role, never widen it.
async function updateClientRoleScreens(req, res) {
  const clientId = req.user.clientId;
  const { role, screens } = req.body;
  if (!CONFIGURABLE_ROLES.includes(role)) {
    return res.status(400).json({ message: 'Unknown or non-configurable role' });
  }
  const screenList = Array.isArray(screens) ? screens : [];
  const [defaults, grants] = await Promise.all([getDefaultsMap(), getGrantMap(clientId)]);
  const allowed = new Set(allowedFor(role, defaults, grants));
  const invalid = screenList.filter((s) => !allowed.has(s));
  if (invalid.length) {
    return res.status(400).json({ message: `Your platform plan does not allow enabling: ${invalid.join(', ')}` });
  }

  const [row] = await ClientRoleScreen.findOrCreate({ where: { clientId, role }, defaults: { screens: screenList } });
  if (JSON.stringify(row.screens) !== JSON.stringify(screenList)) await row.update({ screens: screenList });
  return res.json({ role, screens: screenList });
}

// GET /api/role-screens/effective  (any authenticated Client User - builds their own nav)
// Built-in roles plus every role this client created itself (name -> screens).
async function getEffectiveRoleScreens(req, res) {
  const clientId = req.user.clientId;
  const [defaults, overrides, grants, custom] = await Promise.all([
    getDefaultsMap(), getOverrideMap(clientId), getGrantMap(clientId),
    Role.findAll({ where: { clientId }, attributes: ['name', 'screens'] }),
  ]);
  const map = computeEffective(defaults, overrides, grants);
  for (const r of custom) map[r.name] = (r.screens || []).filter((s) => ALL_SCREEN_KEYS.includes(s));
  return res.json(map);
}

/**
 * Every screen a signed-in client user may open: all of them for ADMIN;
 * otherwise the union of their built-in roles' effective screens and their
 * client-created roles' own screens. The server checks API access with this
 * (requireScreen), so hiding a menu item is never the only protection.
 */
async function screensForUser(user) {
  const rows = user.roleRows || [];
  if (rows.some((r) => r.clientId == null && r.name === 'ADMIN')) return { isAdmin: true, screens: [...ALL_SCREEN_KEYS] };
  const screens = new Set();
  const builtin = rows.filter((r) => r.clientId == null).map((r) => r.name);
  if (builtin.length) {
    const [defaults, overrides, grants] = await Promise.all([getDefaultsMap(), getOverrideMap(user.clientId), getGrantMap(user.clientId)]);
    const effective = computeEffective(defaults, overrides, grants);
    for (const name of builtin) for (const s of effective[name] || []) screens.add(s);
  }
  for (const r of rows.filter((x) => x.clientId != null)) {
    for (const s of r.screens || []) if (ALL_SCREEN_KEYS.includes(s)) screens.add(s);
  }
  return { isAdmin: false, screens: [...screens] };
}

// GET /api/role-screens/mine  (any client user) - { isAdmin, screens }
async function getMyScreens(req, res) {
  return res.json(await screensForUser(req.user));
}

// GET /api/clients/:clientId/role-screens  (Chief Admin, ADMIN only - same override
// a client's own ADMIN sets via /role-screens, but settable by Chief Admin for any client).
async function getClientRoleScreensForAdmin(req, res) {
  const clientId = Number(req.params.clientId);
  const [defaults, overrides, grants] = await Promise.all([getDefaultsMap(), getOverrideMap(clientId), getGrantMap(clientId)]);
  const effective = computeEffective(defaults, overrides, grants);
  // Chief Admin may switch on ANY screen for this client - "defaults" stays the
  // platform baseline (shown for reference), "all" lists every screen.
  return res.json({ roles: CONFIGURABLE_ROLES, screens: ALL_SCREEN_KEYS, defaults, effective, canGrantAny: true });
}

// PUT /api/clients/:clientId/role-screens  { role, screens: [...] }
async function updateClientRoleScreensForAdmin(req, res) {
  const clientId = Number(req.params.clientId);
  const { role, screens } = req.body;
  if (!CONFIGURABLE_ROLES.includes(role)) {
    return res.status(400).json({ message: 'Unknown or non-configurable role' });
  }
  const screenList = Array.isArray(screens) ? [...new Set(screens)] : [];
  const invalid = screenList.filter((s) => !ALL_SCREEN_KEYS.includes(s));
  if (invalid.length) return res.status(400).json({ message: `Unknown screen(s): ${invalid.join(', ')}` });

  // Anything beyond the platform default becomes a grant for this client's role.
  const defaults = await getDefaultsMap();
  const granted = screenList.filter((s) => !(defaults[role] || []).includes(s));
  const [row] = await ClientRoleScreen.findOrCreate({ where: { clientId, role }, defaults: { screens: screenList, grantedScreens: granted } });
  await row.update({ screens: screenList, grantedScreens: granted });
  return res.json({ role, screens: screenList });
}

module.exports = {
  getRoleScreenDefaults, updateRoleScreenDefault, getClientRoleScreens, updateClientRoleScreens, getEffectiveRoleScreens,
  getClientRoleScreensForAdmin, updateClientRoleScreensForAdmin, screensForUser, getMyScreens,
};
