const express = require('express');
const { authenticate, requireChiefAdminScreen, clientsAssignedToRequester } = require('../middleware/auth.middleware');
const { Client } = require('../models');
const { addTestMasterRoutes } = require('./testMasterRoutes');

/**
 * Chief Admin's Test Master / Patient Titles / Test Removal:
 * - /api/admin/masters/...              the central master (no lab);
 * - /api/admin/masters/labs/:labId/...  that lab's own masters, with the
 *   same options the lab itself has.
 * ADMIN, or a sales role given the screen (Sales Role Screens).
 */
const router = express.Router();
router.use(authenticate, requireChiefAdminScreen('masters', 'patient-titles', 'test-removal'));

const labRouter = addTestMasterRoutes(express.Router({ mergeParams: true }));
router.use('/labs/:labId', async (req, res, next) => {
  const lab = await Client.findByPk(Number(req.params.labId) || 0, { attributes: ['id'] });
  if (!lab) return res.status(404).json({ message: 'Lab not found' });
  // Sales staff: only the labs assigned to them.
  if (!(await clientsAssignedToRequester(req, [lab.id]))) return res.status(403).json({ message: 'This lab is not assigned to you' });
  req.masterClientId = lab.id;
  return next();
}, labRouter);

const centralRouter = addTestMasterRoutes(express.Router());
router.use('/', (req, res, next) => { req.masterClientId = null; next(); }, centralRouter);

module.exports = router;
