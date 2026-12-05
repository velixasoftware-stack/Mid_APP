const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen, requireClientAdmin } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const ctrl = require('../controllers/billing.controller');

router.use(authenticate, requireActiveSubscription);

// Any client-side role can read it (Front Office needs it too, to know
// whether to show its own Cancel/Refund button).
router.get('/', ctrl.getBillingSettings);

// Only the clinic's own Admin/Manager can change it - no Chief Admin needed.
// (requireScreen always lets ADMIN through.)
router.put('/', requireScreen('order-settings'), ctrl.updateBillingSettings);

module.exports = router;
