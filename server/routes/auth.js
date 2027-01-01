import express from 'express';
import { CONFIG } from '../config.js';
import { getDb, ensurePragmas, withWriteTransaction, newId } from '../db.js';
import { hashPassword, verifyPassword, validatePasswordStrength } from '../security/password.js';
import { generateOpaqueToken, sha256Hex, signScopedToken } from '../security/tokens.js';
import { parseCookies, setCookie, clearCookie } from '../security/cookies.js';
import { ensureCsrfCookie, requireCsrf } from '../security/csrf.js';
import { getClientIp, checkRateLimit, recordRateLimitFailure, clearRateLimit } from '../security/rateLimit.js';
import { parseDeviceInfo } from '../security/deviceInfo.js';
import { logActivity, detectSimultaneousActivity } from '../security/audit.js';
import { requireStudentAuth } from '../middleware/auth.js';

const router = express.Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const STUDENT_ID_RE = /^[A-Z0-9][A-Z0-9/_-]{3,31}$/;

function normalizeStudentId(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

function normalizeEmail(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

function normalizeName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 120);
}

function isUniqueConstraintError(err) {
  const msg = `${err?.message || ''} ${err?.code || ''}`.toLowerCase();
  return msg.includes('unique constraint') || msg.includes('sqlite_constraint');
}

router.get('/csrf', (req, res) => {
  const csrfToken = ensureCsrfCookie(req, res);
  res.json({ csrfToken });
});

// Read-only session bootstrap check (returns booleans only, no PII, no audit noise).
// Protected endpoints (/api/auth/me, /api/admin/*, /api/practicals/*) still enforce full middleware.
router.get('/session', async (req, res) => {
  const csrfToken = ensureCsrfCookie(req, res);
  const cookies = parseCookies(req);
  const rawStudent = cookies[CONFIG.cookies.session];
  const rawDevice = cookies[CONFIG.cookies.device];
  const rawAdmin = cookies[CONFIG.cookies.adminSession];
  const nowIso = new Date().toISOString();

  let student = false;
  let admin = false;

  try {
    const db = getDb();
    await ensurePragmas(db);

    if (rawStudent && rawDevice) {
      const sRes = await db.execute({
        sql: `
          SELECT sess.id
          FROM sessions sess
          INNER JOIN students s ON s.id = sess.student_id
          INNER JOIN devices d ON d.id = sess.device_id
          WHERE sess.token_hash = ?
            AND sess.actor_type = 'student'
            AND sess.revoked_at IS NULL
            AND sess.expires_at > ?
            AND s.status = 'active'
            AND d.status = 'active'
            AND d.token_hash = ?
          LIMIT 1
        `,
        args: [sha256Hex(rawStudent), nowIso, sha256Hex(rawDevice)],
      });
      student = sRes.rows.length > 0;
    }

    if (rawAdmin) {
      const aRes = await db.execute({
        sql: `
          SELECT sess.id
          FROM sessions sess
          INNER JOIN admin_users a ON a.id = sess.admin_id
          WHERE sess.token_hash = ?
            AND sess.actor_type = 'admin'
            AND sess.revoked_at IS NULL
            AND sess.expires_at > ?
            AND a.status = 'active'
          LIMIT 1
        `,
        args: [sha256Hex(rawAdmin), nowIso],
      });
      admin = aRes.rows.length > 0;
    }
  } catch {
    student = false;
    admin = false;
  }

  return res.json({ csrfToken, authenticated: { student, admin } });
});

