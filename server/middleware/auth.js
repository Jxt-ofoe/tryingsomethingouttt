import { CONFIG } from '../config.js';
import { getDb, ensurePragmas } from '../db.js';
import { parseCookies, clearCookie } from '../security/cookies.js';
import { sha256Hex, safeEqual } from '../security/tokens.js';
import { logActivity, detectSimultaneousActivity } from '../security/audit.js';
import { getClientIp } from '../security/rateLimit.js';

function isHtmlBrowserNav(req) {
  const accept = String(req.headers?.accept || '');
  return accept.includes('text/html') && !req.path.startsWith('/api/');
}

function sendUnauthorized(req, res, payload, nextPath) {
  if (isHtmlBrowserNav(req) && nextPath) {
    return res.redirect(302, `/login?next=${encodeURIComponent(nextPath)}`);
  }
  return res.status(401).json(payload);
}

export async function requireStudentAuth(req, res, next) {
  try {
    const cookies = parseCookies(req);
    const rawSession = cookies[CONFIG.cookies.session];
    const rawDevice = cookies[CONFIG.cookies.device];

    if (!rawSession) {
      return sendUnauthorized(
        req,
        res,
        { error: 'Authentication required. Please log in.', code: 'AUTH_REQUIRED' },
        req.originalUrl,
      );
    }

    const db = getDb();
    await ensurePragmas(db);
    const sessionHash = sha256Hex(rawSession);

    const result = await db.execute({
      sql: `
        SELECT
          sess.id AS session_id,
          sess.student_id AS session_student_id,
          sess.device_id AS session_device_id,
          sess.expires_at AS session_expires_at,
          sess.revoked_at AS session_revoked_at,
          sess.last_active_at AS session_last_active_at,
          s.id AS student_row_id,
          s.student_id AS student_number,
          s.full_name AS student_full_name,
          s.email AS student_email,
          s.department AS student_department,
          s.status AS student_status,
          s.registered_at AS student_registered_at,
          s.last_login_at AS student_last_login_at,
          d.id AS device_row_id,
          d.slot_number AS device_slot_number,
          d.token_hash AS device_token_hash,
          d.device_name AS device_name,
          d.device_type AS device_type,
          d.status AS device_status,
          d.registered_at AS device_registered_at,
          d.last_active_at AS device_last_active_at
        FROM sessions sess
        INNER JOIN students s ON s.id = sess.student_id
        INNER JOIN devices d ON d.id = sess.device_id
        WHERE sess.token_hash = ? AND sess.actor_type = 'student'
        LIMIT 1
      `,
      args: [sessionHash],
    });

    if (result.rows.length === 0) {
      clearCookie(req, res, CONFIG.cookies.session, { sameSite: 'Lax' });
      return sendUnauthorized(
        req,
        res,
        { error: 'Invalid session. Please log in again.', code: 'SESSION_INVALID' },
        req.originalUrl,
      );
    }

    const row = result.rows[0];
    if (row.session_revoked_at) {
      clearCookie(req, res, CONFIG.cookies.session, { sameSite: 'Lax' });
      return sendUnauthorized(
        req,
        res,
        { error: 'This session has been revoked. Please log in again.', code: 'SESSION_REVOKED' },
        req.originalUrl,
      );
    }

    const nowMs = Date.now();
    const expiresMs = Date.parse(String(row.session_expires_at));
    if (Number.isNaN(expiresMs) || expiresMs <= nowMs) {
      clearCookie(req, res, CONFIG.cookies.session, { sameSite: 'Lax' });
      return sendUnauthorized(
        req,
        res,
        { error: 'Your session has expired. Please log in again.', code: 'SESSION_EXPIRED' },
        req.originalUrl,
      );
    }

    if (String(row.student_status) !== 'active') {
      clearCookie(req, res, CONFIG.cookies.session, { sameSite: 'Lax' });
      return res.status(403).json({
        error: 'Your student account is suspended. Contact the laboratory administrator.',
        code: 'ACCOUNT_SUSPENDED',
      });
    }

    // Strict device binding verification: session cookie alone is NEVER enough.
    const deviceHash = rawDevice ? sha256Hex(rawDevice) : '';
    const deviceActive = String(row.device_status) === 'active';
    const deviceMatches =
      Boolean(rawDevice) &&
      deviceActive &&
      String(row.session_device_id) === String(row.device_row_id) &&
      safeEqual(deviceHash, String(row.device_token_hash));

    if (!deviceMatches) {
      await logActivity(db, {
        actorType: 'student',
        studentId: String(row.student_row_id),
        deviceId: String(row.device_row_id),
        eventType: 'unregistered_device_session_attempt',
        severity: 'critical',
        suspicious: true,
        req,
        details: {
          has_device_cookie: Boolean(rawDevice),
          device_status: String(row.device_status),
          session_id: String(row.session_id),
        },
      });
      return res.status(403).json({
        error: 'Unregistered or revoked device. Re-authenticate from an approved registered device.',
        code: 'DEVICE_VERIFICATION_FAILED',
      });
    }

    const nowIso = new Date(nowMs).toISOString();
    const ip = getClientIp(req);

    // Check simultaneous activity across another registered device from a different IP
    await detectSimultaneousActivity({
      studentId: String(row.student_row_id),
      currentDeviceId: String(row.device_row_id),
      currentIp: ip,
      req,
    });

    // Update last active timestamps
    await db.execute({
      sql: 'UPDATE sessions SET last_active_at = ?, updated_at = ? WHERE id = ?',
      args: [nowIso, nowIso, String(row.session_id)],
    });
    await db.execute({
      sql: 'UPDATE devices SET last_active_at = ?, last_ip = ?, updated_at = ? WHERE id = ?',
      args: [nowIso, ip, nowIso, String(row.device_row_id)],
    });

    req.student = {
      id: String(row.student_row_id),
      student_id: String(row.student_number),
      full_name: String(row.student_full_name),
      email: row.student_email ? String(row.student_email) : null,
      department: row.student_department ? String(row.student_department) : null,
      status: String(row.student_status),
      registered_at: row.student_registered_at ? String(row.student_registered_at) : null,
      last_login_at: row.student_last_login_at ? String(row.student_last_login_at) : null,
    };
    req.device = {
      id: String(row.device_row_id),
      slot_number: Number(row.device_slot_number),
      device_name: String(row.device_name),
      device_type: String(row.device_type),
      status: String(row.device_status),
      registered_at: String(row.device_registered_at),
      last_active_at: nowIso,
    };
    req.session = {
      id: String(row.session_id),
      expires_at: String(row.session_expires_at),
      last_active_at: nowIso,
    };

    return next();
  } catch (err) {
    console.error('[auth] requireStudentAuth error:', err);
    return res.status(500).json({ error: 'Authentication check failed.', code: 'AUTH_ERROR' });
  }
}

