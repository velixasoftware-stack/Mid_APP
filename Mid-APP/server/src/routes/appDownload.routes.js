const router = require('express').Router();
const { StoredFile } = require('../models');
const { publicReportLimiter } = require('../middleware/rateLimit');

// The Android app (Flutter) - the login page's "Download Android app" link.
// The APK is kept in the database (StoredFile 'app/VelixaLIMS.apk'), so a new
// version is published by uploading it (mobile_app/publish-apk.js)
// without redeploying the website.
const APK_PATH = 'app/VelixaLIMS.apk';

// The APK is large (~60 MB): keep one copy in memory and reload it only when a
// new version is published (updatedAt changes), instead of pulling it from the
// database on every download.
let cached = null; // { stamp, data }

router.get('/android', publicReportLimiter, async (req, res) => {
  const meta = await StoredFile.findOne({ where: { path: APK_PATH }, attributes: ['id', 'updatedAt'] });
  // Normally the APK ships with the website (client/public/downloads).
  if (!meta) return res.redirect('/downloads/VelixaLIMS.apk');
  const stamp = new Date(meta.updatedAt).getTime();
  if (!cached || cached.stamp !== stamp) {
    const file = await StoredFile.findByPk(meta.id, { attributes: ['data'] });
    cached = { stamp, data: file.data };
  }
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="VelixaLIMS.apk"');
  res.setHeader('Content-Length', cached.data.length);
  res.setHeader('Cache-Control', 'no-cache');
  return res.end(cached.data);
});

module.exports = { router, APK_PATH };
