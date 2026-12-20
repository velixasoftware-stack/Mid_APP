const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { requireScreen, requireClientAdmin } = require('../middleware/role.middleware');
const { requireActiveSubscription } = require('../middleware/subscription.middleware');
const patientCtrl = require('../controllers/patient.controller');
const titleCtrl = require('../controllers/patientTitle.controller');

router.use(authenticate, requireActiveSubscription);

// Changing a patient's details (Orders > Edit) is its own permission.
router.put('/:id', requireScreen('order-edit-patient'), patientCtrl.updatePatient);
router.use(requireScreen('billing'));
router.post('/', patientCtrl.createPatient);
router.get('/', patientCtrl.listPatients);
router.get('/lookup', patientCtrl.lookupPatient);
router.get('/titles', titleCtrl.listPatientTitles); // Chief Admin's title list for the billing dropdown

module.exports = router;
