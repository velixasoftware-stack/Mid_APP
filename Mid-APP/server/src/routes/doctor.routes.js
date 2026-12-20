const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const ctrl = require('../controllers/referralDoctor.controller');

router.use(authenticate, requireActiveSubscription, requireScreen('billing', 'orders', 'doctor-commission', 'payors'));

router.get('/', ctrl.listDoctors);
// Ref Doctor master - on the Payors screen.
router.get('/next-code', requireScreen('payors'), ctrl.getNextCode);
router.get('/sales-persons', requireScreen('payors'), ctrl.getSalesPeople);
router.post('/', requireScreen('payors'), ctrl.createDoctor);
router.put('/:id', requireScreen('payors'), ctrl.updateDoctor);

module.exports = router;
