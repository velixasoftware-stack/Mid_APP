const router = require('express').Router();
const multer = require('multer');
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen, requireClientAdmin } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const { addTestMasterRoutes } = require('./testMasterRoutes');
const priceCtrl = require('../controllers/clientTestPrice.controller');
const packageCtrl = require('../controllers/package.controller');
const payorCtrl = require('../controllers/payor.controller');
const payorPortalCtrl = require('../controllers/payorPortal.controller');


const upload = multer({ storage: multer.memoryStorage() });

router.use(authenticate, requireActiveSubscription, requireScreen('masters', 'payors'));

// Test Master and Patient Titles - this lab's own (every lab starts empty;
// tests can be copied in from the central master). Same list as Chief Admin's.
addTestMasterRoutes(router);

// Client-wise test pricing for the logged-in client
router.get('/client-test-price', priceCtrl.listPrices);
router.put('/client-test-price', priceCtrl.setPrice);
router.get('/client-test-price/template', priceCtrl.downloadTemplate);
router.post('/client-test-price/upload/preview', upload.single('file'), priceCtrl.previewUpload);
router.post('/client-test-price/upload/commit', priceCtrl.commitUpload);
router.put('/client-test-price/:testId/status', priceCtrl.setPriceStatus);

// Packages (client-wise bundles of tests with their own price)
router.get('/packages', packageCtrl.listPackages);
router.post('/packages', packageCtrl.createPackage);
router.put('/packages/:id', packageCtrl.updatePackage);
router.get('/packages/template', packageCtrl.downloadTemplate);
router.post('/packages/upload/preview', upload.single('file'), packageCtrl.previewUpload);
router.post('/packages/upload/commit', packageCtrl.commitUpload);

// Payors (third parties billed monthly - corporate/TPA/insurer) and their
// negotiated per-test prices
router.get('/payors', payorCtrl.listPayors);
router.get('/payors/next-code', payorCtrl.getNextPayorCode);
router.post('/payors', payorCtrl.createPayor);
router.put('/payors/:id', payorCtrl.updatePayor);
router.get('/payors/:id/test-prices', payorCtrl.listPayorTestPrices);
router.put('/payors/:id/test-prices', payorCtrl.setPayorTestPrice);
router.get('/payors/:id/test-prices/template', payorCtrl.downloadPayorPriceTemplate);
router.post('/payors/:id/test-prices/upload/preview', upload.single('file'), payorCtrl.previewPayorPriceUpload);
router.post('/payors/:id/test-prices/upload/commit', payorCtrl.commitPayorPriceUpload);
// The payor's own logins for the Payor Portal.
router.get('/payors/:id/users', payorPortalCtrl.listPayorUsers);
router.post('/payors/:id/users', payorPortalCtrl.createPayorUser);
router.put('/payor-users/:userId', payorPortalCtrl.updatePayorUser);

module.exports = router;
