import express from 'express';
import { CONFIG } from '../config.js';
import { getDb, ensurePragmas, withWriteTransaction, newId } from '../db.js';
import { verifyPassword } from '../security/password.js';
import { generateOpaqueToken, sha256Hex } from '../security/tokens.js';
import { parseCookies, setCookie, clearCookie } from '../security/cookies.js';
import { ensureCsrfCookie, requireCsrf } from '../security/csrf.js';
import { getClientIp, checkRateLimit, recordRateLimitFailure, clearRateLimit } from '../security/rateLimit.js';
import { logActivity } from '../security/audit.js';
import { requireAdminAuth } from '../middleware/auth.js';

const router = express.Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const STUDENT_ID_RE = /^[A-Z0-9][A-Z0-9/_-]{3,31}$/;

function sanitize(raw, maxLen = 200) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, maxLen);
}

function normalizeStudentId(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

function normalizeEmail(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

function parseCsvLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur.trim());
  return fields;
}

// ============================================================================
// Admin Authentication
// ============================================================================

router.post('/login', requireCsrf, async (req, res) => {
  const ip = getClientIp(req);
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;

  const ipKey = `admin_login:ip:${ip}`;
  const emailKey = `admin_login:email:${email || 'empty'}`;
  const [ipCheck, emailCheck] = await Promise.all([
    checkRateLimit(ipKey, CONFIG.rateLimits.adminLoginIp),
    checkRateLimit(emailKey, CONFIG.rateLimits.adminLoginEmail),
  ]);

  if (!ipCheck.allowed || !emailCheck.allowed) {
    const retryAfter = Math.max(ipCheck.retryAfterSec, emailCheck.retryAfterSec);
    res.setHeader('Retry-After', String(retryAfter));
    return res.status(429).json({
      error: `Too many failed administrator login attempts. Try again in ${Math.ceil(retryAfter / 60)} minute(s).`,
      code: 'RATE_LIMITED',
    });
  }

  if (!EMAIL_RE.test(email) || typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Valid email and password are required.' });
  }

  try {
    const db = getDb();
    await ensurePragmas(db);
    const aRes = await db.execute({
      sql: 'SELECT id, email, full_name, password_hash, role, status FROM admin_users WHERE email = ? LIMIT 1',
      args: [email],
    });
    const admin = aRes.rows[0] || null;
    const valid = await verifyPassword(admin?.password_hash ? String(admin.password_hash) : null, password);

    if (!admin || !valid) {
      if (!admin) {
        const totalAdmins = await db.execute('SELECT COUNT(*) AS cnt FROM admin_users');
        if (Number(totalAdmins.rows[0]?.cnt || 0) === 0) {
          return res.status(503).json({
            error: 'No administrator account exists yet. Verify ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD (at least 8 characters) in Vercel Environment Variables and redeploy.',
            code: 'ADMIN_NOT_CONFIGURED',
          });
        }
      }
      await Promise.all([
        recordRateLimitFailure(ipKey, CONFIG.rateLimits.adminLoginIp),
        recordRateLimitFailure(emailKey, CONFIG.rateLimits.adminLoginEmail),
      ]);
      await logActivity(db, {
        actorType: 'anonymous',
        adminId: admin ? String(admin.id) : null,
        eventType: 'admin_login_failed',
        severity: 'warning',
        suspicious: true,
        req,
        details: { email },
      });
      return res.status(401).json({ error: 'Invalid administrator credentials.', code: 'INVALID_CREDENTIALS' });
    }

    if (String(admin.status) !== 'active') {
      return res.status(403).json({ error: 'Administrator account is suspended.', code: 'ADMIN_SUSPENDED' });
    }

    await Promise.all([clearRateLimit(ipKey), clearRateLimit(emailKey)]);

    const rawToken = generateOpaqueToken(32);
    const sessionId = newId();
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + CONFIG.adminSessionTtlMs).toISOString();
    const ua = String(req.headers?.['user-agent'] || '').slice(0, 400);

    await withWriteTransaction(async (tx) => {
      await tx.execute({
        sql: `
          INSERT INTO sessions (
            id, actor_type, admin_id, token_hash, ip_address, user_agent,
            expires_at, last_active_at, created_at, updated_at
          ) VALUES (?, 'admin', ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        args: [sessionId, String(admin.id), sha256Hex(rawToken), ip, ua, expiresIso, nowIso, nowIso, nowIso],
      });
      await tx.execute({
        sql: 'UPDATE admin_users SET last_login_at = ?, updated_at = ? WHERE id = ?',
        args: [nowIso, nowIso, String(admin.id)],
      });
      await logActivity(tx, {
        actorType: 'admin',
        adminId: String(admin.id),
        eventType: 'admin_login_success',
        severity: 'info',
        suspicious: false,
        req,
        details: { email: String(admin.email) },
      });
    });

    setCookie(req, res, CONFIG.cookies.adminSession, rawToken, {
      httpOnly: true,
      sameSite: 'Strict',
      maxAge: Math.floor(CONFIG.adminSessionTtlMs / 1000),
    });
    const csrfToken = ensureCsrfCookie(req, res);

    return res.json({
      admin: {
        id: String(admin.id),
        email: String(admin.email),
        full_name: String(admin.full_name),
        role: String(admin.role),
        status: String(admin.status),
      },
      csrfToken,
    });
  } catch (err) {
    console.error('[admin] login error:', err);
    return res.status(500).json({ error: 'Administrator sign-in failed.' });
  }
});

router.post('/logout', requireCsrf, async (req, res) => {
  try {
    const cookies = parseCookies(req);
    const raw = cookies[CONFIG.cookies.adminSession];
    if (raw) {
      const db = getDb();
      await ensurePragmas(db);
      const nowIso = new Date().toISOString();
      await db.execute({
        sql: "UPDATE sessions SET revoked_at = ?, revoked_reason = 'admin_logout', updated_at = ? WHERE token_hash = ? AND actor_type = 'admin' AND revoked_at IS NULL",
        args: [nowIso, nowIso, sha256Hex(raw)],
      });
    }
  } catch {
    // Still clear cookie
  }
  clearCookie(req, res, CONFIG.cookies.adminSession, { sameSite: 'Strict' });
  return res.json({ success: true });
});

router.get('/me', requireAdminAuth, (req, res) => {
  const csrfToken = ensureCsrfCookie(req, res);
  return res.json({ admin: req.admin, csrfToken });
});

// All remaining routes require administrator auth
router.use(requireAdminAuth);

// ============================================================================
// Overview
// ============================================================================

router.get('/overview', async (_req, res) => {
  try {
    const db = getDb();
    await ensurePragmas(db);
    const nowIso = new Date().toISOString();
    const dayAgoIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const [
      studentStats,
      deviceCount,
      pendingRequests,
      activeSessions,
      suspiciousCount,
      recentLogins,
      suspiciousEvents,
    ] = await Promise.all([
      db.execute(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
          SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) AS suspended
        FROM students
      `),
      db.execute("SELECT COUNT(*) AS cnt FROM devices WHERE status = 'active'"),
      db.execute("SELECT COUNT(*) AS cnt FROM device_requests WHERE status = 'pending'"),
      db.execute({
        sql: "SELECT COUNT(*) AS cnt FROM sessions WHERE actor_type = 'student' AND revoked_at IS NULL AND expires_at > ?",
        args: [nowIso],
      }),
      db.execute({
        sql: 'SELECT COUNT(*) AS cnt FROM activity_logs WHERE suspicious = 1 AND created_at >= ?',
        args: [dayAgoIso],
      }),
      db.execute(`
        SELECT
          al.id, al.event_type, al.ip_address, al.created_at, al.details,
          s.id AS student_row_id, s.student_id, s.full_name,
          d.device_name
        FROM activity_logs al
        LEFT JOIN students s ON s.id = al.student_id
        LEFT JOIN devices d ON d.id = al.device_id
        WHERE al.event_type IN ('login_success', 'admin_login_success')
        ORDER BY al.created_at DESC
        LIMIT 15
      `),
      db.execute(`
        SELECT
          al.id, al.actor_type, al.event_type, al.severity, al.ip_address, al.details, al.created_at,
          s.id AS student_row_id, s.student_id, s.full_name,
          d.device_name
        FROM activity_logs al
        LEFT JOIN students s ON s.id = al.student_id
        LEFT JOIN devices d ON d.id = al.device_id
        WHERE al.suspicious = 1
        ORDER BY al.created_at DESC
        LIMIT 15
      `),
    ]);

    const ss = studentStats.rows[0] || {};
    return res.json({
      stats: {
        totalStudents: Number(ss.total || 0),
        activeStudents: Number(ss.active || 0),
        pendingStudents: Number(ss.pending || 0),
        suspendedStudents: Number(ss.suspended || 0),
        totalActiveDevices: Number(deviceCount.rows[0]?.cnt || 0),
        pendingDeviceRequests: Number(pendingRequests.rows[0]?.cnt || 0),
        activeSessions: Number(activeSessions.rows[0]?.cnt || 0),
        suspiciousCount24h: Number(suspiciousCount.rows[0]?.cnt || 0),
      },
      recentLogins: recentLogins.rows.map((r) => ({
        id: String(r.id),
        event_type: String(r.event_type),
        student_row_id: r.student_row_id ? String(r.student_row_id) : null,
        student_id: r.student_id ? String(r.student_id) : null,
        full_name: r.full_name ? String(r.full_name) : null,
        device_name: r.device_name ? String(r.device_name) : null,
        ip_address: r.ip_address ? String(r.ip_address) : null,
        created_at: String(r.created_at),
      })),
      suspiciousEvents: suspiciousEvents.rows.map((r) => ({
        id: String(r.id),
        actor_type: String(r.actor_type),
        event_type: String(r.event_type),
        severity: String(r.severity),
        student_row_id: r.student_row_id ? String(r.student_row_id) : null,
        student_id: r.student_id ? String(r.student_id) : null,
        full_name: r.full_name ? String(r.full_name) : null,
        device_name: r.device_name ? String(r.device_name) : null,
        ip_address: r.ip_address ? String(r.ip_address) : null,
        details: r.details ? JSON.parse(String(r.details)) : null,
        created_at: String(r.created_at),
      })),
    });
  } catch (err) {
    console.error('[admin] overview error:', err);
    return res.status(500).json({ error: 'Could not load overview metrics.' });
  }
});

