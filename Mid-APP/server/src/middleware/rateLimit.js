const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

// The visitor's own address. On Render every request arrives through its
// proxy (Cloudflare in front), so req.ip is the proxy's address - the same
// for every user. Counting by it made all labs share one login limit: 20
// attempts by anyone, and everyone saw login fail for up to 15 minutes.
// Cloudflare sets CF-Connecting-IP itself (a visitor can't fake it there);
// the other headers are fallbacks, and req.ip when running locally.
const firstValue = (v) => String(v || '').split(',')[0].trim();
function clientIp(req) {
  return firstValue(req.headers['cf-connecting-ip'])
    || firstValue(req.headers['true-client-ip'])
    || firstValue(req.headers['x-forwarded-for'])
    || req.ip
    || 'unknown';
}
const byClientIp = (req) => ipKeyGenerator(clientIp(req));

const common = {
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: byClientIp,
  // The key comes from the headers above, not Express's trust-proxy setting.
  validate: { xForwardedForHeader: false, keyGeneratorIpFallback: false },
};

// Login: wrong passwords are limited per account at one address (so one lab's
// typos never block another lab, and a stranger elsewhere can't lock a user
// out) and per address (to blunt guessing across many accounts). Successful logins don't count.
const loginAccountLimiter = rateLimit({
  ...common,
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => {
    const code = String(req.body?.clientCode || 'chief').trim().toLowerCase();
    const user = String(req.body?.username || '').trim().toLowerCase();
    return `acct:${code}:${user}:${byClientIp(req)}`;
  },
  message: { message: 'Too many wrong passwords for this user. Please wait 15 minutes and try again, or ask your admin to reset the password.' },
});
const loginAddressLimiter = rateLimit({
  ...common,
  windowMs: 15 * 60 * 1000,
  max: 50,
  skipSuccessfulRequests: true,
  message: { message: 'Too many login attempts from this network. Please wait a few minutes and try again.' },
});
const loginLimiter = [loginAccountLimiter, loginAddressLimiter];

// The login screen looks up a client's locations as the Client Code is typed.
const locationLookupLimiter = rateLimit({
  ...common,
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: { message: 'Too many requests. Please wait a few minutes and try again.' },
});

// Self-registration is public and creates a new client - keep it tight to
// deter signup spam/flooding.
const signupLimiter = rateLimit({
  ...common,
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: { message: 'Too many signup attempts from this network. Please try again later.' },
});

// The public report link from a report's QR code - generous for real
// patients and front desks, but slows down anyone trying to guess links.
const publicReportLimiter = rateLimit({
  ...common,
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: { message: 'Too many requests. Please wait a few minutes and try again.' },
});

// Analyzer middleware: busy labs post many results a minute, while anyone
// guessing API keys is slowed down.
const interfaceLimiter = rateLimit({
  ...common,
  windowMs: 60 * 1000,
  max: 600,
  message: { message: 'Too many requests from the interface. Slow down.' },
});

module.exports = { locationLookupLimiter, loginLimiter, signupLimiter, publicReportLimiter, interfaceLimiter, clientIp };
