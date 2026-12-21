const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { loginLimiter, signupLimiter, locationLookupLimiter } = require('../middleware/rateLimit');
const {
  chiefAdminLogin, clientUserLogin, payorLogin, getLoginTenant, getLoginLocations, changeOwnPassword, logout,
} = require('../controllers/auth.controller');

router.post('/chief-admin/login', loginLimiter, chiefAdminLogin);
router.post('/login', loginLimiter, clientUserLogin);
router.post('/payor/login', loginLimiter, payorLogin); // the Payor Portal's own login
router.get('/tenant', locationLookupLimiter, getLoginTenant); // which lab this URL is
router.get('/tenant/locations', locationLookupLimiter, getLoginLocations); // the locations a username may log in at
// Self sign-up is switched off - new clients are created by Chief Admin only.
router.post('/self-register', (_req, res) => res.status(403).json({ message: 'Self sign-up is not available. Please contact Velixa to create your account.' }));
router.put('/change-password', authenticate, changeOwnPassword);
router.post('/logout', authenticate, logout);

module.exports = router;
