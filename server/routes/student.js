import express from 'express';
import { CONFIG } from '../config.js';
import { getDb, ensurePragmas, withWriteTransaction, newId } from '../db.js';
import { requireStudentAuth } from '../middleware/auth.js';
import { requireCsrf } from '../security/csrf.js';
import { verifyScopedToken } from '../security/tokens.js';
import { getClientIp, checkRateLimit, recordRateLimitFailure } from '../security/rateLimit.js';
import { logActivity } from '../security/audit.js';

const router = express.Router();

const ALLOWED_DEVICE_TYPES = new Set(['desktop', 'mobile', 'tablet']);

function sanitize(raw, maxLen = 300) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, maxLen);
}

router.get('/devices', requireStudentAuth, async (req, res) => {
  try {
    const db = getDb();
    await ensurePragmas(db);
    const result = await db.execute({
      sql: `
        SELECT id, slot_number, device_name, device_type, status, registered_at, last_active_at, revoked_at, revoke_reason
        FROM devices
        WHERE student_id = ?
        ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, slot_number ASC, registered_at DESC
      `,
      args: [req.student.id],
    });

    const devices = result.rows.map((r) => ({
      id: String(r.id),
      slot_number: Number(r.slot_number),
      device_name: String(r.device_name),
      device_type: String(r.device_type),
      status: String(r.status),
      registered_at: String(r.registered_at),
      last_active_at: String(r.last_active_at),
      revoked_at: r.revoked_at ? String(r.revoked_at) : null,
      revoke_reason: r.revoke_reason ? String(r.revoke_reason) : null,
      is_current: String(r.id) === req.device.id,
    }));

    return res.json({
      devices,
      active_count: devices.filter((d) => d.status === 'active').length,
      max_devices: CONFIG.maxDevicesPerStudent,
    });
  } catch (err) {
    console.error('[student] list devices error:', err);
    return res.status(500).json({ error: 'Could not load registered devices.' });
  }
});

// Explicitly forbid students from removing their own registered devices
router.delete('/devices/:id', requireStudentAuth, requireCsrf, async (req, res) => {
  try {
    const db = getDb();
    await ensurePragmas(db);
    await logActivity(db, {
      actorType: 'student',
      studentId: req.student.id,
      deviceId: req.device.id,
      eventType: 'unauthorized_device_removal_attempt',
      severity: 'warning',
      suspicious: true,
      req,
      details: { target_device_id: String(req.params.id || '') },
    });
  } catch {
    // Still deny request even if audit write fails
  }
  return res.status(403).json({
    error: 'Students cannot remove registered devices. Please submit a device replacement request for administrator approval.',
    code: 'SELF_REMOVAL_FORBIDDEN',
  });
});

router.get('/device-requests', requireStudentAuth, async (req, res) => {
  try {
    const db = getDb();
    await ensurePragmas(db);
    const result = await db.execute({
      sql: `
        SELECT
          dr.id, dr.old_device_id, dr.requested_device_name, dr.requested_device_type,
          dr.reason, dr.status, dr.admin_note, dr.reviewed_at, dr.created_at,
          d.device_name AS old_device_name, d.device_type AS old_device_type, d.slot_number AS old_device_slot
        FROM device_requests dr
        INNER JOIN devices d ON d.id = dr.old_device_id
        WHERE dr.student_id = ?
        ORDER BY dr.created_at DESC
      `,
      args: [req.student.id],
    });
    return res.json({
      requests: result.rows.map((r) => ({
        id: String(r.id),
        old_device_id: String(r.old_device_id),
        old_device_name: String(r.old_device_name),
        old_device_type: String(r.old_device_type),
        old_device_slot: Number(r.old_device_slot),
        requested_device_name: r.requested_device_name ? String(r.requested_device_name) : null,
        requested_device_type: r.requested_device_type ? String(r.requested_device_type) : null,
        reason: String(r.reason),
        status: String(r.status),
        admin_note: r.admin_note ? String(r.admin_note) : null,
        reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
        created_at: String(r.created_at),
      })),
    });
  } catch (err) {
    console.error('[student] list device requests error:', err);
    return res.status(500).json({ error: 'Could not load device replacement requests.' });
  }
});

