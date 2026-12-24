import 'dotenv/config';
import pool from '../src/config/db';
import { seedDemoBaseline } from '../src/services/demo-seed.service';

seedDemoBaseline()
  .catch((error: unknown) => {
    console.error('[demo seed] failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
