import axios from 'axios';
import { currentTenant } from '../utils/tenant';

// Defaults to '/api' (same-origin) for the normal single-URL deployment where
// this server also serves the built frontend. Set VITE_API_BASE_URL when the
// frontend is hosted separately from the API (e.g. a static Netlify deploy
// pointing at a backend hosted elsewhere).
const api = axios.create({ baseURL: import.meta.env.VITE_API_BASE_URL || '/api' });

const PUBLIC_PATHS = ['/auth/login', '/auth/chief-admin/login', '/auth/payor/login', '/auth/tenant'];

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  // The lab this tab was opened on (care.thevelixa.in -> care) - see utils/tenant.js.
  const tenant = currentTenant();
  if (tenant) config.headers['X-Tenant'] = tenant;
  return config;
});

// Set by AuthContext so any API call anywhere in the app can trigger the
// payment-pending popup the moment the server reports a 402.
let onPaymentRequired = null;
export function setPaymentRequiredHandler(fn) {
  onPaymentRequired = fn;
}

// Set by AuthContext so a request rejected because the account was
// deactivated, or a role was revoked, forces a clean re-login instead of
// leaving stale nav/permissions visible until the old token happens to expire.
let onAuthInvalidated = null;
export function setAuthInvalidatedHandler(fn) {
  onAuthInvalidated = fn;
}

// When the server is briefly unavailable - asleep after a quiet spell,
// restarting after an update, or Render's Cloudflare protection answering 429
// with a "Just a moment" page the browser can't read - a request is retried
// for up to 90s (waking up takes about a minute), alternating to the second
// route to the same server (/api) when the API is hosted at another address.
// Only failures that never reached the app are retried: those gateway answers
// (any request), and no answer at all for reads and logins - never a save
// that may already have gone through.
const DIRECT_BASE = api.defaults.baseURL;
const PROXY_BASE = '/api';
const RETRY_FOR_MS = 90000;
const retryDelay = (attempt) => [1500, 3000][attempt] || 5000;
// Repeating a login is harmless; a signup could create the client twice.
const LOGIN_PATHS = ['/auth/login', '/auth/chief-admin/login', '/auth/payor/login'];
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const isAppAnswer = (err) => !!(err.response?.data && typeof err.response.data === 'object' && err.response.data.message);
function isRetryable(err) {
  const cfg = err.config;
  if (!cfg || axios.isCancel(err)) return false;
  if (navigator.onLine === false) return false; // no internet: say so at once
  if (!err.response) {
    const method = (cfg.method || 'get').toLowerCase();
    return method === 'get' || method === 'head' || LOGIN_PATHS.some((p) => cfg.url?.includes(p));
  }
  return [429, 502, 503, 504].includes(err.response.status) && !isAppAnswer(err);
}

/** A message for the screen: the server's own, else why it couldn't be reached. */
export function apiErrorMessage(err, fallback = 'Something went wrong') {
  if (isAppAnswer(err)) return err.response.data.message;
  if (!err.response) return 'Cannot reach the server right now. Please check your internet connection and try again in a minute.';
  if ([429, 502, 503, 504].includes(err.response.status)) return 'The server is busy or restarting. Please try again in a minute.';
  return fallback;
}

api.interceptors.response.use(
  (res) => res,
  async (err) => {
    if (isRetryable(err)) {
      const cfg = err.config;
      const attempt = cfg.__retry || 0;
      cfg.__retryUntil = cfg.__retryUntil || Date.now() + RETRY_FOR_MS;
      if (Date.now() + retryDelay(attempt) < cfg.__retryUntil) {
        cfg.__retry = attempt + 1;
        window.dispatchEvent(new CustomEvent('api-retry'));
        await sleep(retryDelay(attempt));
        // Every other try goes the other way round to the server.
        if (DIRECT_BASE !== PROXY_BASE) cfg.baseURL = cfg.baseURL === PROXY_BASE ? DIRECT_BASE : PROXY_BASE;
        return api(cfg);
      }
    }
    const status = err.response?.status;
    const isPublicAuthCall = PUBLIC_PATHS.some((p) => err.config?.url?.includes(p));
    const hadToken = !!localStorage.getItem('token');

    if (status === 402 && onPaymentRequired) {
      onPaymentRequired(err.response.data);
    } else if ((status === 401 || status === 403) && hadToken && !isPublicAuthCall && onAuthInvalidated) {
      onAuthInvalidated(err.response.data?.message);
    }
    return Promise.reject(err);
  }
);

export default api;
