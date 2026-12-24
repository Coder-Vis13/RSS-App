import 'dotenv/config';
import bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import pool, { query } from '../src/config/db';
import {
  DEMO_BASELINE_EMAIL,
  DEMO_BASELINE_FOLDER_NAME,
  DEMO_ITEMS_PER_SOURCE,
  DEMO_SOURCES,
} from '../src/config/demo-sources';
import { runFeedRefresh } from '../src/cron';
import { CategoryModel } from '../src/models/category.model';
import { processSource } from '../src/services/source.service';
import {
  CATEGORIZATION_BATCH_SIZE,
  categorizeItemsBatch,
  isAICategorizationEnabled,
  type CategorizationBatchItem,
} from '../src/utils/categorizer';

const BASELINE_NAME = 'ReadArchive Demo';

interface BaselineUserRow {
  user_id: number;
}

async function getOrCreateBaselineUser(): Promise<number> {
  const existing = await query<BaselineUserRow>(
    'SELECT user_id FROM users WHERE email = $1',
    [DEMO_BASELINE_EMAIL]
  );

  if (existing.rows[0]) {
    return existing.rows[0].user_id;
  }

  const passwordHash = await bcrypt.hash(randomUUID(), 10);
  const created = await query<BaselineUserRow>(
    `INSERT INTO users (name, email, password_hash)
     VALUES ($1, $2, $3)
     RETURNING user_id`,
    [BASELINE_NAME, DEMO_BASELINE_EMAIL, passwordHash]
  );

  return created.rows[0].user_id;
}

async function resetBaselineUser(userId: number): Promise<void> {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM user_item_metadata WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM folder WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM user_source WHERE user_id = $1', [userId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function createBaselineFolder(userId: number, sourceIds: number[]): Promise<void> {
  const folder = await query<{ folder_id: number }>(
    `INSERT INTO folder (user_id, name)
     VALUES ($1, $2)
     RETURNING folder_id`,
    [userId, DEMO_BASELINE_FOLDER_NAME]
  );

  const folderId = folder.rows[0].folder_id;
  await query(
    `INSERT INTO user_source_folder (user_id, folder_id, source_id)
     SELECT $1, $2, source_id
     FROM unnest($3::int[]) AS source_ids(source_id)`,
    [userId, folderId, sourceIds]
  );
}

async function categorizeLatestItems(sourceIds: number[]): Promise<void> {
  // The baseline user follows exactly these sources, so their latest items come first.
  const pending = await CategoryModel.getPendingItems({
    prioritisedItemIds: [],
    excludedItemIds: [],
    limit: sourceIds.length * DEMO_ITEMS_PER_SOURCE,
  });
  const latestItems = pending.filter((item) => !item.is_backlog);

  const batches: CategorizationBatchItem[][] = [];
  for (let index = 0; index < latestItems.length; index += CATEGORIZATION_BATCH_SIZE) {
    batches.push(
      latestItems.slice(index, index + CATEGORIZATION_BATCH_SIZE)
    );
  }

  const failedItemIds: number[] = [];
  for (let index = 0; index < batches.length; index += 1) {
    const result = await categorizeItemsBatch(batches[index]);
    failedItemIds.push(...result.failedItemIds);
  }

  if (failedItemIds.length > 0) {
    throw new Error(
      `Demo categorization failed for ${failedItemIds.length} item(s): ` +
        [...new Set(failedItemIds)].join(', ')
    );
  }
}

async function seedDemo(): Promise<void> {
  if (!isAICategorizationEnabled()) {
    throw new Error('Set USE_AI_CATEGORY=true before seeding the demo baseline.');
  }

  const baselineUserId = await getOrCreateBaselineUser();
  await resetBaselineUser(baselineUserId);

  const sourceIds: number[] = [];
  for (const source of DEMO_SOURCES) {
    console.log(`[demo seed] adding ${source.name}`);
    const result = await processSource(baselineUserId, source.url, {
      enqueueCategorization: false,
      demoMode: true,
    });
    sourceIds.push(result.source_id);
  }

  await runFeedRefresh({ sourceIds, enqueueCategorization: false });
  await createBaselineFolder(baselineUserId, sourceIds);
  await categorizeLatestItems(sourceIds);

  console.log(`[demo seed] baseline ready with ${sourceIds.length} source(s)`);
}

seedDemo()
  .catch((error: unknown) => {
    console.error('[demo seed] failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
