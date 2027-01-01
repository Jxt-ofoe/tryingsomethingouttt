import 'dotenv/config';
import { getDb, runMigrations, ensurePracticalsSeeded, newId } from '../server/db.js';
import { hashPassword } from '../server/security/password.js';

async function main() {
  const isProd = process.env.NODE_ENV === 'production';
  const db = getDb();
  await runMigrations(db);
  await ensurePracticalsSeeded(db);

  const adminEmail = (
    process.env.ADMIN_BOOTSTRAP_EMAIL || (!isProd ? 'admin@lab.edu' : '')
  )
    .trim()
    .toLowerCase();
  const adminPassword =
    process.env.ADMIN_BOOTSTRAP_PASSWORD || (!isProd ? 'AdminLab2027!' : '');
  const adminName = (
    process.env.ADMIN_BOOTSTRAP_NAME || 'Lab Administrator'
  ).trim();

  if (!adminEmail || !adminPassword) {
    console.warn(
      'Skipping admin bootstrap: set ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD.',
    );
  } else {
    const existing = await db.execute({
      sql: 'SELECT id FROM admin_users WHERE email = ?',
      args: [adminEmail],
    });
    if (existing.rows.length === 0) {
      const passwordHash = await hashPassword(adminPassword);
      await db.execute({
        sql: `
          INSERT INTO admin_users (id, email, full_name, password_hash, role, status)
          VALUES (?, ?, ?, ?, 'super_admin', 'active')
        `,
        args: [newId(), adminEmail, adminName, passwordHash],
      });
      console.log(`Created bootstrap admin account: ${adminEmail}`);
      if (!process.env.ADMIN_BOOTSTRAP_PASSWORD && !isProd) {
        console.log('Development admin password: AdminLab2027! (change before deploying)');
      }
    } else {
      console.log(`Admin account already exists: ${adminEmail}`);
    }
  }

  const shouldSeedDemoStudents =
    process.env.SEED_DEMO_STUDENTS === 'true' || !isProd;
  if (shouldSeedDemoStudents) {
    const demoStudents = [
      { student_id: 'UG2027001', full_name: 'Ama Mensah', email: 'ama.mensah@st.ug.edu.gh', department: 'Chemistry' },
      { student_id: 'UG2027002', full_name: 'Kwame Boateng', email: 'kwame.boateng@st.ug.edu.gh', department: 'Chemistry' },
    ];
    for (const s of demoStudents) {
      const exists = await db.execute({
        sql: 'SELECT id FROM students WHERE student_id = ?',
        args: [s.student_id],
      });
      if (exists.rows.length === 0) {
        await db.execute({
          sql: `
            INSERT INTO students (id, student_id, full_name, email, department, status)
            VALUES (?, ?, ?, ?, ?, 'pending')
          `,
          args: [newId(), s.student_id, s.full_name, s.email, s.department],
        });
        console.log(`Seeded pre-approved pending student ID: ${s.student_id} (${s.full_name})`);
      }
    }
  }

  console.log('Seed completed cleanly.');
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
