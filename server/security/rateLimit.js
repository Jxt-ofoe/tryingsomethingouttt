import { getDb, ensurePragmas } from '../db.js';

export function getClientIp(req) {
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  const realIp = req.headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim().slice(0, 64);
  }
  return String(req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

export async function checkRateLimit(key, { maxAttempts, windowMs }) {
  const db = getDb();
  await ensurePragmas(db);
  const now = Date.now();
  const res = await db.execute({
    sql: 'SELECT attempts, window_start, blocked_until FROM rate_limits WHERE key = ?',
    args: [key],
  });
  if (res.rows.length === 0) {
    return { allowed: true, remaining: maxAttempts, retryAfterSec: 0 };
  }
  const row = res.rows[0];
  if (row.blocked_until) {
    const blockedUntil = Date.parse(String(row.blocked_until));
    if (blockedUntil > now) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((blockedUntil - now) / 1000)),
      };
    }
  }
  const windowStart = Date.parse(String(row.window_start));
  if (Number.isNaN(windowStart) || now - windowStart > windowMs) {
    return { allowed: true, remaining: maxAttempts, retryAfterSec: 0 };
  }
  const attempts = Number(row.attempts) || 0;
  return {
    allowed: attempts < maxAttempts,
    remaining: Math.max(0, maxAttempts - attempts),
    retryAfterSec: attempts < maxAttempts ? 0 : Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000)),
  };
}

export async function recordRateLimitFailure(key, { maxAttempts, windowMs, blockMs }) {
  const db = getDb();
  await ensurePragmas(db);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  const res = await db.execute({
    sql: 'SELECT attempts, window_start, blocked_until FROM rate_limits WHERE key = ?',
    args: [key],
  });

  let attempts = 1;
  let windowStartIso = nowIso;
  let blockedUntilIso = null;

  if (res.rows.length > 0) {
    const row = res.rows[0];
    const windowStart = Date.parse(String(row.window_start));
    const blockedUntil = row.blocked_until ? Date.parse(String(row.blocked_until)) : 0;
    if (!Number.isNaN(windowStart) && now - windowStart <= windowMs && blockedUntil <= now) {
      attempts = (Number(row.attempts) || 0) + 1;
      windowStartIso = String(row.window_start);
    }
  }

  if (attempts >= maxAttempts) {
    blockedUntilIso = new Date(now + blockMs).toISOString();
  }

  await db.execute({
    sql: `
      INSERT INTO rate_limits (key, attempts, window_start, blocked_until, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        attempts = excluded.attempts,
        window_start = excluded.window_start,
        blocked_until = excluded.blocked_until,
        updated_at = excluded.updated_at
    `,
    args: [key, attempts, windowStartIso, blockedUntilIso, nowIso],
  });

  return {
    blocked: Boolean(blockedUntilIso),
    attempts,
    retryAfterSec: blockedUntilIso ? Math.ceil(blockMs / 1000) : 0,
  };
}

export async function clearRateLimit(key) {
  const db = getDb();
  await ensurePragmas(db);
  await db.execute({
    sql: 'DELETE FROM rate_limits WHERE key = ?',
    args: [key],
  });
}
