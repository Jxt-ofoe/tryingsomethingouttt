import 'dotenv/config';
import { getDb, runMigrations, ensurePracticalsSeeded } from '../server/db.js';

async function main() {
  const db = getDb();
  const applied = await runMigrations(db);
  await ensurePracticalsSeeded(db);
  console.log(
    applied.length
      ? `Applied migrations: ${applied.join(', ')}`
      : 'Database schema is already up to date.',
  );
  console.log('Verified all 8 practical entries are seeded.');
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
