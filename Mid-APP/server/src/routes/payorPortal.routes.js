const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const ctrl = require('../controllers/payorPortal.controller');

// The Payor Portal - payor logins only (type PAYOR_USER).
function requirePayor(req, res, next) {
  if (req.user?.type !== 'PAYOR_USER') return res.status(403).json({ message: 'Payor login required' });
  return next();
}

router.use(authenticate, requirePayor);
router.get('/me', ctrl.me);
router.get('/tests', ctrl.listTests);
router.post('/bookings', ctrl.createBooking);
router.get('/bills', ctrl.listBills);
router.get('/bills/:id/report-link', ctrl.reportLink);

module.exports = router;