export async function requireStudentPracticalAccess(req, res, next) {
  return requireStudentAuth(req, res, async () => {
    try {
      const rawSlug = req.params.slug || (req.params.num ? `chapter${req.params.num}` : '');
      const slug = String(rawSlug).toLowerCase().trim();
      if (!/^chapter\d+$/.test(slug)) {
        return res.status(404).json({ error: 'Practical not found.', code: 'PRACTICAL_NOT_FOUND' });
      }

      const db = getDb();
      await ensurePragmas(db);
      const pRes = await db.execute({
        sql: `
          SELECT id, slug, display_order, title, file_name, is_enabled, is_coming_soon
          FROM practicals
          WHERE slug = ?
          LIMIT 1
        `,
        args: [slug],
      });

      if (pRes.rows.length === 0) {
        return res.status(404).json({ error: 'Practical not found.', code: 'PRACTICAL_NOT_FOUND' });
      }

      const practical = pRes.rows[0];
      if (Number(practical.is_coming_soon) === 1 || !practical.file_name) {
        return res.status(403).json({
          error: 'This practical simulation is coming soon and is not yet available.',
          code: 'PRACTICAL_COMING_SOON',
        });
      }
      if (Number(practical.is_enabled) !== 1) {
        return res.status(403).json({
          error: 'This practical has been temporarily disabled by the administrator.',
          code: 'PRACTICAL_UNAVAILABLE',
        });
      }

      req.practical = {
        id: Number(practical.id),
        slug: String(practical.slug),
        display_order: Number(practical.display_order),
        title: String(practical.title),
        file_name: String(practical.file_name),
      };
      return next();
    } catch (err) {
      console.error('[auth] requireStudentPracticalAccess error:', err);
      return res.status(500).json({ error: 'Could not verify practical access.' });
    }
  });
}

