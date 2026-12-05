/**
 * URL-based tenancy. Each client (lab) has its own subdomain:
 *   care.thevelixa.in  -> the client whose subdomain is "care"
 *   mani.thevelixa.in  -> the client whose subdomain is "mani"
 * All clients share one database; every row is tied to its client by clientId.
 *
 * The browser sends the subdomain it was opened on in the X-Tenant header
 * (see client/src/utils/tenant.js). That header is used, because when the
 * frontend and API are on different hosts the API's own Host header is not
 * the lab's address. When it is missing, the Host header is tried instead.
 * The header is only a hint for the login screen. A logged-in user's data
 * is always scoped by the clientId in their token, and auth.middleware
 * refuses a token used on another lab's URL.
 */
const { Client } = require('../models');

const BASE_DOMAIN = (process.env.TENANT_BASE_DOMAIN || 'thevelixa.in').toLowerCase();

// Names a client can never take: platform hosts, and "lims" (the separate live app).
const RESERVED_SUBDOMAINS = new Set([
  'www', 'admin', 'api', 'app', 'lims', 'mail', 'smtp', 'ftp', 'chief', 'chiefadmin',
  'support', 'help', 'static', 'cdn', 'assets', 'dev', 'test', 'staging', 'demo-admin', 'localhost',
]);

const SUBDOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** "Care " -> "care"; returns null when it isn't a usable subdomain. */
function normalizeSubdomain(value) {
  const v = String(value ?? '').trim().toLowerCase();
  return SUBDOMAIN_RE.test(v) ? v : null;
}

/** Why a requested subdomain can't be used, or null when it's fine (uniqueness is checked separately). */
function subdomainProblem(value) {
  const v = normalizeSubdomain(value);
  if (!v) return 'Subdomain may use only letters, numbers and hyphens (e.g. "care"), and must not start or end with a hyphen';
  if (RESERVED_SUBDOMAINS.has(v)) return `"${v}" is reserved - please choose another subdomain`;
  return null;
}

/** The subdomain a host name points at: care.thevelixa.in / care.localhost -> "care". */
function subdomainFromHost(host) {
  const name = String(host || '').toLowerCase().split(':')[0];
  if (!name) return null;
  for (const base of [BASE_DOMAIN, 'localhost']) {
    if (name.endsWith(`.${base}`)) {
      const label = name.slice(0, -(base.length + 1));
      if (label && !label.includes('.')) return normalizeSubdomain(label);
    }
  }
  return null;
}

/** The subdomain this request was made from (X-Tenant header first, then Host), or null. */
function requestSubdomain(req) {
  const fromHeader = normalizeSubdomain(req.headers['x-tenant']);
  if (fromHeader) return fromHeader;
  return subdomainFromHost(req.headers['x-forwarded-host'] || req.headers.host);
}

/** The client this request's URL belongs to (active or not), or null. */
async function clientForRequest(req) {
  const subdomain = requestSubdomain(req);
  if (!subdomain || RESERVED_SUBDOMAINS.has(subdomain)) return null;
  return Client.findOne({ where: { subdomain } });
}

/** https://care.thevelixa.in - shown to Chief Admin after creating a client. */
function clientUrl(subdomain) {
  return `https://${subdomain}.${BASE_DOMAIN}`;
}

module.exports = {
  BASE_DOMAIN, RESERVED_SUBDOMAINS, normalizeSubdomain, subdomainProblem, subdomainFromHost,
  requestSubdomain, clientForRequest, clientUrl,
};
