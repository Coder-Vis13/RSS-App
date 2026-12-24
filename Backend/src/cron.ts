import { schedule } from 'node-cron';
import { FeedEntry } from '@extractus/feed-extractor';
import { query } from './config/db';
import { parseFeed, FeedParseError } from './services/feed-ingestion/parse-feed.service';
import { addItem, addUserItemMetadata } from './models/items.model';
import pLimit from 'p-limit';
import { enqueueCategorization } from './utils/categorizer';
import { cleanupExpiredDemoSessions } from './services/demo-cleanup.service';
import { classifySourceUrl } from './services/feed-ingestion/url-classifier.service';
import { resolveFeedUrl } from './services/feed-ingestion/resolve-feed-url.service';

export interface SourceRow {
  source_id: number;
  url: string;
  feed_type: 'rss' | 'podcast';
  user_ids: number[];
}

const REFRESH_SCAN_LIMIT = 50;
const TIMEOUT_MS = 12_000;
const CONCURRENCY = 8;

export interface FeedRefreshOptions {
  sourceIds?: number[];
  enqueueCategorization?: boolean;
}

interface RefreshItem {
  link: string;
  title: string;
  description: string | null;
  pubDate: Date;
}

async function withTimeout<T>(promise: Promise<T>, ms: number, url: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Timeout after ${ms}ms for ${url}`)), ms)
    ),
  ]);
}

function resolveLink(entry: FeedEntry): string | null {
  const link = typeof entry.link === 'string' ? entry.link.trim() : '';
  const id = typeof entry.id === 'string' ? entry.id.trim() : '';
  return link || id || null;
}

function resolvePubDate(entry: FeedEntry): Date {
  const published = entry.published as unknown;

  if (published instanceof Date && !Number.isNaN(published.getTime())) {
    return published;
  }

  if (typeof entry.published === 'string' || typeof entry.published === 'number') {
    const parsed = new Date(entry.published);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }

  return new Date();
}

/**
 * Refresh-specific normalizer — NO initial-import cap.
 * normalizeItems() applies INITIAL_RSS/PODCAST_IMPORT_LIMIT and must NOT be used here.
 */
function normalizeEntriesForRefresh(entries: FeedEntry[], scanLimit: number): RefreshItem[] {
  const items: RefreshItem[] = [];

  for (const entry of entries) {
    const link = resolveLink(entry);
    if (!link) continue;

    items.push({
      link,
      title:
        typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : 'Untitled',
      description:
        typeof entry.description === 'string' && entry.description.trim()
          ? entry.description.trim()
          : null,
      pubDate: resolvePubDate(entry),
    });
  }

  return items.sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime()).slice(0, scanLimit);
}

/** Returns the IDs of the items it inserted. */
async function refreshSource(row: SourceRow): Promise<number[]> {
  const { source_id: sourceId, url, feed_type, user_ids: userIds } = row;
  const feedStart = Date.now();

  try {
    const classification = classifySourceUrl(url);
    const resolved = classification === 'youtube' ? await resolveFeedUrl(url, classification) : null;
    const feedUrl = resolved?.feedUrl ?? url;
    const parsed = await withTimeout(parseFeed(feedUrl), TIMEOUT_MS, feedUrl);
    const entries = parsed.entries ?? [];

    if (!entries.length) {
      console.log(`CRON -> Empty feed: ${url}`);
      return [];
    }

    const normalizedItems = normalizeEntriesForRefresh(entries, REFRESH_SCAN_LIMIT);
    const { insertedIds = [], insertCount = 0 } = await addItem(sourceId, normalizedItems);

    if (insertCount > 0) {
      const label = feed_type === 'podcast' ? 'episodes' : 'items';
      console.log(`CRON -> +${insertCount} ${label} | ${parsed.title ?? url}`);

      if (userIds.length) {
        await Promise.allSettled(userIds.map((uid) => addUserItemMetadata(uid, insertedIds)));
      }
    }

    console.log(
      `CRON -> OK ${feed_type} ${url} (${((Date.now() - feedStart) / 1000).toFixed(1)}s, ` +
        `scanned ${normalizedItems.length}, new ${insertCount})`
    );
    return insertedIds;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const prefix = err instanceof FeedParseError ? 'parse' : 'fetch';
    console.error(`CRON -> ${prefix} error [${feed_type}] ${url}: ${message}`);
    return [];
  }
}

export async function runFeedRefresh(options: FeedRefreshOptions = {}): Promise<void> {
  const startTime = new Date();
  console.log(`CRON -> Starting feed refresh at ${startTime.toISOString()}`);

  try {
    const sourceIds = options.sourceIds?.length ? options.sourceIds : null;
    const sourcesRes = await query<SourceRow>(`
      SELECT
        s.source_id,
        s.url,
        s.feed_type,
        COALESCE(
          array_agg(us.user_id) FILTER (WHERE us.user_id IS NOT NULL),
          '{}'
        ) AS user_ids
      FROM source s
      INNER JOIN user_source us ON us.source_id = s.source_id
      WHERE ($1::int[] IS NULL OR s.source_id = ANY($1))
      GROUP BY s.source_id, s.url, s.feed_type
    `, [sourceIds]);

    const sources = sourcesRes.rows;
    const limit = pLimit(CONCURRENCY);

    console.log(`CRON -> Refreshing ${sources.length} subscribed source(s)`);

    const insertedIds = (
      await Promise.all(sources.map((row) => limit(() => refreshSource(row))))
    ).flat();

    // Once per refresh, after every feed, so the demo's articles can go first.
    // Runs even with nothing new, to retry articles left from earlier refreshes.
    if (options.enqueueCategorization !== false) {
      void enqueueCategorization(insertedIds, { prioritise: false });
    }

    console.log(`CRON -> Finished at ${new Date().toISOString()}`);
  } catch (err: unknown) {
    console.error('CRON -> Fatal error:', err instanceof Error ? err.message : err);
  }
}

export function startFeedRefreshSchedule(): void {
  schedule('*/15 * * * *', () => {
    void runFeedRefresh();
  });
}

// export function startFeedRefreshSchedule(): void {
//   schedule('* * * * *', () => {
//     void runFeedRefresh();
//   });
// }

export function startDemoCleanupSchedule(): void {
  schedule('0 * * * *', () => {
    void cleanupExpiredDemoSessions().catch((error: unknown) => {
      console.error(
        'DEMO CLEANUP -> Scheduled run failed:',
        error instanceof Error ? error.message : error
      );
    });
  });
}
