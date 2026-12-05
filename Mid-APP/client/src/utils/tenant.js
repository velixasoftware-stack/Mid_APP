// Which lab this browser tab belongs to, read from its address:
//   care.thevelixa.in      -> "care"
//   care.localhost:5200    -> "care"   (development)
//   thevelixa.in / localhost -> null   (no lab: Chief Admin only)
// Sent to the API as the X-Tenant header (see api/client.js), so login needs
// no client code. For a quick local test without a subdomain, open
// http://localhost:5200/?lab=care once - it is remembered for this tab.

const BASE_DOMAIN = (import.meta.env.VITE_TENANT_BASE_DOMAIN || 'thevelixa.in').toLowerCase();
const RESERVED = new Set(['www', 'admin', 'api', 'app', 'lims', 'chief', 'chiefadmin']);
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function fromHost(hostname) {
  const host = (hostname || '').toLowerCase();
  for (const base of [BASE_DOMAIN, 'localhost']) {
    if (host.endsWith(`.${base}`)) {
      const label = host.slice(0, -(base.length + 1));
      if (label && !label.includes('.') && LABEL_RE.test(label) && !RESERVED.has(label)) return label;
    }
  }
  return null;
}

function fromQuery() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.has('lab')) {
      const v = (params.get('lab') || '').trim().toLowerCase();
      if (v && LABEL_RE.test(v)) sessionStorage.setItem('vlims-lab', v);
      else sessionStorage.removeItem('vlims-lab');
    }
    return sessionStorage.getItem('vlims-lab');
  } catch {
    return null;
  }
}

export function currentTenant() {
  if (typeof window === 'undefined') return null;
  return fromHost(window.location.hostname) || fromQuery();
}

/** The address a lab's staff open: https://care.thevelixa.in */
export function labUrl(subdomain) {
  return `https://${subdomain}.${BASE_DOMAIN}`;
}

/** Local development address for a lab: http://care.localhost:5200 */
export function localLabUrl(subdomain) {
  const port = typeof window !== 'undefined' && window.location.port ? `:${window.location.port}` : '';
  return `http://${subdomain}.localhost${port}`;
}

export { BASE_DOMAIN };
