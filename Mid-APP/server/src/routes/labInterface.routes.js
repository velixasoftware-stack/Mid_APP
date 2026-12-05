const express = require('express');
const { interfaceLimiter } = require('../middleware/rateLimit');
const ctrl = require('../controllers/labInterface.controller');

const router = express.Router();

// The lab's interface middleware (Mirth Connect etc.) - API key, no user login.
router.use(interfaceLimiter, ctrl.requireInterfaceKey);

router.get('/orders', ctrl.listOrders);
router.get('/orders/:barcode', ctrl.getOrder);
router.post('/results', ctrl.postResults);
// HL7 v2 arrives as plain text, not JSON.
router.post('/hl7', express.text({ type: () => true, limit: '1mb' }), ctrl.postHl7);

module.exports = router;
