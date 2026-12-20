const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen, requireClientAdmin } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const labCtrl = require('../controllers/lab.controller');

router.use(authenticate, requireActiveSubscription, requireScreen('lab', 'barcode-receive', 'sample-send', 'wf-collection', 'wf-accession', 'wf-grossing', 'wf-result-entry', 'wf-quality-review', 'wf-doctor-approval'));

router.get('/samples', labCtrl.listSamples);
router.get('/samples/:id', labCtrl.getSample);
router.post('/samples/:id/collect', labCtrl.collectSample);
router.post('/bills/:billId/collect', labCtrl.collectSamples);
router.post('/receive', labCtrl.receiveSamples);
// Sample Send: bunches of samples sent to the location that processes them.
const sendCtrl = require('../controllers/sampleSend.controller');
router.get('/send/pending', requireScreen('sample-send', 'lab'), sendCtrl.pendingSend);
router.post('/send', requireScreen('sample-send', 'lab'), sendCtrl.sendSamples);
router.get('/send/batches', requireScreen('sample-send', 'barcode-receive', 'lab'), sendCtrl.listBatches);
router.get('/send/batches/:id', requireScreen('sample-send', 'barcode-receive', 'lab'), sendCtrl.getBatch);
router.get('/label-config', require('../controllers/labIntegration.controller').labelConfigForLab);
router.post('/samples/:id/results', labCtrl.enterResults);
router.post('/samples/:id/verify', labCtrl.verifySample);
// Test-group workflow steps (each also checks the step's own screen).
router.post('/samples/:id/accession', labCtrl.accessionSample);
router.post('/samples/:id/grossing', labCtrl.grossSample);
router.post('/samples/:id/send-back', labCtrl.sendBackSample);
router.post('/samples/:id/release', labCtrl.releaseSample);
router.put('/samples/:id/revoke', labCtrl.revokeReport);
router.put('/bills/:billId/revoke', labCtrl.revokeReports);
router.get('/bills/:billId/previous-results', labCtrl.getPreviousResults);

module.exports = router;
