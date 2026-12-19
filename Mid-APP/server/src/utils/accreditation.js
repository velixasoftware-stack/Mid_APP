const { AccreditationLogo, ClientTestAccreditation } = require('../models');

/** Today's date in India (YYYY-MM-DD) - logo dates are calendar days in IST. */
function istToday(now = new Date()) {
  return new Date(now.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

/** Whether a logo may be printed on a report approved on `day` (YYYY-MM-DD). */
function logoValidOn(logo, day) {
  if (!logo || !logo.active) return false;
  if (logo.validFrom && day < String(logo.validFrom).slice(0, 10)) return false;
  if (logo.validTo && day > String(logo.validTo).slice(0, 10)) return false;
  return true;
}

/**
 * The accreditation logo to fix on a test's report released now: the logo the
 * lab tagged the test with, if it is active and inside its dates today.
 * Returns { accreditationLogoName, accreditationLogoPath } (nulls when none).
 */
async function accreditationAtRelease(clientId, testId, now = new Date()) {
  const none = { accreditationLogoName: null, accreditationLogoPath: null };
  const tag = await ClientTestAccreditation.findOne({ where: { clientId, testId } });
  if (!tag) return none;
  const logo = await AccreditationLogo.findOne({ where: { id: tag.logoId, clientId } });
  if (!logoValidOn(logo, istToday(now))) return none;
  return { accreditationLogoName: logo.name, accreditationLogoPath: logo.imagePath };
}

module.exports = { istToday, logoValidOn, accreditationAtRelease };