router.post('/register', requireCsrf, async (req, res) => {
  const ip = getClientIp(req);
  const ipLimitKey = `register:ip:${ip}`;
  const ipCheck = await checkRateLimit(ipLimitKey, CONFIG.rateLimits.registerIp);
  if (!ipCheck.allowed) {
    res.setHeader('Retry-After', String(ipCheck.retryAfterSec));
    return res.status(429).json({
      error: `Too many registration attempts. Please try again in ${Math.ceil(ipCheck.retryAfterSec / 60)} minute(s).`,
      code: 'RATE_LIMITED',
    });
  }

  const studentId = normalizeStudentId(req.body?.student_id);
  const fullName = normalizeName(req.body?.full_name);
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;

  if (!STUDENT_ID_RE.test(studentId)) {
    return res.status(400).json({ error: 'Please enter a valid university student ID.', code: 'INVALID_STUDENT_ID' });
  }
  if (fullName.length < 2) {
    return res.status(400).json({ error: 'Please enter your full name.', code: 'INVALID_NAME' });
  }
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid university email address.', code: 'INVALID_EMAIL' });
  }
  const pwErr = validatePasswordStrength(password);
  if (pwErr) {
    return res.status(400).json({ error: pwErr, code: 'WEAK_PASSWORD' });
  }

  try {
    const passwordHash = await hashPassword(password);
    const nowIso = new Date().toISOString();

    const outcome = await withWriteTransaction(async (tx) => {
      const sRes = await tx.execute({
        sql: 'SELECT id, student_id, status, password_hash, email FROM students WHERE student_id = ? LIMIT 1',
        args: [studentId],
      });

      if (sRes.rows.length === 0) {
        await logActivity(tx, {
          actorType: 'anonymous',
          eventType: 'registration_rejected_unapproved',
          severity: 'warning',
          suspicious: true,
          req,
          details: { student_id: studentId },
        });
        return {
          status: 403,
          body: {
            error: 'This university student ID has not been pre-approved by the laboratory administrator.',
            code: 'STUDENT_ID_NOT_APPROVED',
          },
        };
      }

      const student = sRes.rows[0];
      if (String(student.status) === 'suspended') {
        return {
          status: 403,
          body: {
            error: 'This student account is suspended. Please contact the laboratory administrator.',
            code: 'ACCOUNT_SUSPENDED',
          },
        };
      }
      if (student.password_hash || String(student.status) === 'active') {
        await logActivity(tx, {
          actorType: 'anonymous',
          studentId: String(student.id),
          eventType: 'duplicate_registration_blocked',
          severity: 'warning',
          suspicious: true,
          req,
          details: { student_id: studentId },
        });
        return {
          status: 409,
          body: {
            error: 'An account has already been registered for this university student ID. Please sign in instead.',
            code: 'DUPLICATE_ACCOUNT',
          },
        };
      }

      // Check email uniqueness across other students
      const emailRes = await tx.execute({
        sql: 'SELECT id FROM students WHERE email = ? AND id != ? LIMIT 1',
        args: [email, String(student.id)],
      });
      if (emailRes.rows.length > 0) {
        return {
          status: 409,
          body: {
            error: 'This email address is already registered to another student account.',
            code: 'EMAIL_IN_USE',
          },
        };
      }

      await tx.execute({
        sql: `
          UPDATE students
          SET full_name = ?, email = ?, password_hash = ?, status = 'active',
              registered_at = ?, updated_at = ?
          WHERE id = ?
        `,
        args: [fullName, email, passwordHash, nowIso, nowIso, String(student.id)],
      });

      await logActivity(tx, {
        actorType: 'student',
        studentId: String(student.id),
        eventType: 'student_registered',
        severity: 'info',
        suspicious: false,
        req,
        details: { student_id: studentId, email },
      });

      return {
        status: 201,
        body: {
          message: 'Account activated successfully. You can now sign in with your student ID and password.',
          student: {
            id: String(student.id),
            student_id: studentId,
            full_name: fullName,
            email,
            status: 'active',
            registered_at: nowIso,
          },
        },
      };
    });

    if (outcome.status >= 400) {
      await recordRateLimitFailure(ipLimitKey, CONFIG.rateLimits.registerIp);
    }
    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return res.status(409).json({
        error: 'An account with this student ID or email already exists.',
        code: 'DUPLICATE_ACCOUNT',
      });
    }
    console.error('[auth] register error:', err);
    return res.status(500).json({ error: 'Registration failed. Please try again.' });
  }
});