async function createReplacementRequest({ studentId, oldDeviceId, requestedName, requestedType, reason, actorDeviceId, req }) {
  if (!oldDeviceId || typeof oldDeviceId !== 'string') {
    return { status: 400, body: { error: 'Please select which registered device you want to replace.', code: 'MISSING_OLD_DEVICE' } };
  }
  const cleanReason = sanitize(reason, 500);
  if (cleanReason.length < 10) {
    return { status: 400, body: { error: 'Please explain why you need to replace this device (at least 10 characters).', code: 'REASON_TOO_SHORT' } };
  }
  const cleanReqName = sanitize(requestedName, 80) || null;
  const cleanReqType = ALLOWED_DEVICE_TYPES.has(requestedType) ? requestedType : null;

  try {
    return await withWriteTransaction(async (tx) => {
      // Strict ownership check prevents IDOR against another student's device
      const dRes = await tx.execute({
        sql: 'SELECT id, student_id, device_name, status FROM devices WHERE id = ? LIMIT 1',
        args: [oldDeviceId],
      });
      if (dRes.rows.length === 0 || String(dRes.rows[0].student_id) !== studentId) {
        await logActivity(tx, {
          actorType: 'student',
          studentId,
          deviceId: actorDeviceId || null,
          eventType: 'unauthorized_device_request_target',
          severity: 'critical',
          suspicious: true,
          req,
          details: { target_device_id: oldDeviceId },
        });
        return {
          status: 403,
          body: { error: 'You can only submit a replacement request for your own active registered device.', code: 'DEVICE_ACCESS_DENIED' },
        };
      }
      if (String(dRes.rows[0].status) !== 'active') {
        return {
          status: 400,
          body: { error: 'The selected device is no longer active.', code: 'DEVICE_NOT_ACTIVE' },
        };
      }

      const pendingRes = await tx.execute({
        sql: "SELECT id FROM device_requests WHERE student_id = ? AND old_device_id = ? AND status = 'pending' LIMIT 1",
        args: [studentId, oldDeviceId],
      });
      if (pendingRes.rows.length > 0) {
        return {
          status: 409,
          body: { error: 'A pending replacement request already exists for this device.', code: 'REQUEST_ALREADY_PENDING' },
        };
      }

      const reqId = newId();
      const nowIso = new Date().toISOString();
      await tx.execute({
        sql: `
          INSERT INTO device_requests (
            id, student_id, old_device_id, requested_device_name, requested_device_type,
            reason, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
        `,
        args: [reqId, studentId, oldDeviceId, cleanReqName, cleanReqType, cleanReason, nowIso, nowIso],
      });

      await logActivity(tx, {
        actorType: 'student',
        studentId,
        deviceId: actorDeviceId || oldDeviceId,
        eventType: 'device_replacement_requested',
        severity: 'info',
        suspicious: false,
        req,
        details: {
          request_id: reqId,
          old_device_name: String(dRes.rows[0].device_name),
          requested_device_name: cleanReqName,
        },
      });

      return {
        status: 201,
        body: {
          message: 'Device replacement request submitted for administrator review.',
          request: {
            id: reqId,
            old_device_id: oldDeviceId,
            old_device_name: String(dRes.rows[0].device_name),
            requested_device_name: cleanReqName,
            requested_device_type: cleanReqType,
            reason: cleanReason,
            status: 'pending',
            created_at: nowIso,
          },
        },
      };
    });
  } catch (err) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('unique constraint')) {
      return { status: 409, body: { error: 'A pending replacement request already exists for this device.', code: 'REQUEST_ALREADY_PENDING' } };
    }
    throw err;
  }
}

router.post('/device-requests', requireStudentAuth, requireCsrf, async (req, res) => {
  try {
    const result = await createReplacementRequest({
      studentId: req.student.id,
      oldDeviceId: req.body?.old_device_id,
      requestedName: req.body?.requested_device_name,
      requestedType: req.body?.requested_device_type,
      reason: req.body?.reason,
      actorDeviceId: req.device.id,
      req,
    });
    return res.status(result.status).json(result.body);
  } catch (err) {
    console.error('[student] create device request error:', err);
    return res.status(500).json({ error: 'Could not submit device replacement request.' });
  }
});

// Allows a student blocked by the 2-device cap to request replacement using a 15-min HMAC-signed token (no session granted)
router.post('/device-requests/from-blocked-login', requireCsrf, async (req, res) => {
  const ip = getClientIp(req);
  const ipKey = `blocked-req:ip:${ip}`;
  const limit = await checkRateLimit(ipKey, CONFIG.rateLimits.blockedRequestIp);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    return res.status(429).json({ error: 'Too many requests. Please try again later.', code: 'RATE_LIMITED' });
  }

  const verified = verifyScopedToken(req.body?.replacement_token, 'device_replacement_request');
  if (!verified || !verified.studentId) {
    await recordRateLimitFailure(ipKey, CONFIG.rateLimits.blockedRequestIp);
    return res.status(401).json({
      error: 'Your device replacement request link has expired. Please sign in again to submit a request.',
      code: 'REPLACEMENT_TOKEN_INVALID',
    });
  }

  try {
    const result = await createReplacementRequest({
      studentId: String(verified.studentId),
      oldDeviceId: req.body?.old_device_id,
      requestedName: req.body?.requested_device_name || verified.deviceName,
      requestedType: req.body?.requested_device_type || verified.deviceType,
      reason: req.body?.reason,
      actorDeviceId: null,
      req,
    });
    return res.status(result.status).json(result.body);
  } catch (err) {
    console.error('[student] blocked-login device request error:', err);
    return res.status(500).json({ error: 'Could not submit device replacement request.' });
  }
});

router.patch('/profile', requireStudentAuth, requireCsrf, async (req, res) => {
  // Explicitly disallow updating other accounts, role, status, or student_id
  if (
    (req.body?.id && req.body.id !== req.student.id) ||
    (req.body?.student_id && String(req.body.student_id).toUpperCase() !== req.student.student_id)
  ) {
    return res.status(403).json({ error: 'You may only update your own profile.', code: 'FORBIDDEN' });
  }

  const fullName = req.body?.full_name !== undefined ? sanitize(req.body.full_name, 120) : req.student.full_name;
  const department = req.body?.department !== undefined ? sanitize(req.body.department, 100) : req.student.department;

  if (!fullName || fullName.length < 2) {
    return res.status(400).json({ error: 'Full name must be at least 2 characters.' });
  }

  try {
    const db = getDb();
    await ensurePragmas(db);
    const nowIso = new Date().toISOString();
    await db.execute({
      sql: 'UPDATE students SET full_name = ?, department = ?, updated_at = ? WHERE id = ?',
      args: [fullName, department || null, nowIso, req.student.id],
    });
    return res.json({
      student: { ...req.student, full_name: fullName, department: department || null },
    });
  } catch (err) {
    console.error('[student] update profile error:', err);
    return res.status(500).json({ error: 'Could not update profile.' });
  }
});

export default router;
