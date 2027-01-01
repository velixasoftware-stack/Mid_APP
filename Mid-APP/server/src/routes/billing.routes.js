const router = require('express').Router();
const multer = require('multer');
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen, requireClientAdmin } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const billingCtrl = require('../controllers/billing.controller');
const outsourceCtrl = require('../controllers/outsource.controller');

// The outside lab's report: checked for size again in the controller (10 MB).
const reportUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 11 * 1024 * 1024 } });

router.use(authenticate, requireActiveSubscription);

// Bill creation itself stays Front-Office-only - that's FrontDesk.jsx's job.
// The test-price list is also needed by Manager from the Edit Order screen
// (adding a test to an already-billed order), so it isn't Front-Office-only.
router.get('/test-prices', requireScreen('billing', 'orders'), billingCtrl.listTestPrices);
router.get('/packages', requireScreen('billing'), billingCtrl.listPackages);
router.get('/payors', requireScreen('billing'), billingCtrl.listPayors);
router.get('/payors/:id/test-prices', requireScreen('billing'), billingCtrl.listPayorTestPrices);
router.post('/bills', requireScreen('billing'), billingCtrl.createBill);

// The Orders screen itself (list, print/receipt view, cancel & refund) is
// also usable by Manager, so they can reach the same screen to configure
// and use cancellation/refund without needing Front Office to do it for them.
router.get('/bills', requireScreen('billing', 'orders'), billingCtrl.listBills);
router.get('/bills/:id', requireScreen('billing', 'orders'), billingCtrl.getBill);
router.get('/bills/:id/audit', requireScreen('billing', 'orders'), billingCtrl.getBillAudit);
// Edit Order actions - each needs its own permission (Roles & Screens); ADMIN always has them.
router.put('/bills/:billId/items/:itemId/cancel', requireScreen('billing', 'orders'), requireScreen('order-refund'), billingCtrl.cancelBillItem);
router.post('/bills/:billId/items', requireScreen('billing', 'orders'), requireScreen('order-add-tests'), billingCtrl.addBillItem);
router.put('/bills/:billId/discount', requireScreen('billing', 'orders'), requireScreen('order-post-discount'), billingCtrl.applyPostBillingDiscount);
router.put('/bills/:billId/discounts/:discountId/cancel', requireScreen('billing', 'orders'), requireScreen('order-post-discount'), billingCtrl.cancelPostBillingDiscount);
router.post('/bills/:billId/due-payments', requireScreen('billing', 'orders'), requireScreen('order-due-collection'), billingCtrl.recordDuePayment);
router.post('/bills/:billId/share', requireScreen('billing', 'orders'), billingCtrl.shareBill);
// Outsourced reports (when Chief Admin has turned them on for the client).
router.get('/outsource-labs', requireScreen('billing', 'orders'), outsourceCtrl.listActiveLabs);
router.put('/bills/:billId/outsource', requireScreen('billing', 'orders'), outsourceCtrl.setBillLab);
router.post('/bills/:billId/outsource/report', requireScreen('billing', 'orders'), reportUpload.single('report'), outsourceCtrl.uploadReport);
router.delete('/bills/:billId/outsource/reports/:reportId', requireScreen('billing', 'orders'), outsourceCtrl.deleteReport);

module.exports = router;
