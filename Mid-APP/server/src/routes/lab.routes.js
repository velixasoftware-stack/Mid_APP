const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen, requireClientAdmin } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const labCtrl = require('../controllers/lab.controller');

router.use(authenticate, requireActiveSubscription, requireScreen('lab', 'barcode-receive'));

router.get('/samples', labCtrl.listSamples);
router.get('/samples/:id', labCtrl.getSample);
router.post('/samples/:id/collect', labCtrl.collectSample);
router.post('/bills/:billId/collect', labCtrl.collectSamples);
router.post('/receive', labCtrl.receiveSamples);
router.get('/label-config', require('../controllers/labIntegration.controller').labelConfigForLab);
router.post('/samples/:id/results', labCtrl.enterResults);
router.post('/samples/:id/verify', labCtrl.verifySample);
router.post('/samples/:id/release', labCtrl.releaseSample);
router.put('/samples/:id/revoke', labCtrl.revokeReport);
router.put('/bills/:billId/revoke', labCtrl.revokeReports);
router.get('/bills/:billId/previous-results', labCtrl.getPreviousResults);

module.exports = router;
