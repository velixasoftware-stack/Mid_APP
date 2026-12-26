const router = require('express').Router();
const multer = require('multer');
const { authenticate } = require('../middleware/auth.middleware');
const { requireClientAdmin } = require('../middleware/role.middleware');
const ctrl = require('../controllers/clientAdmin.controller');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

// The lab's own ADMIN (or Chief Admin signed in on the lab's URL) manages its
// users and roles here. No subscription gate: an unpaid lab can still fix its logins.
router.use(authenticate, requireClientAdmin);

router.get('/roles', ctrl.listRoles);
router.post('/roles', ctrl.createRole);
router.put('/roles/:id', ctrl.updateRole);
router.delete('/roles/:id', ctrl.deleteRole);

router.get('/users', ctrl.listUsers);
router.post('/users', ctrl.createUser);
router.put('/users/:id', ctrl.updateUser);
router.put('/users/:id/password', ctrl.resetPassword);
router.post('/users/:id/signature', upload.single('signature'), ctrl.uploadSignature);

router.get('/departments', ctrl.listDepartments);
router.post('/departments', ctrl.saveDepartment);
router.put('/departments/:id', ctrl.saveDepartment);

router.get('/locations', ctrl.listLocations);
router.post('/locations', ctrl.createLocation);
router.put('/locations/:id', ctrl.updateLocation);
router.get('/processing-locations', ctrl.listProcessingLocations);
router.put('/processing-locations', ctrl.setProcessingLocation);

module.exports = router;
