import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, '..');
export const PRACTICALS_DIR = path.resolve(PROJECT_ROOT, 'practicals');
export const MIGRATIONS_DIR = path.resolve(PROJECT_ROOT, 'db', 'migrations');

export const PRACTICAL_SEED_DATA = [
  {
    slug: 'chapter1',
    display_order: 1,
    category: 'Colligative properties',
    title: 'Colligative Property One (Freezing Point Depression)',
    description: 'Investigate how a dissolved solute lowers the freezing point of a solvent and determine molar mass.',
    accent_tone: 'blue',
    file_name: 'chapter1.html',
    is_enabled: 1,
    is_coming_soon: 0,
  },
  {
    slug: 'chapter2',
    display_order: 2,
    category: 'Colligative properties',
    title: 'Colligative Property Two (Boiling Point Elevation)',
    description: 'Explore how solutes raise boiling temperature and observe the change in action.',
    accent_tone: 'violet',
    file_name: 'chapter2.html',
    is_enabled: 1,
    is_coming_soon: 0,
  },
  {
    slug: 'chapter3',
    display_order: 3,
    category: 'Liquid-liquid distribution',
    title: 'Stability Constant of I3− by the Distribution Method',
    description: 'See iodine distribute between water and carbon tetrachloride, then determine the triiodide stability constant by titration.',
    accent_tone: 'rose',
    file_name: 'chapter3.html',
    is_enabled: 1,
    is_coming_soon: 0,
  },
  {
    slug: 'chapter4',
    display_order: 4,
    category: 'Polymer chemistry',
    title: 'Determination of Molecular Size from Viscosity Measurements',
    description: 'Use viscosity measurements to explore the relationship between polymer flow and molecular size.',
    accent_tone: 'green',
    file_name: 'chapter4.html',
    is_enabled: 1,
    is_coming_soon: 0,
  },
  {
    slug: 'chapter5',
    display_order: 5,
    category: 'Reaction kinetics',
    title: 'Investigation of Reaction Kinetics: Oxidation of Iodide Ion by Persulphate Ion',
    description: 'Measure reaction rates and write a general rate law for the oxidation of iodide ion by persulphate ion.',
    accent_tone: 'amber',
    file_name: 'chapter5.html',
    is_enabled: 1,
    is_coming_soon: 0,
  },
  {
    slug: 'chapter6',
    display_order: 6,
    category: 'Langmuir Adsorption Isotherm',
    title: 'Adsorption of Oxalic Acid on Charcoal',
    description: 'Study how oxalic acid concentration relates to adsorption at the charcoal surface.',
    accent_tone: 'green',
    file_name: 'chapter6.html',
    is_enabled: 1,
    is_coming_soon: 0,
  },
  {
    slug: 'chapter7',
    display_order: 7,
    category: 'Indicator chemistry',
    title: 'Acid Dissociation Constant of Methyl Red',
    description: 'Explore acid-base equilibria and determine the acid dissociation constant of methyl red across pH.',
    accent_tone: 'blue',
    file_name: 'chapter7.html',
    is_enabled: 1,
    is_coming_soon: 0,
  },
  {
    slug: 'chapter8',
    display_order: 8,
    category: 'Electrochemistry',
    title: 'Cyclic Voltammetric Study of Quinone–Hydroquinone',
    description: 'Investigate the redox behaviour of the quinone–hydroquinone system using cyclic voltammetry.',
    accent_tone: 'violet',
    file_name: null,
    is_enabled: 0,
    is_coming_soon: 1,
  },
];

let clientInstance = null;
let configuredUrl = null;
let configuredPragmas = false;

