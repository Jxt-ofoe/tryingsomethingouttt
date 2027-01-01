import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getDb, runMigrations, ensurePracticalsSeeded, withWriteTransaction, newId, PROJECT_ROOT } from './db.js';
import { hashPassword, validatePasswordStrength } from './security/password.js';
import { applySecurityHeaders } from './security/headers.js';
import { requireStudentAuth, requireStudentPracticalAccess } from './middleware/auth.js';
import authRoutes from './routes/auth.js';
import studentRoutes from './routes/student.js';
import practicalsRoutes, { serveProtectedPracticalHtml } from './routes/practicals.js';
import adminRoutes from './routes/admin.js';

const BOOTSTRAP_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
let readyPromise = null;

export async function ensureBootstrapAdmin(db) {
  const email = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase() || '';
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD?.trim() || '';
  const fullName = (process.env.ADMIN_BOOTSTRAP_NAME || 'Lab Administrator').trim().slice(0, 120) || 'Lab Administrator';

  if (!email || !password) return;
  if (!BOOTSTRAP_EMAIL_RE.test(email)) {
    console.warn('[bootstrap] Ignoring invalid ADMIN_BOOTSTRAP_EMAIL.');
    return;
  }
  if (password.length < 8) {
    console.warn('[bootstrap] Ignoring ADMIN_BOOTSTRAP_PASSWORD shorter than 8 characters.');
    return;
  }
  const pwErr = validatePasswordStrength(password);
  if (pwErr) {
    console.warn(`[bootstrap] ADMIN_BOOTSTRAP_PASSWORD warning: ${pwErr}`);
  }

  const countRes = await db.execute('SELECT COUNT(*) AS cnt FROM admin_users');
  if (Number(countRes.rows[0]?.cnt || 0) > 0) return;

  const passwordHash = await hashPassword(password);
  await withWriteTransaction(async (tx) => {
    const insideCount = await tx.execute('SELECT COUNT(*) AS cnt FROM admin_users');
    if (Number(insideCount.rows[0]?.cnt || 0) > 0) return;
    await tx.execute({
      sql: `
        INSERT OR IGNORE INTO admin_users (id, email, full_name, password_hash, role, status)
        VALUES (?, ?, ?, ?, 'super_admin', 'active')
      `,
      args: [newId(), email, fullName, passwordHash],
    });
  });
}

export function ensureReady() {
  if (!readyPromise) {
    readyPromise = (async () => {
      const db = getDb();
      await runMigrations(db);
      await ensurePracticalsSeeded(db);
      await ensureBootstrapAdmin(db);
    })().catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

export function resetReadyState() {
  readyPromise = null;
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(applySecurityHeaders);
  app.use(express.json({ limit: '1mb' }));

  app.use(async (_req, _res, next) => {
    try {
      await ensureReady();
      return next();
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'university-virtual-practical-lab' });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/student', studentRoutes);
  app.use('/api/practicals', practicalsRoutes);
  app.use('/api/admin', adminRoutes);

  // Protect legacy direct paths so simulation HTML is NEVER exposed unauthenticated
  app.get('/chapter:num.html', requireStudentPracticalAccess, serveProtectedPracticalHtml);
  app.get('/practicals/index.html', requireStudentAuth, (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(
      '<!doctype html><html><head><meta charset="utf-8"><title>Returning to Lab Dashboard</title></head><body><script>window.top.location.href="/dashboard";</script></body></html>',
    );
  });
  app.get('/practicals/:slug', requireStudentPracticalAccess, serveProtectedPracticalHtml);

  // Return 404 JSON for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Serve built Vite SPA in local production mode (Vercel serves dist/ directly via CDN)
  const distDir = path.resolve(PROJECT_ROOT, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false }));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      if (req.path.startsWith('/api/') || req.path.startsWith('/practicals/')) return next();
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        return res.sendFile(indexFile);
      }
      return next();
    });
  }

  // Safe error handler (never leaks stack traces or secrets)
  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON request body.' });
    }
    console.error('[server] unhandled error:', err?.message || err);
    return res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  return app;
}