// ============================================================================
// Student Management
// ============================================================================

router.get('/students', async (req, res) => {
  const search = sanitize(String(req.query.search || ''), 80);
  const status = String(req.query.status || '').trim();
  const allowedStatuses = new Set(['pending', 'active', 'suspended']);

  try {
    const db = getDb();
    await ensurePragmas(db);
    const clauses = [];
    const args = [new Date().toISOString()];

    if (search) {
      clauses.push('(s.student_id LIKE ? OR s.full_name LIKE ? OR COALESCE(s.email, \'\') LIKE ?)');
      const like = `%${search}%`;
      args.push(like, like, like);
    }
    if (allowedStatuses.has(status)) {
      clauses.push('s.status = ?');
      args.push(status);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const result = await db.execute({
      sql: `
        SELECT
          s.id, s.student_id, s.full_name, s.email, s.department, s.status,
          s.registered_at, s.last_login_at, s.created_at,
          (SELECT COUNT(*) FROM devices d WHERE d.student_id = s.id AND d.status = 'active') AS active_device_count,
          (SELECT COUNT(*) FROM sessions sess WHERE sess.student_id = s.id AND sess.actor_type = 'student' AND sess.revoked_at IS NULL AND sess.expires_at > ?) AS active_session_count
        FROM students s
        ${where}
        ORDER BY s.created_at DESC
        LIMIT 250
      `,
      args,
    });

    return res.json({
      students: result.rows.map((r) => ({
        id: String(r.id),
        student_id: String(r.student_id),
        full_name: String(r.full_name),
        email: r.email ? String(r.email) : null,
        department: r.department ? String(r.department) : null,
        status: String(r.status),
        registered_at: r.registered_at ? String(r.registered_at) : null,
        last_login_at: r.last_login_at ? String(r.last_login_at) : null,
        created_at: String(r.created_at),
        active_device_count: Number(r.active_device_count || 0),
        active_session_count: Number(r.active_session_count || 0),
      })),
    });
  } catch (err) {
    console.error('[admin] list students error:', err);
    return res.status(500).json({ error: 'Could not load students.' });
  }
});

router.post('/students', requireCsrf, async (req, res) => {
  const studentId = normalizeStudentId(req.body?.student_id);
  const fullName = sanitize(req.body?.full_name || studentId, 120);
  const email = req.body?.email ? normalizeEmail(req.body.email) : null;
  const department = req.body?.department ? sanitize(req.body.department, 100) : null;

  if (!STUDENT_ID_RE.test(studentId)) {
    return res.status(400).json({ error: 'Student ID must be 4–32 alphanumeric characters (may include /, _, -).' });
  }
  if (fullName.length < 2) {
    return res.status(400).json({ error: 'Full name must be at least 2 characters.' });
  }
  if (email && !EMAIL_RE.test(email)) {
    return res.status(400).json({ error: 'Please provide a valid email address or leave it blank.' });
  }

  try {
    const db = getDb();
    await ensurePragmas(db);
    const id = newId();
    const nowIso = new Date().toISOString();

    await withWriteTransaction(async (tx) => {
      await tx.execute({
        sql: `
          INSERT INTO students (
            id, student_id, full_name, email, department, status, created_by_admin_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)
        `,
        args: [id, studentId, fullName, email, department, req.admin.id, nowIso, nowIso],
      });
      await logActivity(tx, {
        actorType: 'admin',
        adminId: req.admin.id,
        studentId: id,
        eventType: 'admin_student_added',
        severity: 'info',
        suspicious: false,
        req,
        details: { student_id: studentId, full_name: fullName },
      });
    });

    return res.status(201).json({
      student: {
        id,
        student_id: studentId,
        full_name: fullName,
        email,
        department,
        status: 'pending',
        active_device_count: 0,
        active_session_count: 0,
        created_at: nowIso,
      },
    });
  } catch (err) {
    if (String(err?.message || '').toLowerCase().includes('unique constraint')) {
      return res.status(409).json({ error: 'A student with that ID or email already exists.' });
    }
    console.error('[admin] create student error:', err);
    return res.status(500).json({ error: 'Could not add student.' });
  }
});

router.post('/students/import-csv', requireCsrf, async (req, res) => {
  const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
  if (!csvText.trim()) {
    return res.status(400).json({ error: 'Please paste CSV content or upload a CSV file.' });
  }

  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return res.status(400).json({ error: 'CSV contains no rows.' });
  }
  if (lines.length > 501) {
    return res.status(400).json({ error: 'Please import at most 500 students at a time.' });
  }

  const firstCols = parseCsvLine(lines[0]).map((c) => c.toLowerCase().replace(/\s+/g, '_'));
  const hasHeader = firstCols.some((c) => ['student_id', 'studentid', 'id', 'university_id'].includes(c));
  const dataLines = hasHeader ? lines.slice(1) : lines;

  let idxSid = 0;
  let idxName = 1;
  let idxEmail = 2;
  let idxDept = 3;
  if (hasHeader) {
    idxSid = firstCols.findIndex((c) => ['student_id', 'studentid', 'id', 'university_id'].includes(c));
    idxName = firstCols.findIndex((c) => ['full_name', 'fullname', 'name'].includes(c));
    idxEmail = firstCols.findIndex((c) => c.includes('email'));
    idxDept = firstCols.findIndex((c) => c.includes('dept') || c.includes('department'));
  }

  let imported = 0;
  let skipped = 0;
  const errors = [];
  const nowIso = new Date().toISOString();

  try {
    await withWriteTransaction(async (tx) => {
      for (let i = 0; i < dataLines.length; i += 1) {
        const lineNo = hasHeader ? i + 2 : i + 1;
        const cols = parseCsvLine(dataLines[i]);
        const studentId = normalizeStudentId(idxSid >= 0 ? cols[idxSid] || '' : '');
        const fullName = sanitize(idxName >= 0 ? cols[idxName] || '' : '', 120) || studentId;
        const rawEmail = idxEmail >= 0 ? cols[idxEmail] || '' : '';
        const email = rawEmail ? normalizeEmail(rawEmail) : null;
        const department = idxDept >= 0 ? sanitize(cols[idxDept] || '', 100) || null : null;

        if (!STUDENT_ID_RE.test(studentId)) {
          errors.push({ line: lineNo, student_id: studentId || '(empty)', error: 'Invalid student ID format.' });
          continue;
        }
        if (email && !EMAIL_RE.test(email)) {
          errors.push({ line: lineNo, student_id: studentId, error: `Invalid email: ${email}` });
          continue;
        }

        const dupCheck = await tx.execute({
          sql: email
            ? 'SELECT id FROM students WHERE student_id = ? OR email = ? LIMIT 1'
            : 'SELECT id FROM students WHERE student_id = ? LIMIT 1',
          args: email ? [studentId, email] : [studentId],
        });

        if (dupCheck.rows.length > 0) {
          skipped += 1;
          continue;
        }

        await tx.execute({
          sql: `
            INSERT INTO students (
              id, student_id, full_name, email, department, status, created_by_admin_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)
          `,
          args: [newId(), studentId, fullName, email, department, req.admin.id, nowIso, nowIso],
        });
        imported += 1;
      }

      await logActivity(tx, {
        actorType: 'admin',
        adminId: req.admin.id,
        eventType: 'admin_csv_import',
        severity: 'info',
        suspicious: false,
        req,
        details: { imported, skipped, error_count: errors.length },
      });
    });

    return res.json({ imported, skipped, errors });
  } catch (err) {
    console.error('[admin] csv import error:', err);
    return res.status(500).json({ error: 'CSV import failed.' });
  }
});

