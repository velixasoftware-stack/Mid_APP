require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
require('express-async-errors'); // makes thrown/rejected errors in async route handlers reach the error middleware instead of crashing the process
const cors = require('cors');
const helmet = require('helmet');
const { sequelize, Role } = require('./models');
const { ALL_ROLES, ALL_CHIEF_ADMIN_ROLES } = require('./utils/roles');
const routes = require('./routes');
const { expireOverdueSubscriptions } = require('./controllers/subscription.controller');
const { backfillSystemUsers } = require('./controllers/client.controller');
const { ensureFirstChiefAdmin } = require('./controllers/chiefAdminUser.controller');
const { dropStaleDiskCopy, serveStoredFile, backfillStoredFiles } = require('./utils/fileStore');

const app = express();
const UPLOAD_ROOT = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(UPLOAD_ROOT, { recursive: true });

app.use(helmet({
  // Disabled: the default CSP would block the Razorpay checkout script and
  // other external resources this app loads; a tuned CSP can be added later
  // if needed.
  contentSecurityPolicy: false,
  // Disabled: the client (Netlify) and this API are served from different
  // origins, and the client needs to load /uploads images (logos,
  // letterheads, signatures) cross-origin - the default policy would block that.
  crossOriginResourcePolicy: false,
}));
// Every lab has its own origin (care.thevelixa.in, mani.thevelixa.in ...), so
// any https subdomain of TENANT_BASE_DOMAIN is allowed, plus CLIENT_URL and
// localhost for development. maxAge lets the browser reuse its CORS check for 2 hours.
const { BASE_DOMAIN } = require('./utils/tenant');
const extraOrigins = (process.env.CLIENT_URL || '').split(',').map((o) => o.trim()).filter(Boolean);
function allowedOrigin(origin) {
  if (!origin) return true; // same-origin / server-to-server
  if (extraOrigins.includes(origin)) return true;
  try {
    const { protocol, hostname } = new URL(origin);
    if (hostname === 'localhost' || hostname.endsWith('.localhost')) return true;
    return protocol === 'https:' && (hostname === BASE_DOMAIN || hostname.endsWith(`.${BASE_DOMAIN}`));
  } catch {
    return false;
  }
}
app.use(cors({ origin: (origin, cb) => cb(null, allowedOrigin(origin)), maxAge: 7200 }));
app.use(express.json({
  verify: (req, _res, buf) => { req.rawBody = buf.toString(); },
}));
app.use('/uploads', dropStaleDiskCopy, express.static(UPLOAD_ROOT), serveStoredFile); // disk cache first, then the database copy

app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.use('/api', routes);

// In production the built React app (app/client/dist) is served by this same
// process, so the whole thing is reachable at one URL - no separate static
// host or CORS setup needed. Any path that isn't /api or /uploads falls
// through to index.html so React Router can handle client-side routes.
const CLIENT_DIST = path.join(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(CLIENT_DIST)) {
  // Vite's /assets files carry a content hash in their name, so a browser can
  // keep them for a year - a new build gets new names. index.html must always
  // be re-checked so a deploy is picked up; the logos/icons can sit a day.
  app.use(express.static(CLIENT_DIST, {
    setHeaders(res, filePath) {
      if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
      else res.setHeader('Cache-Control', 'public, max-age=86400');
    },
  }));
  app.get(/^(?!\/api|\/uploads).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
}

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ message: err.message || 'Internal server error' });
});

const PORT = process.env.PORT || 4000;

