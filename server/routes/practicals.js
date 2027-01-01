import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getDb, ensurePragmas, PRACTICALS_DIR } from '../db.js';
import { requireStudentAuth, requireStudentPracticalAccess } from '../middleware/auth.js';
import { logActivity } from '../security/audit.js';

const router = express.Router();

const SAFE_FILE_RE = /^chapter[1-7]\.html$/;

export async function serveProtectedPracticalHtml(req, res) {
  const fileName = req.practical?.file_name;
  if (!fileName || !SAFE_FILE_RE.test(fileName)) {
    return res.status(404).json({ error: 'Practical file not available.' });
  }

  const resolvedPath = path.resolve(PRACTICALS_DIR, fileName);
  if (!resolvedPath.startsWith(PRACTICALS_DIR + path.sep)) {
    return res.status(403).json({ error: 'Invalid practical path.' });
  }

  try {
    if (!fs.existsSync(resolvedPath)) {
      return res.status(404).json({ error: 'Practical simulation file is missing.' });
    }

    const db = getDb();
    await ensurePragmas(db);
    await logActivity(db, {
      actorType: 'student',
      studentId: req.student.id,
      deviceId: req.device.id,
      eventType: 'practical_accessed',
      severity: 'info',
      suspicious: false,
      req,
      details: { slug: req.practical.slug, title: req.practical.title },
    });

    const html = await fs.promises.readFile(resolvedPath);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(html);
  } catch (err) {
    console.error('[practicals] serve error:', err);
    return res.status(500).json({ error: 'Unable to load practical simulation.' });
  }
}

router.get('/', requireStudentAuth, async (_req, res) => {
  try {
    const db = getDb();
    await ensurePragmas(db);
    const result = await db.execute(`
      SELECT id, slug, display_order, category, title, description, accent_tone, is_enabled, is_coming_soon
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
        is_enabled: Number(r.is_enabled) === 1,
        is_coming_soon: Number(r.is_coming_soon) === 1,
      })),
    });
  } catch (err) {
    console.error('[practicals] list error:', err);
    return res.status(500).json({ error: 'Could not load practicals.' });
  }
});

// Bridges chapter2.html's existing `<a href="index.html">← Practical book</a>` link back to the React dashboard
// without modifying the original simulation file.
router.get('/:slug/index.html', requireStudentAuth, (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.send(
    '<!doctype html><html><head><meta charset="utf-8"><title>Returning to Lab Dashboard</title></head><body><script>window.top.location.href="/dashboard";</script></body></html>',
  );
});

router.get('/:slug/content', requireStudentPracticalAccess, serveProtectedPracticalHtml);

export default router;
