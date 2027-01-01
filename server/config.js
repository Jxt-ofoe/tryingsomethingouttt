import crypto from 'node:crypto';

const isProd = process.env.NODE_ENV === 'production';

let cachedDevSecret = null;

export function getSessionSecret() {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured) {
    if (isProd && configured.length < 32) {
      throw new Error('SESSION_SECRET must be at least 32 characters in production.');
    }
    return configured;
  }
  if (isProd) {
    throw new Error('SESSION_SECRET must be set in production.');
  }
  if (!cachedDevSecret) {
    cachedDevSecret = crypto.randomBytes(32).toString('hex');
    console.warn(
      '[security] SESSION_SECRET is not set; using an ephemeral secret for development only.',
    );
  }
  return cachedDevSecret;
}

export const CONFIG = {
  isProd,
  sessionTtlMs: 24 * 60 * 60 * 1000, // 24 hours
  adminSessionTtlMs: 12 * 60 * 60 * 1000, // 12 hours
  deviceCookieMaxAgeSec: 365 * 24 * 60 * 60, // 1 year
  maxDevicesPerStudent: 2,
  resetTokenTtlMs: 60 * 60 * 1000, // 1 hour (admin issued)
  selfResetTokenTtlMs: 30 * 60 * 1000, // 30 minutes (student requested)
  replacementTokenTtlMs: 15 * 60 * 1000, // 15 minutes (blocked-login request flow)
  simultaneousWindowMs: 5 * 60 * 1000, // 5 minutes
  cookies: {
    session: 'vl_session',
    device: 'vl_device',
    adminSession: 'vl_admin_session',
    csrf: 'vl_csrf',
  },
  rateLimits: {
    studentLoginIp: { maxAttempts: 15, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 },
    studentLoginId: { maxAttempts: 5, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 },
    adminLoginIp: { maxAttempts: 10, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 },
    adminLoginEmail: { maxAttempts: 5, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 },
    registerIp: { maxAttempts: 10, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 },
    passwordResetIp: { maxAttempts: 10, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 },
    blockedRequestIp: { maxAttempts: 10, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 },
  },
};
