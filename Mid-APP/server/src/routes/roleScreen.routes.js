const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen, requireClientAdmin } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const ctrl = require('../controllers/roleScreen.controller');

// Every logged-in client user needs this to build their own nav - no role
// restriction (and no active-subscription gate, so the shell still renders
// sensibly even while a payment is pending).
router.get('/effective', authenticate, ctrl.getEffectiveRoleScreens);
// The signed-in user's own screens (ADMIN: all) - drives the menu and page guards.
router.get('/mine', authenticate, ctrl.getMyScreens);

// Only the client's own ADMIN can view/change the override for their staff.
router.get('/', authenticate, requireActiveSubscription, requireClientAdmin, ctrl.getClientRoleScreens);
router.put('/', authenticate, requireActiveSubscription, requireClientAdmin, ctrl.updateClientRoleScreens);

module.exports = router;
