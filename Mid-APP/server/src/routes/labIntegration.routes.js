const router = require('express').Router();
const { authenticate, requireChiefAdminRole, clientsAssignedToRequester } = require('../middleware/auth.middleware');
const { CHIEF_ADMIN_ROLES } = require('../utils/roles');
const ctrl = require('../controllers/labIntegration.controller');

// Lab Integration (analyzer interface + barcode labels): Chief Admin with the
// Admin role, or a Marketing Lead - who can only open clients assigned to them.
router.use(authenticate, requireChiefAdminRole(CHIEF_ADMIN_ROLES.ADMIN, CHIEF_ADMIN_ROLES.MARKETING_LEAD));
router.use('/:clientId', async (req, res, next) => {
  if (await clientsAssignedToRequester(req, [req.params.clientId])) return next();
  return res.status(403).json({ message: 'This client is not assigned to you' });
});

router.get('/:clientId', ctrl.getConfig);
router.put('/:clientId', ctrl.saveConfig);
router.post('/:clientId/api-key', ctrl.generateKey);
router.post('/:clientId/instruments', ctrl.saveInstrument);
router.put('/:clientId/instruments/:instrumentId', ctrl.saveInstrument);
router.delete('/:clientId/instruments/:instrumentId', ctrl.deleteInstrument);
router.get('/:clientId/instruments/:instrumentId/codes', ctrl.getCodes);
router.put('/:clientId/instruments/:instrumentId/codes', ctrl.saveCodes);
router.get('/:clientId/logs', ctrl.listLogs);

module.exports = router;
