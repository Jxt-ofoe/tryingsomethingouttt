import { CONFIG } from '../config.js';
import { parseCookies, setCookie } from './cookies.js';
import { generateOpaqueToken, safeEqual } from './tokens.js';

export function ensureCsrfCookie(req, res) {
  const cookies = parseCookies(req);
  let token = cookies[CONFIG.cookies.csrf];
  if (!token || token.length < 24) {
    token = generateOpaqueToken(24);
    setCookie(req, res, CONFIG.cookies.csrf, token, {
      httpOnly: false, // Readable by same-origin JS to echo in X-CSRF-Token header
      sameSite: 'Lax',
      maxAge: 24 * 60 * 60,
    });
  }
  return token;
}

function isAllowedOrigin(req) {
  const origin = req.headers?.origin;
  const referer = req.headers?.referer;
  const candidate = origin || referer;
  if (!candidate) return true; // Non-browser clients / same-origin requests without Origin header

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return false;
  }

  const allowedHosts = new Set();
  if (req.headers?.host) allowedHosts.add(req.headers.host.toLowerCase());
  if (req.headers?.['x-forwarded-host']) {
    allowedHosts.add(String(req.headers['x-forwarded-host']).split(',')[0].trim().toLowerCase());
  }
  if (process.env.APP_URL) {
    try {
      allowedHosts.add(new URL(process.env.APP_URL).host.toLowerCase());
    } catch {
      // Ignore malformed APP_URL
    }
  }
  if (process.env.VERCEL_URL) {
    allowedHosts.add(process.env.VERCEL_URL.toLowerCase());
  }

  return allowedHosts.has(parsed.host.toLowerCase());
}

export function requireCsrf(req, res, next) {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }

  if (!isAllowedOrigin(req)) {
    return res.status(403).json({
      error: 'Cross-site request blocked.',
      code: 'CSRF_ORIGIN_INVALID',
    });
  }

  const cookies = parseCookies(req);
  const cookieToken = cookies[CONFIG.cookies.csrf];
  const headerToken = req.headers['x-csrf-token'];

  if (!cookieToken || typeof headerToken !== 'string' || !safeEqual(cookieToken, headerToken)) {
    return res.status(403).json({
      error: 'Missing or invalid security token. Please refresh the page and try again.',
      code: 'CSRF_TOKEN_INVALID',
    });
  }

  return next();
}
