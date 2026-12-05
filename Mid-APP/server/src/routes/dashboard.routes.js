const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const dashboardCtrl = require('../controllers/dashboard.controller');

// Any lab user may see the home page; the controller decides which figures
// (money only with Billing or Reports).
const anyLabUser = (req, res, next) => (req.user?.type === 'CLIENT_USER'
  ? next()
  : res.status(403).json({ message: 'Client user access required' }));

router.get('/home', authenticate, anyLabUser, dashboardCtrl.home);

module.exports = router;