router.get('/students/:id', async (req, res) => {
  const sid = String(req.params.id || '');
  try {
    const db = getDb();
    await ensurePragmas(db);
    const sRes = await db.execute({
      sql: `
        SELECT id, student_id, full_name, email, department, status,
               registered_at, last_login_at, created_at, updated_at
        FROM students
        WHERE id = ?
        LIMIT 1
      `,
      args: [sid],
    });
    if (sRes.rows.length === 0) {
      return res.status(404).json({ error: 'Student not found.' });
    }

    const nowIso = new Date().toISOString();
    const [devicesRes, sessionsRes, requestsRes, logsRes] = await Promise.all([
      db.execute({
        sql: `
          SELECT id, slot_number, device_name, device_type, status, registered_at,
                 last_active_at, last_ip, revoked_at, revoke_reason
          FROM devices
          WHERE student_id = ?
          ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, registered_at DESC
        `,
        args: [sid],
      }),
      db.execute({
        sql: `
          SELECT sess.id, sess.device_id, sess.ip_address, sess.expires_at,
                 sess.last_active_at, sess.revoked_at, sess.revoked_reason, sess.created_at,
                 d.device_name
          FROM sessions sess
          LEFT JOIN devices d ON d.id = sess.device_id
          WHERE sess.student_id = ? AND sess.actor_type = 'student'
          ORDER BY sess.created_at DESC
          LIMIT 25
        `,
        args: [sid],
      }),
      db.execute({
        sql: `
          SELECT dr.id, dr.old_device_id, dr.requested_device_name, dr.requested_device_type,
                 dr.reason, dr.status, dr.admin_note, dr.reviewed_at, dr.created_at,
                 d.device_name AS old_device_name
          FROM device_requests dr
          INNER JOIN devices d ON d.id = dr.old_device_id
          WHERE dr.student_id = ?
          ORDER BY dr.created_at DESC
        `,
        args: [sid],
      }),
      db.execute({
        sql: `
          SELECT id, event_type, severity, suspicious, ip_address, details, created_at
          FROM activity_logs
          WHERE student_id = ?
          ORDER BY created_at DESC
          LIMIT 30
        `,
        args: [sid],
      }),
    ]);

    const s = sRes.rows[0];
    return res.json({
      student: {
        id: String(s.id),
        student_id: String(s.student_id),
        full_name: String(s.full_name),
        email: s.email ? String(s.email) : null,
        department: s.department ? String(s.department) : null,
        status: String(s.status),
        registered_at: s.registered_at ? String(s.registered_at) : null,
        last_login_at: s.last_login_at ? String(s.last_login_at) : null,
        created_at: String(s.created_at),
      },
      devices: devicesRes.rows.map((r) => ({
        id: String(r.id),
        slot_number: Number(r.slot_number),
        device_name: String(r.device_name),
        device_type: String(r.device_type),
        status: String(r.status),
        registered_at: String(r.registered_at),
        last_active_at: String(r.last_active_at),
        last_ip: r.last_ip ? String(r.last_ip) : null,
        revoked_at: r.revoked_at ? String(r.revoked_at) : null,
        revoke_reason: r.revoke_reason ? String(r.revoke_reason) : null,
      })),
      sessions: sessionsRes.rows.map((r) => ({
        id: String(r.id),
        device_id: r.device_id ? String(r.device_id) : null,
        device_name: r.device_name ? String(r.device_name) : null,
        ip_address: r.ip_address ? String(r.ip_address) : null,
        expires_at: String(r.expires_at),
        last_active_at: String(r.last_active_at),
        revoked_at: r.revoked_at ? String(r.revoked_at) : null,
        revoked_reason: r.revoked_reason ? String(r.revoked_reason) : null,
        is_active: !r.revoked_at && String(r.expires_at) > nowIso,
        created_at: String(r.created_at),
      })),
      requests: requestsRes.rows.map((r) => ({
        id: String(r.id),
        old_device_name: String(r.old_device_name),
        requested_device_name: r.requested_device_name ? String(r.requested_device_name) : null,
        reason: String(r.reason),
        status: String(r.status),
        admin_note: r.admin_note ? String(r.admin_note) : null,
        reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
        created_at: String(r.created_at),
      })),
      logs: logsRes.rows.map((r) => ({
        id: String(r.id),
        event_type: String(r.event_type),
        severity: String(r.severity),
        suspicious: Number(r.suspicious) === 1,
        ip_address: r.ip_address ? String(r.ip_address) : null,
        details: r.details ? JSON.parse(String(r.details)) : null,
        created_at: String(r.created_at),
      })),
    });
  } catch (err) {
    console.error('[admin] get student error:', err);
    return res.status(500).json({ error: 'Could not load student profile.' });
  }
});

