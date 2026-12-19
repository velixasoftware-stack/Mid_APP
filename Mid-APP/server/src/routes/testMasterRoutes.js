const multer = require('multer');
const { runWithActor, getCurrentActor } = require('../utils/auditContext');
const testCtrl = require('../controllers/testMaster.controller');
const titleCtrl = require('../controllers/patientTitle.controller');
const workflowCtrl = require('../controllers/workflow.controller');

// The Tests & Parameters sheet can be large: 50 MB, and the audit context is
// re-entered after multer so uploaded rows are stamped with who uploaded them.
const bigUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
function uploadSheet(req, res, next) {
  const actor = getCurrentActor();
  bigUpload.single('file')(req, res, (err) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: 'File is larger than 50 MB - please split it into smaller sheets.' });
    return err ? next(err) : runWithActor(actor, next);
  });
}

/**
 * Test Master, Patient Titles and Test Removal routes - one list, mounted for
 * a lab (/api/masters, its own masters) and for Chief Admin
 * (/api/admin/masters = the central master, /api/admin/masters/labs/:labId =
 * that lab's), so both always have exactly the same options.
 */
function addTestMasterRoutes(router) {
  router.get('/groups', testCtrl.listTestGroups);
  router.post('/groups', testCtrl.createTestGroup);
  router.get('/tests', testCtrl.listTests);
  router.post('/tests', testCtrl.createTest);
  router.post('/tests/bulk', testCtrl.bulkTestAction); // activate / deactivate / delete several
  router.get('/tests/template', testCtrl.downloadTemplate); // Excel template / export
  router.post('/tests/upload/preview', uploadSheet, testCtrl.previewUpload);
  router.post('/tests/upload/commit', uploadSheet, testCtrl.commitUpload);
  router.put('/tests/:id', testCtrl.updateTest);
  // NABL / accreditation per test (a lab's own Test Master only).
  router.get('/accreditation-logos', testCtrl.listLabAccreditationLogos);
  // Workflow Configuration per test group (lab Admin, or Chief Admin for a lab).
  router.get('/workflows', workflowCtrl.listWorkflows);
  router.put('/workflows', workflowCtrl.saveWorkflow);
  router.post('/workflows/reset', workflowCtrl.resetWorkflow);
  router.put('/tests/:id/accreditation', testCtrl.setTestAccreditation);
  router.get('/tests/:id/usage', testCtrl.testUsage);
  router.delete('/tests/:id', testCtrl.deleteTest);
  router.post('/tests/:testId/parameters', testCtrl.addParameter);
  router.post('/tests/:testId/parameters/:parameterId/assign', testCtrl.assignParameter);
  router.put('/tests/:testId/parameter-order', testCtrl.reorderParameters);
  router.put('/tests/:testId/parameters/:parameterId/sequence', testCtrl.setParameterSequence);
  router.delete('/tests/:testId/parameters/:parameterId', testCtrl.removeParameter);
  router.post('/tests/:testId/parameters/:parameterId/restore', testCtrl.restoreHiddenParameter);
  router.put('/parameters/:parameterId', testCtrl.updateParameterDetails); // name / unit / method / description
  router.post('/parameters/:parameterId/ranges', testCtrl.addNormalRange);
  router.delete('/parameters/:parameterId/ranges/:rangeId', testCtrl.deleteNormalRange);
  router.put('/parameters/:parameterId/ranges/:rangeId', testCtrl.updateNormalRange); // edit one age/gender row
  router.put('/parameters/:parameterId/ranges/:rangeId/text', testCtrl.updateNormalRange); // just its printed text
  router.put('/parameters/:parameterId/normal-range-text', testCtrl.setNormalRangeText); // printed reference range
  router.delete('/parameters/:parameterId/customization', testCtrl.resetParameterRanges);

  // A lab's copy of tests from the central master.
  router.get('/central-tests', testCtrl.listCentralTests);
  router.post('/central-tests/copy', testCtrl.copyFromCentral);

  // Patient titles (Mr./Mrs./...) offered in the billing screen
  router.get('/patient-titles', titleCtrl.listPatientTitles);
  router.post('/patient-titles', titleCtrl.createPatientTitle);
  router.post('/patient-titles/defaults', titleCtrl.addDefaultPatientTitles);
  router.put('/patient-titles/:id', titleCtrl.updatePatientTitle);
  router.delete('/patient-titles/:id', titleCtrl.deletePatientTitle);
  return router;
}

module.exports = { addTestMasterRoutes };