async function start() {
  await sequelize.authenticate();
  await sequelize.sync(); // dev convenience; use real migrations in production
  // Sample Send arrives: samples already on their way to another location before
  // it existed count as sent, so they are not held back (once, when the column is new).
  // Analyser Interface module arrives: labs whose analyzer interface is already on keep it (once, when the column is new).
  const [[analyzerCol]] = await sequelize.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'client' AND column_name = 'analyzerEnabled'");
  const [[sendCol]] = await sequelize.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'sample' AND column_name = 'sentAt'");
  // sync() above never alters an already-existing table, so a column added to a model after the
  // table was first created has to be added out-of-band here — idempotent, safe to run every boot.
  // Sent as one batched query (one round trip) instead of one query per
  // column - each round trip to a far-away database adds to every cold start.
  await sequelize.query([
    'ALTER TABLE parameter_master ADD COLUMN IF NOT EXISTS method VARCHAR(255)',
    'ALTER TABLE bill ADD COLUMN IF NOT EXISTS payments JSONB', // split payment at billing
    // Ref Doctor master
    'ALTER TABLE referral_doctor ADD COLUMN IF NOT EXISTS "doctorCode" VARCHAR(30)',
    'ALTER TABLE referral_doctor ADD COLUMN IF NOT EXISTS qualification VARCHAR(255)',
    'ALTER TABLE referral_doctor ADD COLUMN IF NOT EXISTS hospital VARCHAR(255)',
    'ALTER TABLE referral_doctor ADD COLUMN IF NOT EXISTS email VARCHAR(255)',
    'ALTER TABLE referral_doctor ADD COLUMN IF NOT EXISTS whatsapp VARCHAR(20)',
    'ALTER TABLE referral_doctor ADD COLUMN IF NOT EXISTS address VARCHAR(255)',
    'ALTER TABLE referral_doctor ADD COLUMN IF NOT EXISTS "sendEmail" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE referral_doctor ADD COLUMN IF NOT EXISTS "sendWhatsApp" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE referral_doctor ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true',
    'CREATE UNIQUE INDEX IF NOT EXISTS referral_doctor_client_code ON referral_doctor ("clientId", "doctorCode") WHERE "doctorCode" IS NOT NULL',
    'ALTER TABLE referral_doctor ADD COLUMN IF NOT EXISTS "salesUserId" INTEGER',
    // Payor master: same fields as a Ref Doctor
    'ALTER TABLE payor ADD COLUMN IF NOT EXISTS "payorCode" VARCHAR(30)',
    'ALTER TABLE payor ADD COLUMN IF NOT EXISTS whatsapp VARCHAR(20)',
    'ALTER TABLE payor ADD COLUMN IF NOT EXISTS "sendEmail" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE payor ADD COLUMN IF NOT EXISTS "sendWhatsApp" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE payor ADD COLUMN IF NOT EXISTS "salesUserId" INTEGER',
    'CREATE UNIQUE INDEX IF NOT EXISTS payor_client_code ON payor ("clientId", "payorCode") WHERE "payorCode" IS NOT NULL',
    // Accreditation logo fixed on each report at release (NABL etc.).
    'ALTER TABLE report ADD COLUMN IF NOT EXISTS "accreditationLogoName" VARCHAR(255)',
    'ALTER TABLE report ADD COLUMN IF NOT EXISTS "accreditationLogoPath" VARCHAR(255)',
    // Test-group workflows: each sample's steps and current step; Accession / Grossing details.
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "workflowSteps" JSONB',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "currentStep" VARCHAR(30)',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "accessionNo" VARCHAR(40)',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS accession JSONB',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS grossing JSONB',
    'CREATE UNIQUE INDEX IF NOT EXISTS sample_client_accession_no ON sample ("clientId", "accessionNo") WHERE "accessionNo" IS NOT NULL',
    'CREATE INDEX IF NOT EXISTS sample_current_step ON sample ("clientId", "currentStep")',
    // Test-wise processing location (multi-location labs); older samples are processed where collected.
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "processingLocationId" INTEGER REFERENCES client_location(id) ON DELETE SET NULL',
    'UPDATE sample SET "processingLocationId" = "locationId" WHERE "processingLocationId" IS NULL AND "locationId" IS NOT NULL',
    'CREATE INDEX IF NOT EXISTS sample_processing_location ON sample ("processingLocationId")',
    'ALTER TABLE parameter_master ADD COLUMN IF NOT EXISTS sequence INTEGER',
    'ALTER TABLE client_role_screen ADD COLUMN IF NOT EXISTS "grantedScreens" JSON NOT NULL DEFAULT \'[]\'',
    'ALTER TABLE parameter_master ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true',
    'ALTER TABLE client_test_price ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true',
    'ALTER TABLE bill_item ADD COLUMN IF NOT EXISTS "packageId" INTEGER REFERENCES package(id) ON DELETE SET NULL',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS remarks TEXT',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "remarksBig" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE patient ADD COLUMN IF NOT EXISTS "ageUnit" VARCHAR(255) DEFAULT \'Years\'',
    'ALTER TABLE parameter_normal_range ADD COLUMN IF NOT EXISTS "ageUnit" VARCHAR(255) DEFAULT \'Years\'',
    'ALTER TABLE bill ADD COLUMN IF NOT EXISTS "visitType" VARCHAR(255) DEFAULT \'WALK-IN\'',
    'ALTER TABLE bill ADD COLUMN IF NOT EXISTS "priority" VARCHAR(255) DEFAULT \'ROUTINE\'',
    'ALTER TABLE client_user ADD COLUMN IF NOT EXISTS department VARCHAR(255)',
    'ALTER TABLE client_user ADD COLUMN IF NOT EXISTS designation VARCHAR(255)',
    'ALTER TABLE client_user ADD COLUMN IF NOT EXISTS "signaturePath" VARCHAR(255)',
    'ALTER TABLE bill ADD COLUMN IF NOT EXISTS "dueAmount" DECIMAL(10,2) NOT NULL DEFAULT 0',
    'ALTER TABLE bill_discount ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMPTZ',
    'ALTER TABLE bill_discount ADD COLUMN IF NOT EXISTS "fromDueAmount" DECIMAL(10,2) NOT NULL DEFAULT 0',
    'ALTER TABLE client_user ADD COLUMN IF NOT EXISTS "isSystemUser" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "qrPaymentRequired" BOOLEAN NOT NULL DEFAULT true',
    'ALTER TABLE parameter_master ADD COLUMN IF NOT EXISTS description TEXT',
    'ALTER TABLE report ADD COLUMN IF NOT EXISTS "revokedAt" TIMESTAMPTZ',
    'ALTER TABLE report ADD COLUMN IF NOT EXISTS "revokedReason" VARCHAR(255)',
    'ALTER TABLE bill ADD COLUMN IF NOT EXISTS "gstPercent" DECIMAL(5,2) NOT NULL DEFAULT 0',
    'ALTER TABLE bill ADD COLUMN IF NOT EXISTS "cgstAmount" DECIMAL(10,2) NOT NULL DEFAULT 0',
    'ALTER TABLE bill ADD COLUMN IF NOT EXISTS "sgstAmount" DECIMAL(10,2) NOT NULL DEFAULT 0',
    'ALTER TABLE bill ADD COLUMN IF NOT EXISTS "taxAmount" DECIMAL(10,2) NOT NULL DEFAULT 0',
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "defaultGstPercent" DECIMAL(5,2) NOT NULL DEFAULT 0',
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "brandingName" VARCHAR(255)',
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "brandingAddress" VARCHAR(255)',
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "brandingMobile" VARCHAR(255)',
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "brandingEmail" VARCHAR(255)',
    'ALTER TABLE report ADD COLUMN IF NOT EXISTS "releasedByUserId" INTEGER',
    'ALTER TABLE client_user ADD COLUMN IF NOT EXISTS "signatureName" VARCHAR(255)',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "collectedBy" VARCHAR(255)',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "resultEnteredAt" TIMESTAMPTZ',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "resultEnteredBy" VARCHAR(255)',
    'ALTER TABLE report ADD COLUMN IF NOT EXISTS "verifiedBy" VARCHAR(255)',
    'ALTER TABLE report ADD COLUMN IF NOT EXISTS "releasedBy" VARCHAR(255)',
    'ALTER TABLE report ADD COLUMN IF NOT EXISTS "revokedBy" VARCHAR(255)',
    'ALTER TABLE test_master ADD COLUMN IF NOT EXISTS "testType" VARCHAR(255) NOT NULL DEFAULT \'REGULAR\'',
    'ALTER TABLE client_test_price ADD COLUMN IF NOT EXISTS "overrideChiefInactive" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE parameter_master ADD COLUMN IF NOT EXISTS "normalRangeText" TEXT',
    'ALTER TABLE parameter_master ADD COLUMN IF NOT EXISTS "normalRangeTextMale" TEXT',
    'ALTER TABLE parameter_master ADD COLUMN IF NOT EXISTS "normalRangeTextFemale" TEXT',
    // A clinic's private copy of a universal parameter's ranges (null = shared rows).
    'ALTER TABLE parameter_normal_range ADD COLUMN IF NOT EXISTS "clientId" INTEGER REFERENCES client(id) ON DELETE CASCADE',
    // One payor period may now have several invoices - drop the old unique
    // (payorId, month) index and keep a plain one for lookups.
    'DROP INDEX IF EXISTS payor_invoice_payor_id_month',
    'CREATE INDEX IF NOT EXISTS payor_invoice_payor_id_month_idx ON payor_invoice ("payorId", month)',
    'ALTER TABLE patient ADD COLUMN IF NOT EXISTS title VARCHAR(255)',
    'ALTER TABLE patient_title ADD COLUMN IF NOT EXISTS gender VARCHAR(255)',
    'ALTER TABLE parameter_normal_range ADD COLUMN IF NOT EXISTS "rangeText" TEXT',
    'ALTER TABLE parameter_normal_range ADD COLUMN IF NOT EXISTS "ageMaxUnit" VARCHAR(255)',
    // A range row for everyone was called "Any"; it's "All" now.
    'UPDATE parameter_normal_range SET gender = \'All\' WHERE gender = \'Any\'',
    'ALTER TABLE parameter_normal_range ALTER COLUMN gender SET DEFAULT \'All\'',
    'ALTER TABLE bill ADD COLUMN IF NOT EXISTS "reportToken" VARCHAR(64)',
    'CREATE UNIQUE INDEX IF NOT EXISTS bill_report_token_idx ON bill ("reportToken")',
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "reportTopMarginMm" INTEGER',
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "reportBottomMarginMm" INTEGER',
    // Client locations: which one a user works at, and where each bill/sample was made.
    'ALTER TABLE client_user ADD COLUMN IF NOT EXISTS "allLocations" BOOLEAN NOT NULL DEFAULT true',
    'ALTER TABLE client_user ADD COLUMN IF NOT EXISTS "userType" VARCHAR(20) NOT NULL DEFAULT \'EMPLOYEE\'',
    'ALTER TABLE client_user ADD COLUMN IF NOT EXISTS qualification VARCHAR(255)',
    'ALTER TABLE client_location ADD COLUMN IF NOT EXISTS "locationType" VARCHAR(20) NOT NULL DEFAULT \'BOTH\'',
    'ALTER TABLE client_location ADD COLUMN IF NOT EXISTS phone VARCHAR(255)',
    // The central (Chief Admin) master: rows with no lab. Names/codes stay unique within it.
    'ALTER TABLE test_master ALTER COLUMN "clientId" DROP NOT NULL',
    'ALTER TABLE test_group ALTER COLUMN "clientId" DROP NOT NULL',
    'ALTER TABLE patient_title ALTER COLUMN "clientId" DROP NOT NULL',
    'CREATE UNIQUE INDEX IF NOT EXISTS test_master_central_code ON test_master ("testCode") WHERE "clientId" IS NULL',
    'CREATE UNIQUE INDEX IF NOT EXISTS test_group_central_name ON test_group (name) WHERE "clientId" IS NULL',
    'CREATE UNIQUE INDEX IF NOT EXISTS patient_title_central_name ON patient_title (name) WHERE "clientId" IS NULL',
    // A single-location user from before multi-location tagging keeps their one location.
    'INSERT INTO client_user_location ("userId", "locationId") SELECT id, "locationId" FROM client_user WHERE "allLocations" = false AND "locationId" IS NOT NULL ON CONFLICT DO NOTHING',
    'ALTER TABLE client_user ADD COLUMN IF NOT EXISTS "locationId" INTEGER REFERENCES client_location(id) ON DELETE SET NULL',
    'ALTER TABLE bill ADD COLUMN IF NOT EXISTS "locationId" INTEGER REFERENCES client_location(id) ON DELETE SET NULL',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "locationId" INTEGER REFERENCES client_location(id) ON DELETE SET NULL',
    // Bills from before a client had locations belong to its Main location.
    'UPDATE bill b SET "locationId" = l.id FROM client_location l WHERE l."clientId" = b."clientId" AND l."isMain" AND b."locationId" IS NULL',
    'UPDATE sample s SET "locationId" = l.id FROM client_location l WHERE l."clientId" = s."clientId" AND l."isMain" AND s."locationId" IS NULL',
    // Indexes on the columns every lab/billing/report lookup filters or joins
    // by - Postgres doesn't create them for foreign keys, so without them each
    // lookup reads the whole table, which gets slower as bills and results grow.
    'CREATE INDEX IF NOT EXISTS result_sample_id ON result ("sampleId")',
    'CREATE INDEX IF NOT EXISTS sample_client_id ON sample ("clientId")',
    'CREATE INDEX IF NOT EXISTS sample_bill_item_id ON sample ("billItemId")',
    'CREATE INDEX IF NOT EXISTS bill_item_bill_id ON bill_item ("billId")',
    'CREATE INDEX IF NOT EXISTS bill_client_created ON bill ("clientId", "createdAt")',
    'CREATE INDEX IF NOT EXISTS report_sample_id ON report ("sampleId")',
    'CREATE INDEX IF NOT EXISTS parameter_master_test_id ON parameter_master ("testId")',
    'CREATE INDEX IF NOT EXISTS parameter_normal_range_parameter_id ON parameter_normal_range ("parameterId")',
    'CREATE INDEX IF NOT EXISTS patient_client_id ON patient ("clientId")',
    // Barcode Received step (per client) - see Client.requireBarcodeReceive.
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "requireBarcodeReceive" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "radiologyEnabled" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE bill ADD COLUMN IF NOT EXISTS "bookedByPayorUserId" INTEGER',
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "cultureEnabled" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "histoEnabled" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "analyzerEnabled" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE histo_department ADD COLUMN IF NOT EXISTS histo BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "receivedAt" TIMESTAMPTZ',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "receivedBy" VARCHAR(255)',
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "barcodePrefix" VARCHAR(3)',
    'CREATE UNIQUE INDEX IF NOT EXISTS client_barcode_prefix ON client ("barcodePrefix")',
    // Test Master tick boxes: Is Histopathology / Is Radiology / Is Culture.
    'ALTER TABLE test_master ADD COLUMN IF NOT EXISTS "isHistopathology" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE test_master ADD COLUMN IF NOT EXISTS "isRadiology" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE test_master ADD COLUMN IF NOT EXISTS "isCulture" BOOLEAN NOT NULL DEFAULT false',
    // Radiology module: radiology tests stay off the lab screens.
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "isRadiology" BOOLEAN NOT NULL DEFAULT false',
    // Microbiology: culture tests go to the culture workflow after receiving.
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "isCulture" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "culture" JSONB',
    // Histopathology: histopathology tests go to the case life cycle after collection.
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "isHisto" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "histo" JSONB',
    // Histopathology tests billed before this (original flow, no result yet) join the case life cycle.
    'UPDATE sample s SET "isHisto" = true FROM bill_item bi, test_master t WHERE s."billItemId" = bi.id AND bi."testId" = t.id AND t."isHistopathology" AND NOT t."isRadiology" AND NOT s."isHisto" AND NOT s."isCulture" AND NOT s."isRadiology" AND s."workflowSteps" IS NULL AND s.status IN (\'PENDING_COLLECTION\', \'COLLECTED\', \'RECEIVED\') AND NOT EXISTS (SELECT 1 FROM result r WHERE r."sampleId" = s.id)',
    // Culture tests billed before this, with no result entered yet, join the culture workflow.
    'UPDATE sample s SET "isCulture" = true FROM bill_item bi, test_master t WHERE s."billItemId" = bi.id AND bi."testId" = t.id AND t."isCulture" AND NOT t."isRadiology" AND NOT s."isCulture" AND NOT s."isRadiology" AND s."workflowSteps" IS NULL AND s.status IN (\'PENDING_COLLECTION\', \'COLLECTED\', \'RECEIVED\') AND NOT EXISTS (SELECT 1 FROM result r WHERE r."sampleId" = s.id)',
    // Sample Send (bunches of samples sent to the processing location).
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "sampleBatchId" INTEGER',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "sentAt" TIMESTAMPTZ',
    'ALTER TABLE sample ADD COLUMN IF NOT EXISTS "sentBy" VARCHAR(255)',
    'CREATE INDEX IF NOT EXISTS sample_batch_id ON sample ("sampleBatchId")',
    // Outside lab reports, test-wise - see Client.allowOutsourceReports / BillItem.outsourceLabId / OutsourceReport.
    'ALTER TABLE client ADD COLUMN IF NOT EXISTS "allowOutsourceReports" BOOLEAN NOT NULL DEFAULT false',
    'ALTER TABLE bill_item ADD COLUMN IF NOT EXISTS "outsourceLabId" INTEGER REFERENCES outsource_lab(id) ON DELETE SET NULL',
    'ALTER TABLE bill_item ADD COLUMN IF NOT EXISTS "outsourceReportId" INTEGER REFERENCES outsource_report(id) ON DELETE SET NULL',
    'ALTER TABLE bill_item ADD COLUMN IF NOT EXISTS "outsourceSentAt" TIMESTAMPTZ',
    'ALTER TABLE bill_item ADD COLUMN IF NOT EXISTS "outsourceSentBy" VARCHAR(255)',
    // QR code on patient reports - see Client.reportQrEnabled. Added once: labs
    // that already printed it keep it on; a new lab starts with it off.
    `DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'client' AND column_name = 'reportQrEnabled') THEN
        ALTER TABLE client ADD COLUMN "reportQrEnabled" BOOLEAN NOT NULL DEFAULT false;
        UPDATE client SET "reportQrEnabled" = true;
      END IF;
    END $$`,
  ].join(';\n'));
  if (!analyzerCol.n) {
    await sequelize.query('UPDATE client SET "analyzerEnabled" = true WHERE id IN (SELECT "clientId" FROM lab_integration_config WHERE "interfaceEnabled")');
  }
  if (!sendCol.n) {
    await sequelize.query('UPDATE sample SET "sentAt" = COALESCE("collectedAt", now()) WHERE "sentAt" IS NULL AND status <> \'PENDING_COLLECTION\' AND "processingLocationId" IS NOT NULL AND "locationId" IS NOT NULL AND "processingLocationId" <> "locationId"');
  }
  // The new RECEIVED sample status - its own statement, as Postgres adds an enum
  // value outside a multi-statement batch. IF NOT EXISTS: safe on every boot.
  await sequelize.query('ALTER TYPE "enum_sample_status" ADD VALUE IF NOT EXISTS \'RECEIVED\' AFTER \'COLLECTED\'');
  // The built-in roles (client and Chief Admin side) must exist as Role rows to be assignable.
  // clientId null = built-in; a lab's own roles carry its clientId.
  for (const name of new Set([...ALL_ROLES, ...ALL_CHIEF_ADMIN_ROLES])) await Role.findOrCreate({ where: { name, clientId: null } }); // eslint-disable-line no-await-in-loop
  await ensureFirstChiefAdmin();
  await backfillStoredFiles();
  await sequelize.query("ALTER TYPE enum_report_status ADD VALUE IF NOT EXISTS 'REVOKED'");
  await backfillSystemUsers();
  await expireOverdueSubscriptions();
  setInterval(() => {
    expireOverdueSubscriptions().catch((err) => console.error('expireOverdueSubscriptions failed:', err));
  }, 24 * 60 * 60 * 1000);

  app.listen(PORT, () => console.log(`Velixa VLIMS API listening on port ${PORT}`));
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
