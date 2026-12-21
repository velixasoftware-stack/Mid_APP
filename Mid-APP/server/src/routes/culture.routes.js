const router = require('express').Router();
const multer = require('multer');
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const c = require('../controllers/culture.controller');

// Microbiology: the culture workflow for culture tests (Test Master "Is Culture").
const ANY = ['mb-worklist', 'mb-result', 'mb-verify', 'mb-authenticate', 'mb-setup'];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const { cultureOn } = require('../utils/radiology');

router.use(authenticate, requireActiveSubscription);
// Only for labs the Chief Admin switched the Microbiology (culture) module on for.
router.use(async (req, res, next) => {
  if (!req.user?.clientId || !(await cultureOn(req.user.clientId))) return res.status(403).json({ message: 'The Microbiology (culture) module is not enabled for this lab' });
  return next();
});

router.get('/summary', requireScreen(...ANY), c.summary);
router.get('/samples', requireScreen(...ANY), c.listSamples);
router.get('/samples/:id', requireScreen(...ANY), c.getSample);
router.post('/samples/:id/process', requireScreen('mb-worklist'), c.processSample);
router.post('/samples/:id/incubation', requireScreen('mb-worklist', 'mb-result'), c.saveIncubation);
router.post('/samples/:id/result', requireScreen('mb-result'), c.saveResult);
router.post('/samples/:id/verify', requireScreen('mb-verify'), c.verify);
router.post('/samples/:id/authenticate', requireScreen('mb-authenticate'), c.authenticate);
router.post('/samples/:id/send-back', requireScreen('mb-verify', 'mb-authenticate'), c.sendBack);
router.post('/samples/:id/images', requireScreen('mb-worklist', 'mb-result', 'mb-verify'), upload.single('image'), c.addImage);
router.delete('/samples/:id/images', requireScreen('mb-worklist', 'mb-result', 'mb-verify'), c.removeImage);

router.get('/masters', requireScreen(...ANY), c.listMasters);
router.post('/masters/defaults', requireScreen('mb-setup'), c.loadDefaults);
router.post('/masters', requireScreen('mb-setup'), c.saveMaster);
router.put('/masters/:id', requireScreen('mb-setup'), c.saveMaster);
router.delete('/masters/:id', requireScreen('mb-setup'), c.deleteMaster);

module.exports = router;