router.patch('/students/:id/status', requireCsrf, async (req, res) => {
  const sid = String(req.params.id || '');
  const nextStatus = String(req.body?.status || '').trim();
  if (!['active', 'suspended'].includes(nextStatus)) {
    return res.status(400).json({ error: 'Status must be "active" or "suspended".' });
  }

  try {
    const outcome = await withWriteTransaction(async (tx) => {
      const sRes = await tx.execute({
        sql: 'SELECT id, student_id, status, password_hash FROM students WHERE id = ? LIMIT 1',
        args: [sid],
      });
      if (sRes.rows.length === 0) {
        return { status: 404, body: { error: 'Student not found.' } };
      }
      const student = sRes.rows[0];
      if (nextStatus === 'active' && !student.password_hash) {
        return { status: 400, body: { error: 'Cannot activate a student who has not completed registration yet.' } };
      }

      const nowIso = new Date().toISOString();
      await tx.execute({
        sql: 'UPDATE students SET status = ?, updated_at = ? WHERE id = ?',
        args: [nextStatus, nowIso, sid],
      });

      if (nextStatus === 'suspended') {
        await tx.execute({
          sql: `
            UPDATE sessions
            SET revoked_at = ?, revoked_reason = 'account_suspended', updated_at = ?
            WHERE student_id = ? AND actor_type = 'student' AND revoked_at IS NULL
          `,
          args: [nowIso, nowIso, sid],
        });
      }

      await logActivity(tx, {
        actorType: 'admin',
        adminId: req.admin.id,
        studentId: sid,
        eventType: nextStatus === 'suspended' ? 'admin_student_suspended' : 'admin_student_activated',
        severity: nextStatus === 'suspended' ? 'warning' : 'info',
        suspicious: false,
        req,
        details: { student_id: String(student.student_id), previous_status: String(student.status) },
      });

      return { status: 200, body: { success: true, status: nextStatus } };
    });
    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('[admin] status update error:', err);
    return res.status(500).json({ error: 'Could not update student status.' });
  }
});

