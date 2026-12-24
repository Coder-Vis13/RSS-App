import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { parseFeed } from '../../src/services/feed-ingestion/parse-feed.service';
import { createSource, createUser, subscribeUser } from '../helpers/fixtures';
import { closeTestPool, ensureTestSchema, testQuery, truncateTestTables } from '../helpers/test-db';

// This suite runs the real categorizer and the real Groq SDK; only `fetch` is replaced.
vi.unmock('../../src/utils/categorizer');

vi.mock('../../src/services/feed-ingestion/parse-feed.service', () => ({
  parseFeed: vi.fn(),
  FeedParseError: class extends Error {},
}));

// The pause between requests moves the fake clock instead of really waiting.
vi.mock('timers/promises', () => {
  const setTimeout = async (ms: number) => {
    vi.setSystemTime(Date.now() + ms);
  };
  return { setTimeout, default: { setTimeout } };
});

// The test database can be remote, and each test makes many round trips.
vi.setConfig({ testTimeout: 60_000 });

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

type Reply = Response | Promise<Response>;

let groqReply: (titles: string[], ids: number[]) => Reply;
/** Article titles in each request that reached Groq, in order. */
let requests: string[][];
let pool: Pool;

function answer(items: { item_id: number; categories: string[] }[]): Response {
  return Response.json({
    choices: [{ message: { role: 'assistant', content: JSON.stringify({ items }) } }],
  });
}

const answerAll = (ids: number[]): Response =>
  answer(ids.map((item_id) => ({ item_id, categories: ['Business'] })));

function groqError(
  status: number,
  message: string,
  headers: Record<string, string> = {},
  code = 'error'
): Response {
  return Response.json({ error: { message, type: 'error', code } }, { status, headers });
}

const dailyLimit = (retryAfterSeconds: number): Response =>
  groqError(
    429,
    'Rate limit reached for model `openai/gpt-oss-20b` on requests per day (RPD): Limit 100, Used 100, Requested 1.',
    { 'retry-after': String(retryAfterSeconds), 'x-ratelimit-remaining-requests': '0' },
    'rate_limit_exceeded'
  );

/** A fresh copy of the app, as after a restart. */
async function startApp(useAI = true) {
  vi.stubEnv('USE_AI_CATEGORY', String(useAI));
  vi.stubEnv('GROQ_API_KEY', 'test-key');
  vi.resetModules();
  if (pool) await pool.end();
  pool = (await import('../../src/config/db')).default;
  const { runFeedRefresh } = await import('../../src/cron');
  const { enqueueCategorization } = await import('../../src/utils/categorizer');
  return {
    enqueueCategorization,
    /** Runs a refresh and waits for the background categorization it starts. */
    async refresh() {
      await runFeedRefresh();
      await enqueueCategorization([]);
    },
  };
}

async function addItems(
  sourceId: number,
  label: string,
  count: number,
  day = 1
): Promise<number[]> {
  const result = await testQuery<{ item_id: number }>(
    `INSERT INTO item (source_id, link, title, description, pub_date)
     SELECT $1, 'https://articles.example.test/' || $2 || '/' || n, $2 || ' ' || n, 'Text',
            make_timestamp(2026, 1, $4, 12, 0, 0) - n * interval '1 minute'
     FROM generate_series(1, $3) AS n
     RETURNING item_id`,
    [sourceId, label, count, day]
  );
  return result.rows.map((row) => row.item_id);
}

async function categorizedTitles(): Promise<string[]> {
  const result = await testQuery<{ title: string }>(
    `SELECT DISTINCT i.title FROM item i
     JOIN item_category ic ON ic.item_id = i.item_id
     WHERE i.is_categorized ORDER BY i.title`
  );
  return result.rows.map((row) => row.title);
}

async function followedSource(email: string, slug: string): Promise<number> {
  const userId = await createUser(email);
  const sourceId = await createSource(slug, `https://feeds.example.test/${slug}.xml`);
  await subscribeUser(userId, sourceId);
  return sourceId;
}

const readerSource = (slug = 'reader') => followedSource(`${slug}@example.test`, slug);
const demoSource = () => followedSource('demo-baseline@readarchive.local', 'demo');

const numbered = (label: string, from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, index) => `${label} ${from + index}`);

