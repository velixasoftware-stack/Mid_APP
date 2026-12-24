const router = require('express').Router();

router.use('/auth', require('./auth.routes'));
router.use('/clients', require('./client.routes'));
router.use('/locations', require('./location.routes'));
router.use('/payments', require('./payment.routes'));
router.use('/masters', require('./master.routes'));
router.use('/test-config', require('./testConfig.routes'));
// Chief Admin: the central master, or any lab's masters (same options as the lab).
router.use('/admin/masters', require('./adminMaster.routes'));
// No global (Chief Admin) Test Master or cross-client setup copy: each lab
// owns its masters and manages them on its own URL (see master.routes.js).
router.use('/admin/removed-parameters', require('./removedParameters.routes'));
router.use('/chief-admin-role-screens', require('./chiefAdminRoleScreen.routes'));
router.use('/doctor-commission', require('./doctorCommission.routes'));
router.use('/admin/client-notifications', require('./clientNotification.routes'));
router.use('/interface/v1', require('./labInterface.routes')); // analyzer middleware (API key)
router.use('/admin/lab-integration', require('./labIntegration.routes'));
router.use('/analyzer-setup', require('./analyzerSetup.routes')); // the lab's own Analyser Setup (module on)
router.use('/chief-admin-users', require('./chiefAdminUser.routes'));
router.use('/patients', require('./patient.routes'));
router.use('/doctors', require('./doctor.routes'));
router.use('/billing', require('./billing.routes'));
router.use('/billing-settings', require('./billingSettings.routes'));
router.use('/lab', require('./lab.routes'));
router.use('/radiology', require('./radiology.routes'));
router.use('/culture', require('./culture.routes')); // Microbiology culture workflow
router.use('/histo', require('./histo.routes')); // Histopathology case workflow
router.use('/report-view', require('./reportView.routes'));
router.use('/reports', require('./report.routes'));
router.use('/dashboard', require('./dashboard.routes')); // lab home page numbers
router.use('/public', require('./publicReport.routes')); // no login - report QR links
router.use('/app', require('./appDownload.routes').router); // no login - Android app download
router.use('/tickets', require('./ticket.routes'));
router.use('/branding', require('./branding.routes'));
router.use('/notification-settings', require('./notificationSettings.routes'));
router.use('/notification-templates', require('./notificationTemplate.routes'));
router.use('/role-screen-defaults', require('./roleScreenDefault.routes'));
router.use('/role-screens', require('./roleScreen.routes'));
router.use('/client-admin', require('./clientAdmin.routes')); // the lab's own users and roles
router.use('/payor-invoices', require('./payorInvoice.routes'));
router.use('/payor-portal', require('./payorPortal.routes')); // a payor's own login: book + print reports
router.use('/announcements', require('./announcement.routes'));

module.exports = router;