router.post('/students/:id/reset-password', requireCsrf, async (req, res) => {
  const sid = String(req.params.id || '');
  try {
    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawToken);
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + CONFIG.resetTokenTtlMs).toISOString();

    const outcome = await withWriteTransaction(async (tx) => {
      const sRes = await tx.execute({
        sql: 'SELECT id, student_id FROM students WHERE id = ? LIMIT 1',
        args: [sid],
      });
      if (sRes.rows.length === 0) {
        return { status: 404, body: { error: 'Student not found.' } };
      }

      await tx.execute({
        sql: `
          INSERT INTO password_reset_tokens (id, student_id, token_hash, issued_by, admin_id, expires_at)
          VALUES (?, ?, ?, 'admin', ?, ?)
        `,
        args: [newId(), sid, tokenHash, req.admin.id, expiresIso],
      });

      // Immediately invalidate active sessions when admin initiates reset
      await tx.execute({
        sql: `
          UPDATE sessions
          SET revoked_at = ?, revoked_reason = 'admin_password_reset', updated_at = ?
          WHERE student_id = ? AND actor_type = 'student' AND revoked_at IS NULL
        `,
        args: [nowIso, nowIso, sid],
      });

      await logActivity(tx, {
        actorType: 'admin',
        adminId: req.admin.id,
        studentId: sid,
        eventType: 'admin_password_reset_issued',
        severity: 'warning',
        suspicious: false,
        req,
        details: { student_id: String(sRes.rows[0].student_id), expires_at: expiresIso },
      });

      const baseUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
      return {
        status: 200,
        body: {
          success: true,
          resetToken: rawToken,
          resetUrl: `${baseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`,
          expiresAt: expiresIso,
        },
      };
    });

    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('[admin] reset password error:', err);
    return res.status(500).json({ error: 'Could not generate password reset link.' });
  }
});

router.post('/students/:id/revoke-sessions', requireCsrf, async (req, res) => {
  const sid = String(req.params.id || '');
  try {
    const nowIso = new Date().toISOString();
    const outcome = await withWriteTransaction(async (tx) => {
      const sRes = await tx.execute({
        sql: 'SELECT id, student_id FROM students WHERE id = ? LIMIT 1',
        args: [sid],
      });
      if (sRes.rows.length === 0) {
        return { status: 404, body: { error: 'Student not found.' } };
      }

      const upd = await tx.execute({
        sql: `
          UPDATE sessions
          SET revoked_at = ?, revoked_reason = 'admin_revoked', updated_at = ?
          WHERE student_id = ? AND actor_type = 'student' AND revoked_at IS NULL
        `,
        args: [nowIso, nowIso, sid],
      });

      await logActivity(tx, {
        actorType: 'admin',
        adminId: req.admin.id,
        studentId: sid,
        eventType: 'admin_sessions_revoked',
        severity: 'warning',
        suspicious: false,
        req,
        details: { student_id: String(sRes.rows[0].student_id), revoked_count: Number(upd.rowsAffected || 0) },
      });

      return { status: 200, body: { success: true, revoked_count: Number(upd.rowsAffected || 0) } };
    });

    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('[admin] revoke sessions error:', err);
    return res.status(500).json({ error: 'Could not revoke student sessions.' });
  }
});

