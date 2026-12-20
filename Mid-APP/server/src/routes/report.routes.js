const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen, requireClientAdmin } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const reportCtrl = require('../controllers/report.controller');
const { setFinanceScope } = require('../utils/financeScope');

router.use(authenticate, requireActiveSubscription, requireScreen('reports'), setFinanceScope);

router.get('/transactions', reportCtrl.transactions);
router.get('/collection-summary', reportCtrl.collectionSummary);
router.get('/outstanding', reportCtrl.outstanding);
router.get('/lab-summary', reportCtrl.labSummary);
router.get('/lab-details', reportCtrl.labDetails);
router.get('/test-wise-revenue', reportCtrl.testWiseRevenue);
router.get('/report-status', reportCtrl.reportStatusCounts);
router.get('/payment-breakdown', reportCtrl.paymentBreakdown);
router.get('/location-wise', reportCtrl.locationWise);
router.get('/doctor-wise', reportCtrl.doctorWise);
router.get('/money-movements', reportCtrl.moneyMovements); // Due Collected / Post Discount / Refunds / Cancellations tabs
router.get('/export', reportCtrl.exportReport);

module.exports = router;
