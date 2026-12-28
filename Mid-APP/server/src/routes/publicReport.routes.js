const router = require('express').Router();
const { publicReportLimiter } = require('../middleware/rateLimit');
const labCtrl = require('../controllers/lab.controller');

// No login: the link in a report's QR code (see getPublicReport).
router.get('/reports/:token', publicReportLimiter, labCtrl.getPublicReport);
router.get('/reports/:token/pdf', publicReportLimiter, labCtrl.getPublicReportPdf);
// The QR code on the bill receipt: that order's tests and which reports are ready.
router.get('/orders/:token', publicReportLimiter, labCtrl.getPublicOrder);

module.exports = router;
