/**
 * Restricts a route to client users whose roles give them at least one of
 * the given screens (ADMIN always passes). Screens, not role names, decide
 * access, so roles a client creates for itself work everywhere the built-in
 * ones do. With no screen keys the route is ADMIN only.
 */
function requireScreen(...screenKeys) {
  return async (req, res, next) => {
    if (req.user?.type !== 'CLIENT_USER') {
      return res.status(403).json({ message: 'Client user access required' });
    }
    // Required here, not at the top, to avoid a require() cycle through the models.
    const { screensForUser } = require('../controllers/roleScreen.controller');
    if (!req.user.screenAccess) req.user.screenAccess = await screensForUser(req.user);
    const { isAdmin, screens } = req.user.screenAccess;
    if (isAdmin || screenKeys.some((k) => screens.includes(k))) return next();
    return res.status(403).json({ message: 'You do not have permission to access this screen' });
  };
}

/** ADMIN of the client only (users, roles, role screens). */
const requireClientAdmin = requireScreen();

module.exports = { requireScreen, requireClientAdmin };
