const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const c = require('../controllers/radiology.controller');

// Radiology module (radiology tests: Test Master "Is Radiology").
const ANY = ['rad-setup', 'rad-prep', 'rad-acquisition', 'rad-reporting', 'rad-approval', 'rad-queue', 'rad-display', 'rad-patients'];
const { radiologyOn } = require('../utils/radiology');

router.use(authenticate, requireActiveSubscription);
// Only for labs the Chief Admin switched the Radiology module on for.
router.use(async (req, res, next) => {
  if (!req.user?.clientId || !(await radiologyOn(req.user.clientId))) return res.status(403).json({ message: 'The Radiology module is not enabled for this lab' });
  return next();
});

// Slots: the billing calendar and Edit Order's Add Test use these too.
router.get('/slots', requireScreen('billing', 'orders', 'order-add-tests', ...ANY), c.getSlots);

router.get('/modalities', requireScreen(...ANY), c.listModalities);
router.put('/modalities', requireScreen('rad-setup'), c.saveModality);

router.get('/orders', requireScreen(...ANY), c.listOrders);
router.get('/patients', requireScreen('rad-patients'), c.listPatients);
router.post('/orders/:id/revoke', requireScreen('rad-revoke'), c.revoke);
router.get('/orders/:id', requireScreen(...ANY), c.getOrder);
router.post('/orders/:id/prepare', requireScreen('rad-prep'), c.prepare);
router.post('/orders/:id/acquire', requireScreen('rad-acquisition'), c.acquire);
router.post('/orders/:id/report', requireScreen('rad-reporting'), c.saveReport);
router.post('/orders/:id/approve', requireScreen('rad-approval'), c.approve);
router.post('/orders/:id/send-back', requireScreen('rad-approval'), c.sendBack);

const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const WRITERS = ['rad-reporting', 'rad-approval', 'rad-setup'];
router.get('/templates', requireScreen(...WRITERS), c.listTemplates);
router.post('/templates', requireScreen(...WRITERS), c.saveTemplate);
router.put('/templates/:id', requireScreen(...WRITERS), c.saveTemplate);
router.delete('/templates/:id', requireScreen(...WRITERS), c.deleteTemplate);
router.post('/images', requireScreen(...WRITERS), upload.single('image'), c.uploadImage);

router.get('/queue', requireScreen('rad-queue', 'rad-display'), c.getQueue);
router.post('/queue/call-next', requireScreen('rad-queue'), c.callNext);
router.post('/orders/:id/queue', requireScreen('rad-queue'), c.queueAction);

module.exports = router;