// ============================================================================
// Device & Session Management
// ============================================================================

router.get('/devices', async (req, res) => {
  const status = String(req.query.status || '').trim();
  const studentFilter = sanitize(String(req.query.student_id || ''), 40).toUpperCase();
  const clauses = [];
  const args = [new Date().toISOString()];

  if (['active', 'revoked', 'replaced'].includes(status)) {
    clauses.push('d.status = ?');
    args.push(status);
  }
  if (studentFilter) {
    clauses.push('s.student_id LIKE ?');
    args.push(`%${studentFilter}%`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  try {
    const db = getDb();
    await ensurePragmas(db);
    const result = await db.execute({
      sql: `
        SELECT
          d.id, d.student_id AS student_row_id, d.slot_number, d.device_name,
          d.device_type, d.status, d.registered_at, d.last_active_at, d.last_ip,
          d.revoked_at, d.revoke_reason,
          s.student_id, s.full_name,
          (SELECT sess.id FROM sessions sess WHERE sess.device_id = d.id AND sess.actor_type = 'student' AND sess.revoked_at IS NULL AND sess.expires_at > ? LIMIT 1) AS active_session_id
        FROM devices d
        INNER JOIN students s ON s.id = d.student_id
        ${where}
        ORDER BY CASE WHEN d.status = 'active' THEN 0 ELSE 1 END, d.last_active_at DESC
        LIMIT 300
      `,
      args,
    });

    return res.json({
      devices: result.rows.map((r) => ({
        id: String(r.id),
        student_row_id: String(r.student_row_id),
        student_id: String(r.student_id),
        full_name: String(r.full_name),
        slot_number: Number(r.slot_number),
        device_name: String(r.device_name),
        device_type: String(r.device_type),
        status: String(r.status),
        registered_at: String(r.registered_at),
        last_active_at: String(r.last_active_at),
        last_ip: r.last_ip ? String(r.last_ip) : null,
        revoked_at: r.revoked_at ? String(r.revoked_at) : null,
        revoke_reason: r.revoke_reason ? String(r.revoke_reason) : null,
        active_session_id: r.active_session_id ? String(r.active_session_id) : null,
      })),
    });
  } catch (err) {
    console.error('[admin] list devices error:', err);
    return res.status(500).json({ error: 'Could not load registered devices.' });
  }
});

router.delete('/devices/:id', requireCsrf, async (req, res) => {
  const deviceId = String(req.params.id || '');
  const reason = sanitize(req.body?.reason || 'Removed by administrator', 200);
  try {
    const nowIso = new Date().toISOString();
    const outcome = await withWriteTransaction(async (tx) => {
      const dRes = await tx.execute({
        sql: 'SELECT id, student_id, device_name, status FROM devices WHERE id = ? LIMIT 1',
        args: [deviceId],
      });
      if (dRes.rows.length === 0) {
        return { status: 404, body: { error: 'Device not found.' } };
      }
      const d = dRes.rows[0];
      if (String(d.status) !== 'active') {
        return { status: 400, body: { error: 'Device is already inactive.' } };
      }

      await tx.execute({
        sql: `
          UPDATE devices
          SET status = 'revoked', revoked_at = ?, revoked_by_admin_id = ?, revoke_reason = ?, updated_at = ?
          WHERE id = ?
        `,
        args: [nowIso, req.admin.id, reason, nowIso, deviceId],
      });
      await tx.execute({
        sql: `
          UPDATE sessions
          SET revoked_at = ?, revoked_reason = 'device_removed', updated_at = ?
          WHERE device_id = ? AND actor_type = 'student' AND revoked_at IS NULL
        `,
        args: [nowIso, nowIso, deviceId],
      });
      await logActivity(tx, {
        actorType: 'admin',
        adminId: req.admin.id,
        studentId: String(d.student_id),
        deviceId,
        eventType: 'admin_device_removed',
        severity: 'warning',
        suspicious: false,
        req,
        details: { device_name: String(d.device_name), reason },
      });

      return { status: 200, body: { success: true } };
    });
    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('[admin] delete device error:', err);
    return res.status(500).json({ error: 'Could not remove device.' });
  }
});

router.get('/device-requests', async (req, res) => {
  const status = String(req.query.status || '').trim();
  const clause = ['pending', 'approved', 'rejected'].includes(status)
    ? 'WHERE dr.status = ?'
    : '';
  const args = clause ? [status] : [];

  try {
    const db = getDb();
    await ensurePragmas(db);
    const result = await db.execute({
      sql: `
        SELECT
          dr.id, dr.student_id AS student_row_id, dr.old_device_id,
          dr.requested_device_name, dr.requested_device_type, dr.reason,
          dr.status, dr.admin_note, dr.reviewed_at, dr.created_at,
          s.student_id, s.full_name,
          d.device_name AS old_device_name, d.device_type AS old_device_type, d.slot_number AS old_device_slot
        FROM device_requests dr
        INNER JOIN students s ON s.id = dr.student_id
        INNER JOIN devices d ON d.id = dr.old_device_id
        ${clause}
        ORDER BY CASE WHEN dr.status = 'pending' THEN 0 ELSE 1 END, dr.created_at DESC
        LIMIT 200
      `,
      args,
    });

    return res.json({
      requests: result.rows.map((r) => ({
        id: String(r.id),
        student_row_id: String(r.student_row_id),
        student_id: String(r.student_id),
        full_name: String(r.full_name),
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
    console.error('[admin] list device requests error:', err);
    return res.status(500).json({ error: 'Could not load device requests.' });
  }
});

router.post('/device-requests/:id/approve', requireCsrf, async (req, res) => {
  const reqId = String(req.params.id || '');
  const adminNote = sanitize(req.body?.admin_note || 'Approved by administrator', 300);

  try {
    const nowIso = new Date().toISOString();
    const outcome = await withWriteTransaction(async (tx) => {
      const rRes = await tx.execute({
        sql: `
          SELECT dr.id, dr.student_id, dr.old_device_id, dr.status, d.device_name AS old_device_name
          FROM device_requests dr
          INNER JOIN devices d ON d.id = dr.old_device_id
          WHERE dr.id = ?
          LIMIT 1
        `,
        args: [reqId],
      });
      if (rRes.rows.length === 0) {
        return { status: 404, body: { error: 'Device replacement request not found.' } };
      }
      const dr = rRes.rows[0];
      if (String(dr.status) !== 'pending') {
        return { status: 400, body: { error: 'This request has already been reviewed.' } };
      }

      const oldDeviceId = String(dr.old_device_id);
      const studentId = String(dr.student_id);

      // Mark old device as replaced, freeing its slot (1 or 2)
      await tx.execute({
        sql: `
          UPDATE devices
          SET status = 'replaced', revoked_at = ?, revoked_by_admin_id = ?,
              revoke_reason = 'Replaced via approved request', updated_at = ?
          WHERE id = ? AND status = 'active'
        `,
        args: [nowIso, req.admin.id, nowIso, oldDeviceId],
      });

      // Immediately revoke any sessions bound to the replaced device
      await tx.execute({
        sql: `
          UPDATE sessions
          SET revoked_at = ?, revoked_reason = 'device_replaced', updated_at = ?
          WHERE device_id = ? AND actor_type = 'student' AND revoked_at IS NULL
        `,
        args: [nowIso, nowIso, oldDeviceId],
      });

      await tx.execute({
        sql: `
          UPDATE device_requests
          SET status = 'approved', admin_note = ?, reviewed_by_admin_id = ?, reviewed_at = ?, updated_at = ?
          WHERE id = ?
        `,
        args: [adminNote, req.admin.id, nowIso, nowIso, reqId],
      });

      await logActivity(tx, {
        actorType: 'admin',
        adminId: req.admin.id,
        studentId,
        deviceId: oldDeviceId,
        eventType: 'admin_device_request_approved',
        severity: 'info',
        suspicious: false,
        req,
        details: {
          request_id: reqId,
          old_device_name: String(dr.old_device_name),
          admin_note: adminNote,
        },
      });

      return { status: 200, body: { success: true, status: 'approved' } };
    });
    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('[admin] approve request error:', err);
    return res.status(500).json({ error: 'Could not approve request.' });
  }
});

router.post('/device-requests/:id/reject', requireCsrf, async (req, res) => {
  const reqId = String(req.params.id || '');
  const adminNote = sanitize(req.body?.admin_note || 'Rejected by administrator', 300);

  try {
    const nowIso = new Date().toISOString();
    const outcome = await withWriteTransaction(async (tx) => {
      const rRes = await tx.execute({
        sql: 'SELECT id, student_id, old_device_id, status FROM device_requests WHERE id = ? LIMIT 1',
        args: [reqId],
      });
      if (rRes.rows.length === 0) {
        return { status: 404, body: { error: 'Device replacement request not found.' } };
      }
      const dr = rRes.rows[0];
      if (String(dr.status) !== 'pending') {
        return { status: 400, body: { error: 'This request has already been reviewed.' } };
      }

      await tx.execute({
        sql: `
          UPDATE device_requests
          SET status = 'rejected', admin_note = ?, reviewed_by_admin_id = ?, reviewed_at = ?, updated_at = ?
          WHERE id = ?
        `,
        args: [adminNote, req.admin.id, nowIso, nowIso, reqId],
      });

      await logActivity(tx, {
        actorType: 'admin',
        adminId: req.admin.id,
        studentId: String(dr.student_id),
        deviceId: String(dr.old_device_id),
        eventType: 'admin_device_request_rejected',
        severity: 'info',
        suspicious: false,
        req,
        details: { request_id: reqId, admin_note: adminNote },
      });

      return { status: 200, body: { success: true, status: 'rejected' } };
    });
    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('[admin] reject request error:', err);
    return res.status(500).json({ error: 'Could not reject request.' });
  }
});

router.post('/sessions/:id/revoke', requireCsrf, async (req, res) => {
  const sessionId = String(req.params.id || '');
  try {
    const nowIso = new Date().toISOString();
    const outcome = await withWriteTransaction(async (tx) => {
      const sRes = await tx.execute({
        sql: "SELECT id, student_id, device_id, revoked_at FROM sessions WHERE id = ? AND actor_type = 'student' LIMIT 1",
        args: [sessionId],
      });
      if (sRes.rows.length === 0) {
        return { status: 404, body: { error: 'Session not found.' } };
      }
      const s = sRes.rows[0];
      if (!s.revoked_at) {
        await tx.execute({
          sql: "UPDATE sessions SET revoked_at = ?, revoked_reason = 'admin_revoked', updated_at = ? WHERE id = ?",
          args: [nowIso, nowIso, sessionId],
        });
        await logActivity(tx, {
          actorType: 'admin',
          adminId: req.admin.id,
          studentId: s.student_id ? String(s.student_id) : null,
          deviceId: s.device_id ? String(s.device_id) : null,
          eventType: 'admin_session_revoked',
          severity: 'warning',
          suspicious: false,
          req,
          details: { session_id: sessionId },
        });
      }
      return { status: 200, body: { success: true } };
    });
    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('[admin] revoke session error:', err);
    return res.status(500).json({ error: 'Could not revoke session.' });
  }
});

// ============================================================================
// Practical Management (NO payments)
// ============================================================================

router.get('/practicals', async (_req, res) => {
  try {
    const db = getDb();
    await ensurePragmas(db);
    const result = await db.execute(`
      SELECT id, slug, display_order, category, title, description, accent_tone, file_name, is_enabled, is_coming_soon, updated_at
      FROM practicals
      ORDER BY display_order ASC
    `);
    return res.json({
      practicals: result.rows.map((r) => ({
        id: Number(r.id),
        slug: String(r.slug),
        display_order: Number(r.display_order),
        category: String(r.category),
        title: String(r.title),
        description: String(r.description),
        accent_tone: String(r.accent_tone),
        file_name: r.file_name ? String(r.file_name) : null,
        is_enabled: Number(r.is_enabled) === 1,
        is_coming_soon: Number(r.is_coming_soon) === 1,
        updated_at: String(r.updated_at),
      })),
    });
  } catch (err) {
    console.error('[admin] list practicals error:', err);
    return res.status(500).json({ error: 'Could not load practicals.' });
  }
});

router.patch('/practicals/:id', requireCsrf, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid practical ID.' });
  }
  const isEnabled = req.body?.is_enabled;
  if (typeof isEnabled !== 'boolean') {
    return res.status(400).json({ error: 'is_enabled must be a boolean.' });
  }

  try {
    const nowIso = new Date().toISOString();
    const outcome = await withWriteTransaction(async (tx) => {
      const pRes = await tx.execute({
        sql: 'SELECT id, slug, title, file_name, is_coming_soon FROM practicals WHERE id = ? LIMIT 1',
        args: [id],
      });
      if (pRes.rows.length === 0) {
        return { status: 404, body: { error: 'Practical not found.' } };
      }
      const p = pRes.rows[0];
      if (isEnabled && (Number(p.is_coming_soon) === 1 || !p.file_name)) {
        return { status: 400, body: { error: 'Cannot enable a practical simulation that has no uploaded simulation file yet.' } };
      }

      await tx.execute({
        sql: 'UPDATE practicals SET is_enabled = ?, updated_at = ? WHERE id = ?',
        args: [isEnabled ? 1 : 0, nowIso, id],
      });
      await logActivity(tx, {
        actorType: 'admin',
        adminId: req.admin.id,
        eventType: 'admin_practical_updated',
        severity: 'info',
        suspicious: false,
        req,
        details: { practical_id: id, slug: String(p.slug), is_enabled: isEnabled },
      });

      return { status: 200, body: { success: true, id, is_enabled: isEnabled } };
    });
    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('[admin] update practical error:', err);
    return res.status(500).json({ error: 'Could not update practical.' });
  }
});

// ============================================================================
// Audit Logs
// ============================================================================

router.get('/activity-logs', async (req, res) => {
  const suspiciousOnly = req.query.suspicious === 'true' || req.query.suspicious === '1';
  const severity = String(req.query.severity || '').trim();
  const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));

  const clauses = [];
  const args = [];
  if (suspiciousOnly) clauses.push('al.suspicious = 1');
  if (['info', 'warning', 'critical'].includes(severity)) {
    clauses.push('al.severity = ?');
    args.push(severity);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  args.push(limit);

  try {
    const db = getDb();
    await ensurePragmas(db);
    const result = await db.execute({
      sql: `
        SELECT
          al.id, al.actor_type, al.event_type, al.severity, al.suspicious,
          al.ip_address, al.details, al.created_at,
          s.student_id, s.full_name AS student_name,
          a.email AS admin_email,
          d.device_name
        FROM activity_logs al
        LEFT JOIN students s ON s.id = al.student_id
        LEFT JOIN admin_users a ON a.id = al.admin_id
        LEFT JOIN devices d ON d.id = al.device_id
        ${where}
        ORDER BY al.created_at DESC
        LIMIT ?
      `,
      args,
    });

    return res.json({
      logs: result.rows.map((r) => ({
        id: String(r.id),
        actor_type: String(r.actor_type),
        event_type: String(r.event_type),
        severity: String(r.severity),
        suspicious: Number(r.suspicious) === 1,
        student_id: r.student_id ? String(r.student_id) : null,
        student_name: r.student_name ? String(r.student_name) : null,
        admin_email: r.admin_email ? String(r.admin_email) : null,
        device_name: r.device_name ? String(r.device_name) : null,
        ip_address: r.ip_address ? String(r.ip_address) : null,
        details: r.details ? JSON.parse(String(r.details)) : null,
        created_at: String(r.created_at),
      })),
    });
  } catch (err) {
    console.error('[admin] list activity logs error:', err);
    return res.status(500).json({ error: 'Could not load activity logs.' });
  }
});

export default router;