function resolveDatabaseConfig() {
  const isProd = process.env.NODE_ENV === 'production';
  const rawUrl = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim() || undefined;

  if (!rawUrl) {
    if (isProd) {
      throw new Error('TURSO_DATABASE_URL must be configured in production.');
    }
    const dataDir = path.resolve(PROJECT_ROOT, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    return {
      url: `file:${path.resolve(dataDir, 'dev.db')}`,
      authToken: undefined,
      isLocalFile: true,
    };
  }

  const isLocalFile = rawUrl.startsWith('file:');
  if (isLocalFile) {
    const filePath = rawUrl.slice('file:'.length);
    if (filePath && filePath !== ':memory:') {
      const resolved = path.isAbsolute(filePath)
        ? filePath
        : path.resolve(PROJECT_ROOT, filePath);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      return { url: `file:${resolved}`, authToken: undefined, isLocalFile: true };
    }
  }

  return { url: rawUrl, authToken, isLocalFile };
}

export function getDb() {
  const cfg = resolveDatabaseConfig();
  if (clientInstance && configuredUrl === cfg.url) {
    return clientInstance;
  }
  clientInstance = createClient({
    url: cfg.url,
    authToken: cfg.authToken,
  });
  configuredUrl = cfg.url;
  configuredPragmas = false;
  return clientInstance;
}

export function isLocalFileDb() {
  return resolveDatabaseConfig().isLocalFile;
}

export async function ensurePragmas(db = getDb()) {
  if (configuredPragmas) return;
  try {
    await db.execute('PRAGMA foreign_keys = ON');
    if (isLocalFileDb()) {
      await db.execute('PRAGMA busy_timeout = 5000');
      await db.execute('PRAGMA journal_mode = WAL');
    }
    configuredPragmas = true;
  } catch (err) {
    // Remote libSQL / Turso already enforces WAL; still ensure foreign keys on connection
    try {
      await db.execute('PRAGMA foreign_keys = ON');
    } catch {
      // Ignore unsupported pragma error on remote proxy
    }
    configuredPragmas = true;
  }
}

export function resetDbClient() {
  if (clientInstance && typeof clientInstance.close === 'function') {
    try {
      clientInstance.close();
    } catch {
      // Ignore close errors during reset
    }
  }
  clientInstance = null;
  configuredUrl = null;
  configuredPragmas = false;
}

function splitSqlStatements(sql) {
  const statements = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === '-' && next === '-') {
        inLineComment = true;
        i += 1;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i += 1;
        continue;
      }
    }
    if (ch === "'" && !inDouble) {
      if (inSingle && next === "'") {
        current += "''";
        i += 1;
        continue;
      }
      inSingle = !inSingle;
      current += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      current += ch;
      continue;
    }
    if (ch === ';' && !inSingle && !inDouble) {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = '';
      continue;
    }
    current += ch;
  }
  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

export async function runMigrations(db = getDb()) {
  await ensurePragmas(db);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);

  const appliedRes = await db.execute('SELECT id FROM schema_migrations');
  const applied = new Set(appliedRes.rows.map((r) => String(r.id)));

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const newlyApplied = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const statements = splitSqlStatements(sql);
    for (const stmt of statements) {
      await db.execute(stmt);
    }
    await db.execute({
      sql: 'INSERT OR IGNORE INTO schema_migrations (id) VALUES (?)',
      args: [file],
    });
    newlyApplied.push(file);
  }
  return newlyApplied;
}

export async function ensurePracticalsSeeded(db = getDb()) {
  await ensurePragmas(db);
  for (const p of PRACTICAL_SEED_DATA) {
    await db.execute({
      sql: `
        INSERT INTO practicals (slug, display_order, category, title, description, accent_tone, file_name, is_enabled, is_coming_soon)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(slug) DO NOTHING
      `,
      args: [
        p.slug,
        p.display_order,
        p.category,
        p.title,
        p.description,
        p.accent_tone,
        p.file_name,
        p.is_enabled,
        p.is_coming_soon,
      ],
    });
  }
}

function isRetryableBusyError(err) {
  const msg = `${err?.message || ''} ${err?.code || ''}`.toLowerCase();
  return (
    msg.includes('sqlite_busy') ||
    msg.includes('database is locked') ||
    msg.includes('locked') ||
    msg.includes('busy')
  );
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Executes a callback inside an atomic write transaction (BEGIN IMMEDIATE on SQLite/libSQL)
 * with retry/backoff for transient SQLITE_BUSY errors under concurrent requests.
 */
export async function withWriteTransaction(fn, maxRetries = 8) {
  const db = getDb();
  await ensurePragmas(db);

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    let tx = null;
    try {
      tx = await db.transaction('write');
      await tx.execute('PRAGMA foreign_keys = ON');
      const result = await fn(tx);
      await tx.commit();
      return result;
    } catch (err) {
      if (tx && !tx.closed) {
        try {
          await tx.rollback();
        } catch {
          // Ignore rollback failure after broken tx
        }
      }
      if (isRetryableBusyError(err) && attempt < maxRetries) {
        const delay = 25 * Math.pow(1.6, attempt) + Math.floor(Math.random() * 40);
        await sleep(delay);
        continue;
      }
      throw err;
    } finally {
      if (tx && typeof tx.close === 'function') {
        try {
          tx.close();
        } catch {
          // Ignore close error
        }
      }
    }
  }
  throw new Error('Write transaction exceeded retry limit.');
}

export function newId() {
  return crypto.randomUUID();
}
