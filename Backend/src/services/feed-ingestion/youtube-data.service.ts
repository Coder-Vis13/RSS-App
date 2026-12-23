import { youtube } from '@googleapis/youtube';
import type { ParsedFeed } from './parse-feed.service';

const MAX_RESULTS = 50;
const API_TIMEOUT_MS = 8_000;
const FEED_CACHE_TTL_MS = 15 * 60 * 1_000;
const METADATA_CACHE_TTL_MS = 12 * 60 * 60 * 1_000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface ChannelMetadata {
  channelId: string;
  title: string;
  description: string;
  uploadsPlaylistId: string;
}

interface PlaylistMetadata {
  title: string;
  description: string;
}

const channelCache = new Map<string, CacheEntry<ChannelMetadata>>();
const playlistMetadataCache = new Map<string, CacheEntry<PlaylistMetadata>>();
const feedCache = new Map<string, CacheEntry<ParsedFeed>>();

let youtubeClient: ReturnType<typeof youtube> | undefined;

function getYoutubeClient(): ReturnType<typeof youtube> {
  const apiKey = process.env.YOUTUBE_DATA_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('YOUTUBE_DATA_API_KEY is required to ingest YouTube sources.');
  }

  youtubeClient ??= youtube({ version: 'v3', auth: apiKey });
  return youtubeClient;
}

function getCached<T>(cache: Map<string, CacheEntry<T>>, key: string): T | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;

  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }

  return entry.value;
}

function setCached<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  ttlMs: number
): void {
  const now = Date.now();
  for (const [cachedKey, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(cachedKey);
  }

  cache.set(key, { value, expiresAt: now + ttlMs });
}

type ChannelLookup =
  | { channelId: string }
  | { handle: string }
  | { username: string };

export async function resolveYoutubeChannel(
  lookup: ChannelLookup
): Promise<ChannelMetadata> {
  let lookupType: string;
  let value: string;
  let filter: { id?: string[]; forHandle?: string; forUsername?: string };

  if ('channelId' in lookup) {
    lookupType = 'channelId';
    value = lookup.channelId;
    filter = { id: [value] };
  } else if ('handle' in lookup) {
    lookupType = 'handle';
    value = lookup.handle;
    filter = { forHandle: value.replace(/^@/, '') };
  } else {
    lookupType = 'username';
    value = lookup.username;
    filter = { forUsername: value };
  }

  const cacheKey = `${lookupType}:${value}`;
  const cached = getCached(channelCache, cacheKey);
  if (cached) return cached;

  const response = await getYoutubeClient().channels.list(
    {
      part: ['snippet', 'contentDetails'],
      maxResults: 1,
      ...filter,
    },
    { timeout: API_TIMEOUT_MS }
  );

  const channel = response.data.items?.[0];
  const channelId = channel?.id;
  const uploadsPlaylistId = channel?.contentDetails?.relatedPlaylists?.uploads;

  if (!channelId || !uploadsPlaylistId) {
    throw new Error(`No public YouTube channel found for ${value}.`);
  }

  const metadata: ChannelMetadata = {
    channelId,
    uploadsPlaylistId,
    title: channel.snippet?.title ?? 'YouTube channel',
    description: channel.snippet?.description ?? '',
  };

  setCached(channelCache, cacheKey, metadata, METADATA_CACHE_TTL_MS);
  setCached(channelCache, `channelId:${channelId}`, metadata, METADATA_CACHE_TTL_MS);
  return metadata;
}

async function getPlaylistMetadata(playlistId: string): Promise<PlaylistMetadata> {
  const cached = getCached(playlistMetadataCache, playlistId);
  if (cached) return cached;

  const response = await getYoutubeClient().playlists.list(
    { part: ['snippet'], id: [playlistId], maxResults: 1 },
    { timeout: API_TIMEOUT_MS }
  );

  const playlist = response.data.items?.[0];
  if (!playlist) {
    throw new Error(`No public YouTube playlist found for ${playlistId}.`);
  }

  const metadata = {
    title: playlist.snippet?.title ?? 'YouTube playlist',
    description: playlist.snippet?.description ?? '',
  };
  setCached(playlistMetadataCache, playlistId, metadata, METADATA_CACHE_TTL_MS);
  return metadata;
}

async function getPlaylistFeed(
  playlistId: string,
  metadata: PlaylistMetadata
): Promise<ParsedFeed> {
  const cached = getCached(feedCache, `playlist:${playlistId}`);
  if (cached) return cached;

  const response = await getYoutubeClient().playlistItems.list(
    {
      part: ['snippet', 'contentDetails'],
      playlistId,
      maxResults: MAX_RESULTS,
    },
    { timeout: API_TIMEOUT_MS }
  );

  const entries = (response.data.items ?? []).flatMap((item) => {
    const videoId = item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId;
    if (!videoId) return [];

    const link = `https://www.youtube.com/watch?v=${videoId}`;
    return [{
      id: link,
      link,
      title: item.snippet?.title ?? 'Untitled',
      description: item.snippet?.description ?? '',
      published:
        item.contentDetails?.videoPublishedAt ?? item.snippet?.publishedAt ?? undefined,
    }];
  });

  const feed: ParsedFeed = {
    title: metadata.title,
    description: metadata.description,
    entries,
    imageUrl: null,
  };

  setCached(feedCache, `playlist:${playlistId}`, feed, FEED_CACHE_TTL_MS);
  return feed;
}

export async function fetchYoutubeFeed(feedUrl: string): Promise<ParsedFeed> {
  const url = new URL(feedUrl);
  const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  if (hostname !== 'youtube.com' || url.pathname !== '/feeds/videos.xml') {
    throw new Error('Expected a canonical YouTube feed URL.');
  }

  const playlistId = url.searchParams.get('playlist_id');

  if (playlistId) {
    const metadata = await getPlaylistMetadata(playlistId);
    return getPlaylistFeed(playlistId, metadata);
  }

  const channelId = url.searchParams.get('channel_id');
  const username = url.searchParams.get('user');
  if (!channelId && !username) {
    throw new Error('YouTube feed URL must include a channel_id, playlist_id, or user.');
  }

  const channel = await resolveYoutubeChannel(
    channelId ? { channelId } : { username: username! }
  );
  const feed = await getPlaylistFeed(channel.uploadsPlaylistId, channel);

  return {
    ...feed,
    link: `https://www.youtube.com/channel/${channel.channelId}`,
  };
}
