const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen, requireClientAdmin } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const labCtrl = require('../controllers/lab.controller');
const outsourceCtrl = require('../controllers/outsource.controller');

// The consolidated per-bill lab report is viewable by whichever roles need to
// hand it to a patient or file it - not just the Lab User who released it.
// The provisional preview is also opened from the Microbiology screens (before release).
router.get('/bills/:billId/provisional', authenticate, requireActiveSubscription, requireScreen('billing', 'orders', 'lab', 'pending-tests', 'reports', 'mb-worklist', 'mb-result', 'mb-verify', 'mb-authenticate', 'hp-worklist', 'hp-report', 'hp-verify', 'hp-authenticate'), labCtrl.getProvisionalReport);

router.use(authenticate, requireActiveSubscription, requireScreen('billing', 'orders', 'lab', 'pending-tests', 'reports'));

router.get('/bills/:billId/report', labCtrl.getBillReport);
router.get('/bills/:billId/trend', labCtrl.getBillTrendReport);
router.post('/bills/:billId/report/share', labCtrl.shareReport);
// An outside lab's uploaded report on its letterhead (PDF).
router.post('/bills/:billId/outsource/print', outsourceCtrl.printReport);
// Pending Lab Tests worklist (and its Excel export) - same audience as the report.
router.get('/pending-tests', labCtrl.getPendingTests);

module.exports = router;
