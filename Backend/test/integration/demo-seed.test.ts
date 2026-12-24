import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedData } from '@extractus/feed-extractor';
import pool from '../../src/config/db';
import { DEMO_BASELINE_EMAIL, DEMO_BASELINE_FOLDER_NAME } from '../../src/config/demo-sources';
import { seedDemoBaseline } from '../../src/services/demo-seed.service';
import { createGuestDemoSession } from '../../src/services/demo-session.service';
import {
  createFolder,
  createItem,
  createSource,
  createUser,
  subscribeUser,
} from '../helpers/fixtures';
import { closeTestPool, ensureTestSchema, testQuery, truncateTestTables } from '../helpers/test-db';

const BBC_FEED = 'https://feeds.bbci.co.uk/news/rss.xml';
const TIMES_OF_INDIA_FEED = 'https://timesofindia.indiatimes.com/rssfeedstopstories.cms';

const FEED_TITLES: Record<string, string> = {
  'https://yourstory.com/feed': 'YourStory',
  'https://feeds.example.test/the-daily-brief.xml': 'The Daily Brief',
  [BBC_FEED]: 'BBC News',
};

// No network: feed URLs and feeds are canned here, and test/setup.ts mocks the categorizer.
vi.mock('../../src/services/feed-ingestion/resolve-feed-url.service', () => ({
  resolveFeedUrl: vi.fn(async (url: string) => {
    if (url.includes('yourstory.com')) {
      return { feedUrl: 'https://yourstory.com/feed', feedType: 'rss' };
    }
    if (url.includes('podcasts.apple.com')) {
      return { feedUrl: 'https://feeds.example.test/the-daily-brief.xml', feedType: 'podcast' };
    }
    return { feedUrl: url, feedType: 'rss' };
  }),
}));

vi.mock('../../src/services/feed-ingestion/parse-feed.service', () => ({
  parseFeed: vi.fn(
    async (url: string) =>
      ({
        title: FEED_TITLES[url],
        entries: [
          { title: 'New article', link: `${url}#new`, description: 'Text', published: new Date() },
        ],
      }) as unknown as FeedData
  ),
  FeedParseError: class extends Error {},
}));

// The test database can be remote, and each test makes many round trips.
vi.setConfig({ testTimeout: 60_000 });

const DEMO_SOURCE_NAMES = ['BBC News', 'The Daily Brief', 'YourStory'];

async function sourceNames(userId: number): Promise<string[]> {
  const result = await testQuery<{ source_name: string }>(
    `SELECT s.source_name FROM user_source us
     JOIN source s ON s.source_id = us.source_id
     WHERE us.user_id = $1 ORDER BY s.source_name`,
    [userId]
  );
  return result.rows.map((row) => row.source_name);
}

async function folderContents(userId: number): Promise<{ folder: string; source: string }[]> {
  const result = await testQuery<{ folder: string; source: string }>(
    `SELECT f.name AS folder, s.source_name AS source
     FROM user_source_folder usf
     JOIN folder f ON f.folder_id = usf.folder_id
     JOIN source s ON s.source_id = usf.source_id
     WHERE usf.user_id = $1 ORDER BY s.source_name`,
    [userId]
  );
  return result.rows;
}

/** Follows a source, puts it in a folder and marks one of its articles saved and read. */
async function followWithSavedItem(
  userId: number,
  sourceId: number,
  itemId: number
): Promise<void> {
  await subscribeUser(userId, sourceId);
  const folderId = await createFolder(userId, `Folder ${sourceId}`);
  await testQuery(
    'INSERT INTO user_source_folder (user_id, folder_id, source_id) VALUES ($1, $2, $3)',
    [userId, folderId, sourceId]
  );
  await testQuery(
    `INSERT INTO user_item_metadata (user_id, item_id, is_save, read_time)
     VALUES ($1, $2, true, '2026-12-01')`,
    [userId, itemId]
  );
}

describe('demo setup', () => {
  beforeAll(async () => {
    await ensureTestSchema();
  });

  beforeEach(async () => {
    await truncateTestTables();
  });

  afterAll(async () => {
    await closeTestPool();
    await pool.end();
  });

  it('replaces the old demo sources, so new guests get BBC News in their folder', async () => {
    const baselineId = await createUser(DEMO_BASELINE_EMAIL);
    const oldSourceId = await createSource('Times of India', TIMES_OF_INDIA_FEED);
    const oldItemId = await createItem(oldSourceId, 'https://timesofindia.example.test/old');
    await followWithSavedItem(baselineId, oldSourceId, oldItemId);

    await seedDemoBaseline();
    await seedDemoBaseline();
    const guest = await createGuestDemoSession();

    expect(await sourceNames(guest.userId)).toEqual(DEMO_SOURCE_NAMES);
    expect(await folderContents(guest.userId)).toEqual(
      DEMO_SOURCE_NAMES.map((source) => ({ folder: DEMO_BASELINE_FOLDER_NAME, source }))
    );
  });

  it("leaves real accounts' sources, folders and saved articles as they were", async () => {
    const userId = await createUser('real-user@example.test');
    const timesId = await createSource('Times of India', TIMES_OF_INDIA_FEED);
    const bbcId = await createSource('BBC News', BBC_FEED);
    const timesItemId = await createItem(timesId, 'https://timesofindia.example.test/old');
    const bbcItemId = await createItem(bbcId, 'https://bbc.example.test/old');
    await followWithSavedItem(userId, timesId, timesItemId);
    await followWithSavedItem(userId, bbcId, bbcItemId);
    const baselineId = await createUser(DEMO_BASELINE_EMAIL);
    await subscribeUser(baselineId, timesId);

    const account = async () => ({
      user: (await testQuery('SELECT * FROM users WHERE user_id = $1', [userId])).rows,
      sources: (
        await testQuery(
          `SELECT s.*, us.feed_type AS user_feed_type FROM user_source us
           JOIN source s ON s.source_id = us.source_id
           WHERE us.user_id = $1 ORDER BY s.source_id`,
          [userId]
        )
      ).rows,
      folders: await folderContents(userId),
      // Only the articles they used: setup also adds new ones, like any feed refresh.
      usedArticles: (
        await testQuery(
          `SELECT i.*, uim.is_save, uim.read_time FROM user_item_metadata uim
           JOIN item i ON i.item_id = uim.item_id
           WHERE uim.user_id = $1 AND i.item_id = ANY($2::int[]) ORDER BY i.item_id`,
          [userId, [timesItemId, bbcItemId]]
        )
      ).rows,
    });
    const before = await account();
    expect(before.sources).toHaveLength(2);
    expect(before.usedArticles).toHaveLength(2);

    await seedDemoBaseline();

    expect(await account()).toEqual(before);
  });
});
