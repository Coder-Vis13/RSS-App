import 'dotenv/config';
import pool, { query } from '../src/config/db';
import { ensureItemSourceDateIndex } from '../src/db/migrations/ensure-item-source-date-index';

async function migrateItemDateIndex(): Promise<void> {
  await ensureItemSourceDateIndex(query);
  console.log('Item source and date index is ready.');
}

migrateItemDateIndex()
  .catch((error: unknown) => {
    console.error('Item date index migration failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
