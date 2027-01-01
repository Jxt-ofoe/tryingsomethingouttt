import { newId, getDb, ensurePragmas } from '../db.js';
import { CONFIG } from '../config.js';
import { getClientIp } from './rateLimit.js';

const SENSITIVE_KEYS = /password|hash|token|secret|cookie|authorization/i;

function sanitizeDetails(details) {
  if (!details || typeof details !== 'object') return null;
  const clean = {};
  for (const [key, value] of Object.entries(details)) {
    if (SENSITIVE_KEYS.test(key)) continue;
    if (typeof value === 'string') clean[key] = value.slice(0, 300);
    else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      clean[key] = value;
    } else if (Array.isArray(value)) {
      clean[key] = value.slice(0, 20);
    }
  }
  return JSON.stringify(clean);
}

export async function logActivity(
  dbOrTx,
  {
    actorType = 'system',
    studentId = null,
    adminId = null,
    deviceId = null,
    eventType,
    severity = 'info',
    suspicious = false,
    req = null,
    details = null,
  },
) {
  const ip = req ? getClientIp(req) : null;
  const ua = req ? String(req.headers?.['user-agent'] || '').slice(0, 400) : null;
  const safeDetails = sanitizeDetails(details);

  await dbOrTx.execute({
    sql: `
      INSERT INTO activity_logs (
        id, actor_type, student_id, admin_id, device_id,
        event_type, severity, suspicious, ip_address, user_agent, details
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    args: [
      newId(),
      actorType,
      studentId,
      adminId,
      deviceId,
      String(eventType),
      severity,
      suspicious ? 1 : 0,
      ip,
      ua,
      safeDetails,
    ],
  });
}

export async function detectSimultaneousActivity({ studentId, currentDeviceId, currentIp, req }) {
  try {
    const db = getDb();
    await ensurePragmas(db);
    const cutoffIso = new Date(Date.now() - CONFIG.simultaneousWindowMs).toISOString();

    const otherRes = await db.execute({
      sql: `
        SELECT id, device_name, last_ip, last_active_at
        FROM devices
        WHERE student_id = ?
          AND id != ?
          AND status = 'active'
          AND last_active_at >= ?
          AND last_ip IS NOT NULL
          AND last_ip != ?
        LIMIT 1
      `,
      args: [studentId, currentDeviceId, cutoffIso, currentIp],
    });

    if (otherRes.rows.length === 0) return false;

    const throttleIso = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const recentLog = await db.execute({
      sql: `
        SELECT id FROM activity_logs
        WHERE student_id = ?
          AND event_type = 'suspicious_simultaneous_activity'
          AND created_at >= ?
        LIMIT 1
      `,
      args: [studentId, throttleIso],
    });
    if (recentLog.rows.length > 0) return true;

    const other = otherRes.rows[0];
    await logActivity(db, {
      actorType: 'student',
      studentId,
      deviceId: currentDeviceId,
      eventType: 'suspicious_simultaneous_activity',
      severity: 'warning',
      suspicious: true,
      req,
      details: {
        current_ip: currentIp,
        other_device_id: String(other.id),
        other_device_name: String(other.device_name),
        other_ip: String(other.last_ip),
        other_last_active_at: String(other.last_active_at),
      },
    });
    return true;
  } catch {
    return false;
  }
}
