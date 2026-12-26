const router = require('express').Router();
const multer = require('multer');
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const c = require('../controllers/histo.controller');

// Histopathology: the case life cycle for histopathology tests (Test Master "Is Histopathology").
const ANY = ['hp-worklist', 'hp-accession', 'hp-processing', 'hp-report', 'hp-verify', 'hp-authenticate'];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

const { histoOn } = require('../utils/radiology');

router.use(authenticate, requireActiveSubscription);
// Only for labs the Chief Admin switched the Histopathology module on for.
router.use(async (req, res, next) => {
  if (!req.user?.clientId || !(await histoOn(req.user.clientId))) return res.status(403).json({ message: 'The Histopathology module is not enabled for this lab' });
  return next();
});

router.get('/summary', requireScreen(...ANY), c.summary);
router.get('/cases', requireScreen(...ANY), c.listCases);
router.get('/cases/:id', requireScreen(...ANY), c.getCase);
router.put('/cases/:id/assign', requireScreen('hp-worklist', 'hp-accession', 'hp-report'), c.assign);
router.put('/cases/:id/specimen', requireScreen('hp-worklist', 'hp-accession'), c.editSpecimen);
// Saved pathologists (with their department) and the departments.
const MANAGE = ['hp-worklist', 'hp-accession', 'hp-report'];
router.get('/departments', requireScreen(...ANY), c.listDepartments);
router.post('/departments', requireScreen(...MANAGE), c.saveDepartment);
router.put('/departments/:id', requireScreen(...MANAGE), c.saveDepartment);
router.get('/pathologists', requireScreen(...ANY), c.listPathologists);
router.post('/pathologists', requireScreen(...MANAGE), c.savePathologist);
router.put('/pathologists/:id', requireScreen(...MANAGE), c.savePathologist);
router.post('/cases/:id/accession', requireScreen('hp-accession'), c.accession);
router.post('/cases/:id/gross', requireScreen('hp-accession'), c.gross);
router.post('/cases/:id/bench', requireScreen('hp-processing'), c.bench);
router.post('/bench/complete', requireScreen('hp-processing'), c.benchComplete);
router.post('/cases/:id/report', requireScreen('hp-report'), c.saveReport);
router.post('/cases/:id/verify', requireScreen('hp-verify', 'hp-authenticate'), c.verify);
router.post('/cases/:id/authenticate', requireScreen('hp-authenticate'), c.authenticate);
router.post('/cases/:id/send-back', requireScreen('hp-processing', 'hp-report', 'hp-verify', 'hp-authenticate'), c.sendBack);
router.post('/cases/:id/files', requireScreen('hp-accession', 'hp-processing', 'hp-report', 'hp-verify'), upload.single('file'), c.addFile);
router.delete('/cases/:id/files', requireScreen('hp-accession', 'hp-processing', 'hp-report', 'hp-verify'), c.removeFile);
router.post('/images', requireScreen('hp-report', 'hp-verify', 'hp-authenticate'), upload.single('image'), c.uploadImage);

module.exports = router;