describe('categorization of stored items', () => {
  beforeAll(async () => {
    await ensureTestSchema();
  });

  beforeEach(async () => {
    await truncateTestTables();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-10T00:00:00Z') });
    vi.mocked(parseFeed).mockReset();
    vi.mocked(parseFeed).mockResolvedValue({ title: 'Feed', entries: [] });
    requests = [];
    groqReply = (_titles, ids) => answerAll(ids);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init: { body: string }) => {
        const prompt = JSON.parse(init.body).messages[1].content as string;
        const titles = [...prompt.matchAll(/^title: (.*)$/gm)].map((match) => match[1]);
        const ids = [...prompt.matchAll(/^item_id: (\d+)$/gm)].map((match) => Number(match[1]));
        requests.push(titles);
        return groqReply(titles, ids);
      })
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await pool?.end();
    await closeTestPool();
  });

  it('sends the new articles of a refresh to Groq in batches of five', async () => {
    await readerSource();
    vi.mocked(parseFeed).mockResolvedValue({
      title: 'Feed',
      entries: Array.from({ length: 7 }, (_, index) => ({
        id: String(index),
        link: `https://articles.example.test/${index + 1}`,
        title: `new ${index + 1}`,
        published: new Date(Date.UTC(2026, 0, 9, 12, -index)).toISOString(),
      })),
    });
    const app = await startApp();

    await app.refresh();

    expect(requests).toEqual([numbered('new', 1, 5), numbered('new', 6, 7)]);
    expect(await categorizedTitles()).toEqual(numbered('new', 1, 7));
  });

  it('sends the latest 15 articles of each demo source before any other article', async () => {
    const reader = await readerSource();
    const demo = await demoSource();
    await addItems(reader, 'reader', 5, 9);
    await addItems(demo, 'demo', 17, 2);
    const app = await startApp();

    await app.refresh();

    expect(requests.slice(0, 3)).toEqual([
      numbered('demo', 1, 5),
      numbered('demo', 6, 10),
      numbered('demo', 11, 15),
    ]);
    // Older demo articles wait their turn like everyone else's.
    expect(requests.slice(3)).toEqual([numbered('reader', 1, 5), numbered('demo', 16, 17)]);
  });

  it('counts already categorized articles towards the latest 15', async () => {
    const reader = await readerSource();
    const demo = await demoSource();
    const demoIds = await addItems(demo, 'demo', 16, 2);
    await addItems(reader, 'reader', 1, 9);
    await testQuery('UPDATE item SET is_categorized = true WHERE item_id = ANY($1)', [
      demoIds.slice(0, 14),
    ]);
    const app = await startApp();

    await app.refresh();

    expect(requests).toEqual([['demo 15', 'reader 1', 'demo 16']]);
  });

  it('ignores articles of sources nobody follows', async () => {
    const unfollowed = await createSource('old', 'https://feeds.example.test/old.xml');
    await addItems(unfollowed, 'old', 2);
    const app = await startApp();

    await app.refresh();

    expect(requests).toEqual([]);
  });

  it('puts a newly added source next, without sending anything twice', async () => {
    const reader = await readerSource();
    const added = await readerSource('added');
    await addItems(reader, 'reader', 10, 9);
    const app = await startApp();
    let addedRun: Promise<void> | undefined;
    groqReply = async (_titles, ids) => {
      if (!addedRun) {
        // The source is added, and another refresh fires, while Groq is answering.
        addedRun = app.enqueueCategorization(await addItems(added, 'added', 2, 1));
        void app.enqueueCategorization([], { prioritise: false });
      }
      return answerAll(ids);
    };

    await app.refresh();
    await addedRun;

    expect(requests).toEqual([
      numbered('reader', 1, 5),
      ['added 1', 'added 2', ...numbered('reader', 6, 8)],
      numbered('reader', 9, 10),
    ]);
  });

  it('saves the good results of a batch and retries the bad one in a later refresh', async () => {
    await addItems(await readerSource(), 'reader', 5);
    const app = await startApp();
    groqReply = (_titles, ids) => answerAll(ids.slice(1));

    await app.refresh();
    expect(await categorizedTitles()).toEqual(numbered('reader', 2, 5));
    expect(requests).toHaveLength(1);

    groqReply = (_titles, ids) => answerAll(ids);
    vi.setSystemTime(Date.now() + HOUR_MS);
    await app.refresh();

    expect(requests.slice(1)).toEqual([['reader 1']]);
    expect(await categorizedTitles()).toEqual(numbered('reader', 1, 5));
  });

  it('picks up articles left uncategorized by a restart', async () => {
    await addItems(await readerSource(), 'reader', 2);

    await (await startApp()).refresh();

    expect(await categorizedTitles()).toEqual(['reader 1', 'reader 2']);
  });

  it('separates an article that spoils its batch, and retries it less and less', async () => {
    await addItems(await demoSource(), 'demo', 5, 9);
    await addItems(await readerSource(), 'reader', 5, 1);
    const app = await startApp();
    groqReply = (titles, ids) =>
      titles.includes('demo 3')
        ? groqError(400, 'Failed to generate JSON.', {}, 'json_validate_failed')
        : answerAll(ids);

    for (let refresh = 0; refresh < 96; refresh += 1) {
      await app.refresh();
      vi.setSystemTime(Date.now() + 15 * MINUTE_MS);
    }

    expect(await categorizedTitles()).toEqual([
      'demo 1',
      'demo 2',
      'demo 4',
      'demo 5',
      ...numbered('reader', 1, 5),
    ]);
    // One day of refreshes: the shared batch, then alone after 30 min, 1 h, 2 h, 4 h, 8 h.
    expect(requests.filter((titles) => titles.includes('demo 3')).length).toBeLessThanOrEqual(6);
    expect(requests.slice(0, 2)).toEqual([numbered('demo', 1, 5), numbered('reader', 1, 5)]);
  });

  it('stops at the daily limit, logs one line, and resumes after the reset', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await addItems(await readerSource(), 'reader', 15);
    const app = await startApp();
    groqReply = (_titles, ids) => (requests.length === 1 ? answerAll(ids) : dailyLimit(2 * 3600));

    await app.refresh();
    vi.setSystemTime(Date.now() + HOUR_MS);
    await app.refresh();

    expect(requests).toHaveLength(2);
    expect(errors).not.toHaveBeenCalled();
    expect(warnings.mock.calls).toEqual([
      ['Groq daily limit reached; categorization paused until 2026-01-10T02:00:15.000Z'],
    ]);

    groqReply = (_titles, ids) => answerAll(ids);
    vi.setSystemTime(Date.now() + HOUR_MS + MINUTE_MS);
    await app.refresh();

    expect(await categorizedTitles()).toHaveLength(15);
  });

  it('reports every item of the remaining batches as failed once the daily limit is hit', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await startApp();
    const { categorizeItemsBatch } = await import('../../src/utils/categorizer');
    groqReply = () => dailyLimit(3600);
    const item = (item_id: number) => ({ item_id, title: `seeded ${item_id}`, description: null });

    const first = await categorizeItemsBatch([item(1), item(2)]);
    const second = await categorizeItemsBatch([item(3)]);

    expect(first.failedItemIds).toEqual([1, 2]);
    expect(second.failedItemIds).toEqual([3]);
    expect(requests).toHaveLength(1);
  });

  it('waits an hour when a daily limit response has no reset time', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await addItems(await readerSource(), 'reader', 1);
    const app = await startApp();
    groqReply = () =>
      groqError(429, 'Rate limit reached on tokens per day (TPD): Limit 200000, Used 199900.');

    await app.refresh();
    vi.setSystemTime(Date.now() + 50 * MINUTE_MS);
    await app.refresh();
    expect(requests).toHaveLength(1);

    vi.setSystemTime(Date.now() + 11 * MINUTE_MS);
    await app.refresh();
    expect(requests).toHaveLength(2);
  });

  it('retries a per-minute limit straight away instead of pausing', async () => {
    await addItems(await readerSource(), 'reader', 1);
    const app = await startApp();
    groqReply = (_titles, ids) =>
      requests.length === 1
        ? groqError(429, 'Rate limit reached on tokens per minute (TPM): Limit 8000.', {
            'retry-after': '0.01',
            'x-ratelimit-remaining-requests': '60',
          })
        : answerAll(ids);

    await app.refresh();

    expect(await categorizedTitles()).toEqual(['reader 1']);
  });

  it('gives up for this refresh when Groq rejects every request', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await addItems(await readerSource(), 'reader', 15);
    const app = await startApp();
    groqReply = () => groqError(401, 'Invalid API Key');

    await app.refresh();

    expect(requests).toHaveLength(1);
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a rejected key', () => groqError(401, 'Invalid API Key')],
    ['a removed model', () => groqError(404, 'The model does not exist')],
    ['a server error', () => groqError(503, 'Unavailable', { 'x-should-retry': 'false' })],
    [
      'a network error',
      () => {
        throw new TypeError('fetch failed');
      },
    ],
  ])('sends the same articles again at the next refresh after %s', async (_name, fail) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await addItems(await demoSource(), 'demo', 5);
    const app = await startApp();
    groqReply = fail;
    await app.refresh();

    groqReply = (_titles, ids) => answerAll(ids);
    requests = [];
    vi.setSystemTime(Date.now() + 15 * MINUTE_MS);
    await app.refresh();

    expect(requests).toEqual([numbered('demo', 1, 5)]);
  });

  it.each([400, 413, 422])(
    'moves on to other articles after a batch is rejected with %i',
    async (status) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      await addItems(await demoSource(), 'demo', 5);
      await addItems(await readerSource(), 'reader', 1);
      const app = await startApp();
      groqReply = (titles, ids) =>
        titles.includes('demo 1') ? groqError(status, 'Rejected') : answerAll(ids);

      await app.refresh();
      vi.setSystemTime(Date.now() + 15 * MINUTE_MS);
      await app.refresh();

      expect(requests).toEqual([numbered('demo', 1, 5), ['reader 1']]);
    }
  );

  it('keeps part of the daily quota for demo articles published later', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const demo = await demoSource();
    await addItems(await readerSource(), 'reader', 310, 9);
    const app = await startApp();
    // Unusable answers for the backlog leave its articles due for a retry later.
    groqReply = (titles, ids) => (titles.includes('demo 1') ? answerAll(ids) : answer([]));

    await app.refresh();
    expect(requests).toHaveLength(60);

    // A new demo article still goes out, with backlog articles in the spare slots.
    requests = [];
    await addItems(demo, 'demo', 1, 9);
    await app.refresh();
    expect(requests).toEqual([['demo 1', ...numbered('reader', 301, 304)]]);

    // Failed backlog articles that are due again don't get around the cap.
    requests = [];
    vi.setSystemTime(Date.now() + 2 * HOUR_MS);
    await app.refresh();
    expect(requests).toEqual([]);

    vi.setSystemTime(Date.now() + 23 * HOUR_MS);
    await app.refresh();
    expect(requests).toHaveLength(60);
  });

  it('does not count refreshes during a daily limit pause towards the backlog cap', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await addItems(await readerSource(), 'reader', 1);
    const app = await startApp();
    groqReply = () => dailyLimit(20 * 3600);
    for (let refresh = 0; refresh < 80; refresh += 1) {
      await app.refresh();
      vi.setSystemTime(Date.now() + 15 * MINUTE_MS);
    }
    groqReply = (_titles, ids) => answerAll(ids);

    await app.refresh();

    expect(await categorizedTitles()).toEqual(['reader 1']);
  });

  it('gives up for this refresh when the API key is missing', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await addItems(await readerSource(), 'reader', 15);
    const app = await startApp();
    vi.stubEnv('GROQ_API_KEY', '');

    await app.refresh();

    expect(requests).toEqual([]);
    expect(errors).toHaveBeenCalledTimes(1);

    vi.stubEnv('GROQ_API_KEY', 'test-key');
    await app.refresh();
    expect(requests[0]).toEqual(numbered('reader', 1, 5));
  });

  it('marks new articles categorized without calling Groq when AI is off', async () => {
    const source = await readerSource();
    const itemIds = await addItems(source, 'reader', 2);
    const app = await startApp(false);

    await app.enqueueCategorization(itemIds);

    const left = await testQuery('SELECT 1 FROM item WHERE is_categorized = false');
    expect(left.rowCount).toBe(0);
    expect(requests).toEqual([]);
  });
});
