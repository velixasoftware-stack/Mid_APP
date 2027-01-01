const router = require('express').Router();
const multer = require('multer');
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen, requireClientAdmin } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const ctrl = require('../controllers/clientBranding.controller');
const outsourceCtrl = require('../controllers/outsource.controller');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

router.use(authenticate, requireActiveSubscription, requireScreen('report-branding'));

router.get('/', ctrl.getBranding);
router.post('/', upload.fields([{ name: 'logo', maxCount: 1 }, { name: 'letterhead', maxCount: 1 }]), ctrl.uploadBranding);

// Accreditation logos (NABL etc.) - several, each with Active and Valid From/To.
router.get('/accreditation-logos', ctrl.listAccreditationLogos);
router.post('/accreditation-logos', upload.single('image'), ctrl.createAccreditationLogo);
router.put('/accreditation-logos/:id', upload.single('image'), ctrl.updateAccreditationLogo);

router.get('/doctors', ctrl.listDoctorUsers);
router.put('/doctors/:userId', ctrl.setDoctorDesignation);
router.post('/doctors/:userId/signature', upload.single('signature'), ctrl.uploadDoctorSignature);
// Outside labs this lab sends tests to, each with its own letterhead.
router.get('/outsource-labs', outsourceCtrl.listLabs);
router.post('/outsource-labs', upload.single('letterhead'), outsourceCtrl.createLab);
router.put('/outsource-labs/:id', upload.single('letterhead'), outsourceCtrl.updateLab);

module.exports = router;
