
// parse rss feed

import { extract, FeedData } from '@extractus/feed-extractor';
import { fetchYoutubeFeed } from './youtube-data.service';

const FETCH_TIMEOUT_MS = 10_000;
const USER_AGENT = 'RSS-App/1.0';

// Extend the library's type to include our custom imageUrl field.
export type ParsedFeed = FeedData & {
  imageUrl?: string | null;
};

export class FeedParseError extends Error {
  constructor(
    message: string,
    public readonly feedUrl: string
  ) {
    super(message);
    this.name = 'FeedParseError';
  }
}

function isCanonicalYoutubeFeedUrl(feedUrl: string): boolean {
  try {
    const url = new URL(feedUrl);
    const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    return hostname === 'youtube.com' && url.pathname === '/feeds/videos.xml';
  } catch {
    return false;
  }
}

export async function parseFeed(feedUrl: string): Promise<ParsedFeed> {
  const trimmed = feedUrl.trim();

  if (!trimmed) {
    throw new FeedParseError('Feed URL is required', feedUrl);
  }

  if (isCanonicalYoutubeFeedUrl(trimmed)) {
    try {
      const feed = await fetchYoutubeFeed(trimmed);
      if (!feed.title && !feed.entries?.length) {
        throw new FeedParseError('Feed returned no title or entries', trimmed);
      }
      return feed;
    } catch (err) {
      console.error('[feed-parser] YouTube API fetch failed:', {
        feedUrl: trimmed,
        message: err instanceof Error ? err.message : String(err),
      });

      if (err instanceof FeedParseError) throw err;

      const message = err instanceof Error ? err.message : 'Unknown YouTube API error';
      throw new FeedParseError(message, trimmed);
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const feed = (await extract(
      trimmed,
      {
        normalization: true,
        useISODateFormat: true,
        descriptionMaxLen: 320,

        getExtraFeedFields: (feedData: any) => ({
          imageUrl:
            feedData.image?.url ||
            feedData['itunes:image']?.['@_href'] ||
            feedData['itunes:image']?.href ||
            null,
        }),
      },
      {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller.signal,
      }
    )) as ParsedFeed;

    if (!feed.title && !feed.entries?.length) {
      throw new FeedParseError(
        'Feed returned no title or entries',
        trimmed
      );
    }

    return feed;
    } catch (err) {
    console.error('[feed-parser] Fetch failed:', {
      feedUrl: trimmed,
      message: err instanceof Error ? err.message : String(err),
      name: err instanceof Error ? err.name : undefined,
      cause: err instanceof Error ? err.cause : undefined,
      causeCode: (err as any)?.cause?.code,
      causeMessage: (err as any)?.cause?.message,
    });

    if (err instanceof FeedParseError) {
      throw err;
    }

    if (err instanceof Error && err.name === 'AbortError') {
      throw new FeedParseError(
        `Feed fetch timed out after ${FETCH_TIMEOUT_MS}ms`,
        trimmed
      );
    }

    const message =
      err instanceof Error ? err.message : 'Unknown feed parse error';

    throw new FeedParseError(message, trimmed);
  }
}

export function getFeedImageUrl(feed: ParsedFeed): string | null {
  return feed.imageUrl ?? null;
}