router.post('/login', requireCsrf, async (req, res) => {
  const ip = getClientIp(req);
  const studentId = normalizeStudentId(req.body?.student_id);
  const password = req.body?.password;

  const ipLimitKey = `login:ip:${ip}`;
  const sidLimitKey = `login:sid:${studentId || 'empty'}`;

  const [ipCheck, sidCheck] = await Promise.all([
    checkRateLimit(ipLimitKey, CONFIG.rateLimits.studentLoginIp),
    checkRateLimit(sidLimitKey, CONFIG.rateLimits.studentLoginId),
  ]);

  if (!ipCheck.allowed || !sidCheck.allowed) {
    const retryAfter = Math.max(ipCheck.retryAfterSec, sidCheck.retryAfterSec);
    const db = getDb();
    await ensurePragmas(db);
    await logActivity(db, {
      actorType: 'anonymous',
      eventType: 'rate_limit_exceeded',
      severity: 'warning',
      suspicious: true,
      req,
      details: { scope: 'student_login', student_id: studentId || null, retry_after_sec: retryAfter },
    });
    res.setHeader('Retry-After', String(retryAfter));
    return res.status(429).json({
      error: `Too many failed login attempts. Try again in ${Math.ceil(retryAfter / 60)} minute(s).`,
      code: 'RATE_LIMITED',
    });
  }

  if (!studentId || typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Student ID and password are required.', code: 'MISSING_CREDENTIALS' });
  }

  try {
    const db = getDb();
    await ensurePragmas(db);

    const sRes = await db.execute({
      sql: `
        SELECT id, student_id, full_name, email, department, password_hash, status, registered_at
        FROM students
        WHERE student_id = ?
        LIMIT 1
      `,
      args: [studentId],
    });

    const student = sRes.rows[0] || null;
    const valid = await verifyPassword(student?.password_hash ? String(student.password_hash) : null, password);

    if (!student || !student.password_hash || !valid) {
      await Promise.all([
        recordRateLimitFailure(ipLimitKey, CONFIG.rateLimits.studentLoginIp),
        recordRateLimitFailure(sidLimitKey, CONFIG.rateLimits.studentLoginId),
      ]);
      await logActivity(db, {
        actorType: 'anonymous',
        studentId: student ? String(student.id) : null,
        eventType: 'login_failed',
        severity: 'warning',
        suspicious: true,
        req,
        details: {
          student_id: studentId,
          reason: !student ? 'unknown_id' : !student.password_hash ? 'unregistered_account' : 'invalid_password',
        },
      });
      if (student && !student.password_hash && String(student.status) === 'pending') {
        return res.status(403).json({
          error: 'This student ID has not completed registration yet. Please create your password on the registration page.',
          code: 'ACCOUNT_NOT_REGISTERED',
        });
      }
      return res.status(401).json({
        error: 'Invalid university student ID or password.',
        code: 'INVALID_CREDENTIALS',
      });
    }

    if (String(student.status) === 'suspended') {
      await logActivity(db, {
        actorType: 'student',
        studentId: String(student.id),
        eventType: 'suspended_login_attempt',
        severity: 'warning',
        suspicious: true,
        req,
        details: { student_id: studentId },
      });
      return res.status(403).json({
        error: 'Your account has been suspended by the laboratory administrator.',
        code: 'ACCOUNT_SUSPENDED',
      });
    }

    if (String(student.status) !== 'active') {
      return res.status(403).json({
        error: 'Your account is not active. Please register or contact the administrator.',
        code: 'ACCOUNT_NOT_ACTIVE',
      });
    }

    await Promise.all([clearRateLimit(ipLimitKey), clearRateLimit(sidLimitKey)]);

    const cookies = parseCookies(req);
    const existingRawDeviceToken = cookies[CONFIG.cookies.device] || null;
    const existingDeviceHash = existingRawDeviceToken ? sha256Hex(existingRawDeviceToken) : null;
    const deviceInfo = parseDeviceInfo(req, req.body?.device_label, req.body?.device_type);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(nowMs + CONFIG.sessionTtlMs).toISOString();
    const studentRowId = String(student.id);

    const txResult = await withWriteTransaction(async (tx) => {
      // Re-verify account is still active inside transaction
      const statusCheck = await tx.execute({
        sql: 'SELECT status FROM students WHERE id = ? LIMIT 1',
        args: [studentRowId],
      });
      if (statusCheck.rows.length === 0 || String(statusCheck.rows[0].status) !== 'active') {
        return {
          status: 403,
          body: { error: 'Your account is no longer active.', code: 'ACCOUNT_SUSPENDED' },
        };
      }

      let deviceRow = null;
      let rawDeviceTokenToSet = existingRawDeviceToken;
      let isNewDevice = false;

      if (existingDeviceHash) {
        const dRes = await tx.execute({
          sql: `
            SELECT id, slot_number, device_name, device_type, status, registered_at
            FROM devices
            WHERE student_id = ? AND token_hash = ? AND status = 'active'
            LIMIT 1
          `,
          args: [studentRowId, existingDeviceHash],
        });
        if (dRes.rows.length > 0) {
          deviceRow = {
            id: String(dRes.rows[0].id),
            slot_number: Number(dRes.rows[0].slot_number),
            device_name: String(dRes.rows[0].device_name),
            device_type: String(dRes.rows[0].device_type),
            registered_at: String(dRes.rows[0].registered_at),
          };
          await tx.execute({
            sql: `
              UPDATE devices
              SET last_active_at = ?, last_ip = ?, user_agent = ?, updated_at = ?
              WHERE id = ?
            `,
            args: [nowIso, ip, deviceInfo.userAgent, nowIso, deviceRow.id],
          });
        }
      }

      if (!deviceRow) {
        const activeRes = await tx.execute({
          sql: `
            SELECT id, slot_number, device_name, device_type, registered_at, last_active_at
            FROM devices
            WHERE student_id = ? AND status = 'active'
            ORDER BY slot_number ASC
          `,
          args: [studentRowId],
        });

        const usedSlots = new Set(activeRes.rows.map((r) => Number(r.slot_number)));
        let freeSlot = null;
        for (let slot = 1; slot <= CONFIG.maxDevicesPerStudent; slot += 1) {
          if (!usedSlots.has(slot)) {
            freeSlot = slot;
            break;
          }
        }

        if (freeSlot === null) {
          await logActivity(tx, {
            actorType: 'student',
            studentId: studentRowId,
            eventType: 'device_limit_blocked',
            severity: 'warning',
            suspicious: true,
            req,
            details: {
              attempted_device_name: deviceInfo.deviceName,
              attempted_device_type: deviceInfo.deviceType,
              active_device_count: activeRes.rows.length,
            },
          });

          const replacementToken = signScopedToken(
            {
              purpose: 'device_replacement_request',
              studentId: studentRowId,
              deviceName: deviceInfo.deviceName,
              deviceType: deviceInfo.deviceType,
            },
            CONFIG.replacementTokenTtlMs,
          );

          return {
            status: 403,
            body: {
              code: 'DEVICE_LIMIT_REACHED',
              error: 'Device limit reached. Each student account may only have 2 active registered devices. Submit a device replacement request for administrator approval.',
              devices: activeRes.rows.map((r) => ({
                id: String(r.id),
                slot_number: Number(r.slot_number),
                device_name: String(r.device_name),
                device_type: String(r.device_type),
                registered_at: String(r.registered_at),
                last_active_at: String(r.last_active_at),
              })),
              attempted_device: {
                device_name: deviceInfo.deviceName,
                device_type: deviceInfo.deviceType,
              },
              replacement_token: replacementToken,
            },
          };
        }

        const newDeviceId = newId();
        rawDeviceTokenToSet = generateOpaqueToken(32);
        const newDeviceTokenHash = sha256Hex(rawDeviceTokenToSet);

        try {
          await tx.execute({
            sql: `
              INSERT INTO devices (
                id, student_id, slot_number, token_hash, device_name, device_type,
                user_agent, metadata_hash, status, registered_at, last_active_at, last_ip,
                created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
            `,
            args: [
              newDeviceId,
              studentRowId,
              freeSlot,
              newDeviceTokenHash,
              deviceInfo.deviceName,
              deviceInfo.deviceType,
              deviceInfo.userAgent,
              deviceInfo.metadataHash,
              nowIso,
              nowIso,
              ip,
              nowIso,
              nowIso,
            ],
          });
        } catch (insertErr) {
          if (isUniqueConstraintError(insertErr)) {
            const currentRes = await tx.execute({
              sql: `
                SELECT id, slot_number, device_name, device_type, registered_at, last_active_at
                FROM devices
                WHERE student_id = ? AND status = 'active'
                ORDER BY slot_number ASC
              `,
              args: [studentRowId],
            });
            await logActivity(tx, {
              actorType: 'student',
              studentId: studentRowId,
              eventType: 'device_limit_blocked',
              severity: 'warning',
              suspicious: true,
              req,
              details: { reason: 'concurrent_slot_race', attempted_device_name: deviceInfo.deviceName },
            });
            const replacementToken = signScopedToken(
              {
                purpose: 'device_replacement_request',
                studentId: studentRowId,
                deviceName: deviceInfo.deviceName,
                deviceType: deviceInfo.deviceType,
              },
              CONFIG.replacementTokenTtlMs,
            );
            return {
              status: 403,
              body: {
                code: 'DEVICE_LIMIT_REACHED',
                error: 'Device limit reached. Each student account may only have 2 active registered devices.',
                devices: currentRes.rows.map((r) => ({
                  id: String(r.id),
                  slot_number: Number(r.slot_number),
                  device_name: String(r.device_name),
                  device_type: String(r.device_type),
                  registered_at: String(r.registered_at),
                  last_active_at: String(r.last_active_at),
                })),
                attempted_device: {
                  device_name: deviceInfo.deviceName,
                  device_type: deviceInfo.deviceType,
                },
                replacement_token: replacementToken,
              },
            };
          }
          throw insertErr;
        }

        deviceRow = {
          id: newDeviceId,
          slot_number: freeSlot,
          device_name: deviceInfo.deviceName,
          device_type: deviceInfo.deviceType,
          registered_at: nowIso,
        };
        isNewDevice = true;

        await logActivity(tx, {
          actorType: 'student',
          studentId: studentRowId,
          deviceId: newDeviceId,
          eventType: 'device_registered',
          severity: 'info',
          suspicious: false,
          req,
          details: {
            slot_number: freeSlot,
            device_name: deviceInfo.deviceName,
            device_type: deviceInfo.deviceType,
          },
        });
      }

      // Enforce ONE active session per registered device
      await tx.execute({
        sql: `
          UPDATE sessions
          SET revoked_at = ?, revoked_reason = 'replaced_by_new_login', updated_at = ?
          WHERE student_id = ? AND device_id = ? AND actor_type = 'student' AND revoked_at IS NULL
        `,
        args: [nowIso, nowIso, studentRowId, deviceRow.id],
      });

      const rawSessionToken = generateOpaqueToken(32);
      const sessionId = newId();
      await tx.execute({
        sql: `
          INSERT INTO sessions (
            id, actor_type, student_id, device_id, token_hash, ip_address, user_agent,
            expires_at, last_active_at, created_at, updated_at
          ) VALUES (?, 'student', ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        args: [
          sessionId,
          studentRowId,
          deviceRow.id,
          sha256Hex(rawSessionToken),
          ip,
          deviceInfo.userAgent,
          expiresIso,
          nowIso,
          nowIso,
          nowIso,
        ],
      });

      await tx.execute({
        sql: 'UPDATE students SET last_login_at = ?, updated_at = ? WHERE id = ?',
        args: [nowIso, nowIso, studentRowId],
      });

      await logActivity(tx, {
        actorType: 'student',
        studentId: studentRowId,
        deviceId: deviceRow.id,
        eventType: 'login_success',
        severity: 'info',
        suspicious: false,
        req,
        details: {
          device_name: deviceRow.device_name,
          device_slot: deviceRow.slot_number,
          new_device_registered: isNewDevice,
        },
      });

      const countRes = await tx.execute({
        sql: "SELECT COUNT(*) AS cnt FROM devices WHERE student_id = ? AND status = 'active'",
        args: [studentRowId],
      });

      return {
        status: 200,
        rawSessionToken,
        rawDeviceTokenToSet,
        isNewDevice,
        body: {
          student: {
            id: studentRowId,
            student_id: String(student.student_id),
            full_name: String(student.full_name),
            email: student.email ? String(student.email) : null,
            department: student.department ? String(student.department) : null,
            status: String(student.status),
            registered_at: student.registered_at ? String(student.registered_at) : null,
            last_login_at: nowIso,
          },
          device: {
            ...deviceRow,
            last_active_at: nowIso,
            is_new: isNewDevice,
          },
          active_device_count: Number(countRes.rows[0]?.cnt || 1),
          max_devices: CONFIG.maxDevicesPerStudent,
        },
      };
    });

    if (txResult.status !== 200) {
      return res.status(txResult.status).json(txResult.body);
    }

    // Set HttpOnly device + session cookies (preserve device token across logouts)
    setCookie(req, res, CONFIG.cookies.device, txResult.rawDeviceTokenToSet, {
      httpOnly: true,
      sameSite: 'Lax',
      maxAge: CONFIG.deviceCookieMaxAgeSec,
    });
    setCookie(req, res, CONFIG.cookies.session, txResult.rawSessionToken, {
      httpOnly: true,
      sameSite: 'Lax',
      maxAge: Math.floor(CONFIG.sessionTtlMs / 1000),
    });
    ensureCsrfCookie(req, res);

    // Check simultaneous login/activity anomaly outside tx
    await detectSimultaneousActivity({
      studentId: studentRowId,
      currentDeviceId: txResult.body.device.id,
      currentIp: ip,
      req,
    });

    return res.status(200).json(txResult.body);
  } catch (err) {
    console.error('[auth] login error:', err);
    return res.status(500).json({ error: 'Sign in failed. Please try again.' });
  }
});

router.post('/logout', requireCsrf, async (req, res) => {
  try {
    const cookies = parseCookies(req);
    const rawSession = cookies[CONFIG.cookies.session];
    if (rawSession) {
      const db = getDb();
      await ensurePragmas(db);
      const tokenHash = sha256Hex(rawSession);
      const nowIso = new Date().toISOString();
      const sRes = await db.execute({
        sql: "SELECT id, student_id, device_id FROM sessions WHERE token_hash = ? AND actor_type = 'student' LIMIT 1",
        args: [tokenHash],
      });
      if (sRes.rows.length > 0) {
        const row = sRes.rows[0];
        await db.execute({
          sql: "UPDATE sessions SET revoked_at = ?, revoked_reason = 'user_logout', updated_at = ? WHERE id = ? AND revoked_at IS NULL",
          args: [nowIso, nowIso, String(row.id)],
        });
        await logActivity(db, {
          actorType: 'student',
          studentId: String(row.student_id),
          deviceId: String(row.device_id),
          eventType: 'logout',
          severity: 'info',
          suspicious: false,
          req,
        });
      }
    }
    // Clear session cookie ONLY — keep vl_device cookie so the approved device stays recognized
    clearCookie(req, res, CONFIG.cookies.session, { sameSite: 'Lax' });
    return res.json({ success: true });
  } catch (err) {
    console.error('[auth] logout error:', err);
    clearCookie(req, res, CONFIG.cookies.session, { sameSite: 'Lax' });
    return res.json({ success: true });
  }
});

router.get('/me', requireStudentAuth, async (req, res) => {
  try {
    const db = getDb();
    await ensurePragmas(db);
    const countRes = await db.execute({
      sql: "SELECT COUNT(*) AS cnt FROM devices WHERE student_id = ? AND status = 'active'",
      args: [req.student.id],
    });
    const csrfToken = ensureCsrfCookie(req, res);
    return res.json({
      student: req.student,
      device: req.device,
      active_device_count: Number(countRes.rows[0]?.cnt || 0),
      max_devices: CONFIG.maxDevicesPerStudent,
      csrfToken,
    });
  } catch (err) {
    console.error('[auth] me error:', err);
    return res.status(500).json({ error: 'Could not load profile.' });
  }
});

router.post('/change-password', requireStudentAuth, requireCsrf, async (req, res) => {
  const currentPassword = req.body?.current_password;
  const newPassword = req.body?.new_password;

  if (typeof currentPassword !== 'string' || !currentPassword) {
    return res.status(400).json({ error: 'Current password is required.' });
  }
  const pwErr = validatePasswordStrength(newPassword);
  if (pwErr) {
    return res.status(400).json({ error: pwErr, code: 'WEAK_PASSWORD' });
  }
  if (currentPassword === newPassword) {
    return res.status(400).json({ error: 'New password must be different from your current password.' });
  }

  try {
    const db = getDb();
    await ensurePragmas(db);
    const sRes = await db.execute({
      sql: 'SELECT password_hash FROM students WHERE id = ? LIMIT 1',
      args: [req.student.id],
    });
    const valid = await verifyPassword(String(sRes.rows[0]?.password_hash || ''), currentPassword);
    if (!valid) {
      return res.status(401).json({ error: 'Current password is incorrect.', code: 'INVALID_CURRENT_PASSWORD' });
    }

    const newHash = await hashPassword(newPassword);
    const nowIso = new Date().toISOString();

    await withWriteTransaction(async (tx) => {
      await tx.execute({
        sql: 'UPDATE students SET password_hash = ?, updated_at = ? WHERE id = ?',
        args: [newHash, nowIso, req.student.id],
      });
      // Revoke all OTHER sessions so any other device must reauthenticate
      await tx.execute({
        sql: `
          UPDATE sessions
          SET revoked_at = ?, revoked_reason = 'password_changed', updated_at = ?
          WHERE student_id = ? AND actor_type = 'student' AND id != ? AND revoked_at IS NULL
        `,
        args: [nowIso, nowIso, req.student.id, req.session.id],
      });
      await logActivity(tx, {
        actorType: 'student',
        studentId: req.student.id,
        deviceId: req.device.id,
        eventType: 'password_changed',
        severity: 'info',
        suspicious: false,
        req,
      });
    });

    return res.json({ success: true, message: 'Password updated. All other active sessions have been signed out.' });
  } catch (err) {
    console.error('[auth] change-password error:', err);
    return res.status(500).json({ error: 'Failed to update password.' });
  }
});

router.post('/password-reset/request', requireCsrf, async (req, res) => {
  const ip = getClientIp(req);
  const ipKey = `pwreset:ip:${ip}`;
  const limitCheck = await checkRateLimit(ipKey, CONFIG.rateLimits.passwordResetIp);
  if (!limitCheck.allowed) {
    res.setHeader('Retry-After', String(limitCheck.retryAfterSec));
    return res.status(429).json({
      error: 'Too many password reset requests. Please try again later.',
      code: 'RATE_LIMITED',
    });
  }
  await recordRateLimitFailure(ipKey, CONFIG.rateLimits.passwordResetIp);

  const studentId = normalizeStudentId(req.body?.student_id);
  const email = normalizeEmail(req.body?.email);
  const genericResponse = {
    success: true,
    message: 'If that student ID and email match an active account, a password reset token has been generated. For this demonstration environment, contact your laboratory administrator to obtain your reset link.',
  };

  if (!studentId || !EMAIL_RE.test(email)) {
    return res.json(genericResponse);
  }

  try {
    const db = getDb();
    await ensurePragmas(db);
    const sRes = await db.execute({
      sql: "SELECT id FROM students WHERE student_id = ? AND email = ? AND status = 'active' LIMIT 1",
      args: [studentId, email],
    });

    if (sRes.rows.length > 0) {
      const sid = String(sRes.rows[0].id);
      const rawToken = generateOpaqueToken(32);
      const expiresIso = new Date(Date.now() + CONFIG.selfResetTokenTtlMs).toISOString();

      await db.execute({
        sql: `
          INSERT INTO password_reset_tokens (id, student_id, token_hash, issued_by, expires_at)
          VALUES (?, ?, ?, 'student', ?)
        `,
        args: [newId(), sid, sha256Hex(rawToken), expiresIso],
      });

      await logActivity(db, {
        actorType: 'student',
        studentId: sid,
        eventType: 'password_reset_requested',
        severity: 'info',
        suspicious: false,
        req,
        details: { student_id: studentId },
      });
    }

    return res.json(genericResponse);
  } catch (err) {
    console.error('[auth] password-reset request error:', err);
    return res.json(genericResponse);
  }
});

router.post('/password-reset/confirm', requireCsrf, async (req, res) => {
  const ip = getClientIp(req);
  const ipKey = `pwreset-confirm:ip:${ip}`;
  const limitCheck = await checkRateLimit(ipKey, CONFIG.rateLimits.passwordResetIp);
  if (!limitCheck.allowed) {
    res.setHeader('Retry-After', String(limitCheck.retryAfterSec));
    return res.status(429).json({ error: 'Too many attempts. Please try again later.', code: 'RATE_LIMITED' });
  }

  const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  const newPassword = req.body?.new_password;

  if (!rawToken || rawToken.length < 20) {
    await recordRateLimitFailure(ipKey, CONFIG.rateLimits.passwordResetIp);
    return res.status(400).json({ error: 'Invalid or expired reset token.', code: 'INVALID_RESET_TOKEN' });
  }

  const pwErr = validatePasswordStrength(newPassword);
  if (pwErr) {
    return res.status(400).json({ error: pwErr, code: 'WEAK_PASSWORD' });
  }

  try {
    const newHash = await hashPassword(newPassword);
    const tokenHash = sha256Hex(rawToken);
    const nowIso = new Date().toISOString();

    const outcome = await withWriteTransaction(async (tx) => {
      const tRes = await tx.execute({
        sql: `
          SELECT id, student_id, expires_at, used_at
          FROM password_reset_tokens
          WHERE token_hash = ?
          LIMIT 1
        `,
        args: [tokenHash],
      });

      if (tRes.rows.length === 0) {
        return { status: 400, body: { error: 'Invalid or expired reset token.', code: 'INVALID_RESET_TOKEN' } };
      }

      const row = tRes.rows[0];
      if (row.used_at || Date.parse(String(row.expires_at)) <= Date.now()) {
        return { status: 400, body: { error: 'This reset token has expired or has already been used.', code: 'EXPIRED_RESET_TOKEN' } };
      }

      const studentId = String(row.student_id);
      await tx.execute({
        sql: 'UPDATE password_reset_tokens SET used_at = ? WHERE id = ?',
        args: [nowIso, String(row.id)],
      });
      await tx.execute({
        sql: 'UPDATE students SET password_hash = ?, updated_at = ? WHERE id = ?',
        args: [newHash, nowIso, studentId],
      });
      // Invalidate ALL active sessions after a password reset
      await tx.execute({
        sql: `
          UPDATE sessions
          SET revoked_at = ?, revoked_reason = 'password_reset', updated_at = ?
          WHERE student_id = ? AND actor_type = 'student' AND revoked_at IS NULL
        `,
        args: [nowIso, nowIso, studentId],
      });
      await logActivity(tx, {
        actorType: 'student',
        studentId,
        eventType: 'password_reset_completed',
        severity: 'info',
        suspicious: false,
        req,
      });

      return {
        status: 200,
        body: {
          success: true,
          message: 'Your password has been reset. All previous sessions have been signed out. Please sign in with your new password.',
        },
      };
    });

    if (outcome.status !== 200) {
      await recordRateLimitFailure(ipKey, CONFIG.rateLimits.passwordResetIp);
    } else {
      await clearRateLimit(ipKey);
      clearCookie(req, res, CONFIG.cookies.session, { sameSite: 'Lax' });
    }
    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('[auth] password-reset confirm error:', err);
    return res.status(500).json({ error: 'Could not complete password reset.' });
  }
});

export default router;
