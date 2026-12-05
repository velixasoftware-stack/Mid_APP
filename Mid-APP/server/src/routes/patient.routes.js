const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen, requireClientAdmin } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const patientCtrl = require('../controllers/patient.controller');
const titleCtrl = require('../controllers/patientTitle.controller');

router.use(authenticate, requireActiveSubscription, requireScreen('billing'));

router.post('/', patientCtrl.createPatient);
router.put('/:id', patientCtrl.updatePatient);
router.get('/', patientCtrl.listPatients);
router.get('/lookup', patientCtrl.lookupPatient);
router.get('/titles', titleCtrl.listPatientTitles); // Chief Admin's title list for the billing dropdown

module.exports = router;