export async function requireAdminAuth(req, res, next) {
  try {
    const cookies = parseCookies(req);
    const rawAdminSession = cookies[CONFIG.cookies.adminSession];
    const hasStudentCookie = Boolean(cookies[CONFIG.cookies.session]);

    const db = getDb();
    await ensurePragmas(db);

    if (!rawAdminSession) {
      if (hasStudentCookie) {
        await logActivity(db, {
          actorType: 'student',
          eventType: 'unauthorized_admin_access',
          severity: 'critical',
          suspicious: true,
          req,
          details: { path: req.originalUrl, method: req.method },
        });
      }
      return res.status(401).json({
        error: 'Administrator authentication required.',
        code: 'ADMIN_AUTH_REQUIRED',
      });
    }

    const tokenHash = sha256Hex(rawAdminSession);
    const result = await db.execute({
      sql: `
        SELECT
          sess.id AS session_id,
          sess.expires_at AS session_expires_at,
          sess.revoked_at AS session_revoked_at,
          a.id AS admin_id,
          a.email AS admin_email,
          a.full_name AS admin_full_name,
          a.role AS admin_role,
          a.status AS admin_status
        FROM sessions sess
        INNER JOIN admin_users a ON a.id = sess.admin_id
        WHERE sess.token_hash = ? AND sess.actor_type = 'admin'
        LIMIT 1
      `,
      args: [tokenHash],
    });

    if (result.rows.length === 0) {
      clearCookie(req, res, CONFIG.cookies.adminSession, { sameSite: 'Strict' });
      if (hasStudentCookie) {
        await logActivity(db, {
          actorType: 'student',
          eventType: 'unauthorized_admin_access',
          severity: 'critical',
          suspicious: true,
          req,
          details: { path: req.originalUrl, method: req.method, reason: 'invalid_admin_cookie' },
        });
      }
      return res.status(401).json({
        error: 'Invalid administrator session.',
        code: 'ADMIN_SESSION_INVALID',
      });
    }

    const row = result.rows[0];
    if (row.session_revoked_at) {
      clearCookie(req, res, CONFIG.cookies.adminSession, { sameSite: 'Strict' });
      return res.status(401).json({
        error: 'Administrator session has been revoked.',
        code: 'ADMIN_SESSION_REVOKED',
      });
    }

    const expiresMs = Date.parse(String(row.session_expires_at));
    if (Number.isNaN(expiresMs) || expiresMs <= Date.now()) {
      clearCookie(req, res, CONFIG.cookies.adminSession, { sameSite: 'Strict' });
      return res.status(401).json({
        error: 'Administrator session expired.',
        code: 'ADMIN_SESSION_EXPIRED',
      });
    }

    if (String(row.admin_status) !== 'active') {
      clearCookie(req, res, CONFIG.cookies.adminSession, { sameSite: 'Strict' });
      return res.status(403).json({
        error: 'Administrator account is suspended.',
        code: 'ADMIN_SUSPENDED',
      });
    }

    const nowIso = new Date().toISOString();
    await db.execute({
      sql: 'UPDATE sessions SET last_active_at = ?, updated_at = ? WHERE id = ?',
      args: [nowIso, nowIso, String(row.session_id)],
    });

    req.admin = {
      id: String(row.admin_id),
      email: String(row.admin_email),
      full_name: String(row.admin_full_name),
      role: String(row.admin_role),
      status: String(row.admin_status),
    };
    req.adminSession = {
      id: String(row.session_id),
      expires_at: String(row.session_expires_at),
    };
    return next();
  } catch (err) {
    console.error('[auth] requireAdminAuth error:', err);
    return res.status(500).json({ error: 'Administrator verification failed.' });
  }
}
