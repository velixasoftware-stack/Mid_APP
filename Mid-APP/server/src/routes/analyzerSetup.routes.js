const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const { Client } = require('../models');
const ctrl = require('../controllers/labIntegration.controller');

// Analyser Setup: the lab's own analyzer interface (API key, instruments, code
// map, log) - the same setup Chief Admin has under Lab Integration, for this lab
// only. Only while Chief Admin has the Analyser Interface module on for the lab.
router.use(authenticate, requireActiveSubscription, requireScreen('analyzer-setup'));
router.use(async (req, res, next) => {
  const lab = await Client.findByPk(req.user.clientId, { attributes: ['analyzerEnabled'] });
  if (!lab?.analyzerEnabled) return res.status(403).json({ message: 'The Analyser Interface module is not enabled for this lab' });
  return next();
});

/** Runs a Lab Integration handler for the signed-in user's own lab. */
const own = (fn) => (req, res) => {
  req.params.clientId = String(req.user.clientId);
  return fn(req, res);
};

router.get('/', own(ctrl.getConfig));
// The lab's interface on/off and its barcode label printer settings.
router.put('/', (req, res, next) => { req.body = { interfaceEnabled: req.body?.interfaceEnabled, labels: req.body?.labels }; next(); }, own(ctrl.saveConfig));
router.post('/api-key', own(ctrl.generateKey));
router.post('/instruments', own(ctrl.saveInstrument));
router.put('/instruments/:instrumentId', own(ctrl.saveInstrument));
router.delete('/instruments/:instrumentId', own(ctrl.deleteInstrument));
router.get('/instruments/:instrumentId/codes', own(ctrl.getCodes));
router.put('/instruments/:instrumentId/codes', own(ctrl.saveCodes));
router.get('/logs', own(ctrl.listLogs));

module.exports = router;
