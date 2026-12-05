const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen, requireClientAdmin } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const ctrl = require('../controllers/referralDoctor.controller');

router.use(authenticate, requireActiveSubscription, requireScreen('billing', 'orders', 'doctor-commission'));

router.get('/', ctrl.listDoctors);

module.exports = router;
