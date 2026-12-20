/**
 * Finance figures (Dashboard money, money reports): ADMIN and roles with the
 * "Finance: All Users" permission (finance-all; MANAGER by default) see every
 * user's bills. Anyone else sees only the bills they created themselves.
 * Lab figures are never limited this way.
 */
async function financeOwnOnly(req) {
  const { screensForUser } = require('../controllers/roleScreen.controller'); // eslint-disable-line global-require
  if (!req.user.screenAccess) req.user.screenAccess = await screensForUser(req.user);
  const { isAdmin, screens } = req.user.screenAccess;
  return !(isAdmin || screens.includes('finance-all'));
}

/** Express middleware: sets req.financeOwnOnly for the report routes. */
async function setFinanceScope(req, res, next) {
  try { req.financeOwnOnly = await financeOwnOnly(req); next(); } catch (e) { next(e); }
}

/** The "done by" text of the signed-in user when their finance is limited to their own work, else null. */
const ownActor = (req) => (req.financeOwnOnly ? req.user.actor : null);

/** Bill where-clause part: only this user's bills when finance is limited to their own. */
const ownBillsWhere = (req) => (req.financeOwnOnly ? { createdByUserId: req.user.id } : {});

module.exports = { financeOwnOnly, setFinanceScope, ownBillsWhere, ownActor };
