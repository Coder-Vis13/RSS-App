import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { youtubeMock, youtubeClientMock } = vi.hoisted(() => {
  const client = {
    channels: { list: vi.fn() },
    playlists: { list: vi.fn() },
    playlistItems: { list: vi.fn() },
  };

  return {
    youtubeMock: vi.fn(() => client),
    youtubeClientMock: client,
  };
});

vi.mock('@googleapis/youtube', () => ({ youtube: youtubeMock }));

import { fetchYoutubeFeed } from '../../src/services/feed-ingestion/youtube-data.service';
import { resolveFeedUrl } from '../../src/services/feed-ingestion/resolve-feed-url.service';

const CHANNEL_ID = 'UC1234567890123456789012';
const PLAYLIST_ID = 'PL12345678901234567890';
const originalApiKey = process.env.YOUTUBE_DATA_API_KEY;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.YOUTUBE_DATA_API_KEY = 'test-youtube-api-key';
  youtubeMock.mockReturnValue(youtubeClientMock as never);
});

afterEach(() => {
  if (originalApiKey === undefined) {
    delete process.env.YOUTUBE_DATA_API_KEY;
  } else {
    process.env.YOUTUBE_DATA_API_KEY = originalApiKey;
  }
});

describe('YouTube feed resolution', () => {
  it('keeps a stable channel feed URL for a channel ID', async () => {
    const resolved = await resolveFeedUrl(
      `https://www.youtube.com/channel/${CHANNEL_ID}`,
      'youtube'
    );

    expect(resolved).toMatchObject({
      feedUrl: `https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`,
      feedType: 'rss',
    });
  });

  it('maps a playlist URL to its canonical YouTube feed URL', async () => {
    const resolved = await resolveFeedUrl(
      `https://www.youtube.com/playlist?list=${PLAYLIST_ID}`,
      'youtube'
    );

    expect(resolved).toMatchObject({
      feedUrl: `https://www.youtube.com/feeds/videos.xml?playlist_id=${PLAYLIST_ID}`,
      feedType: 'rss',
    });
  });

  it('resolves a channel handle through channels.list', async () => {
    youtubeClientMock.channels.list.mockResolvedValue({
      data: {
        items: [{
          id: CHANNEL_ID,
          snippet: { title: 'Example channel', description: 'Channel description' },
          contentDetails: { relatedPlaylists: { uploads: 'UU1234567890123456789012' } },
        }],
      },
    });

    const resolved = await resolveFeedUrl('https://www.youtube.com/@example-handle', 'youtube');

    expect(youtubeClientMock.channels.list).toHaveBeenCalledWith(
      expect.objectContaining({ forHandle: 'example-handle' }),
      expect.any(Object)
    );
    expect(resolved).toMatchObject({
      feedUrl: `https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`,
      feedType: 'rss',
    });
  });

  it('maps playlist API results into the existing feed format', async () => {
    youtubeClientMock.playlists.list.mockResolvedValue({
      data: {
        items: [{ snippet: { title: 'Example playlist', description: 'Playlist description' } }],
      },
    });
    youtubeClientMock.playlistItems.list.mockResolvedValue({
      data: {
        items: [{
          snippet: {
            title: 'Example video',
            description: 'Video description',
            publishedAt: '2025-02-02T12:00:00Z',
            resourceId: { videoId: 'video-123' },
          },
          contentDetails: {
            videoId: 'video-123',
            videoPublishedAt: '2025-02-01T12:00:00Z',
          },
        }],
      },
    });

    const feed = await fetchYoutubeFeed(
      `https://www.youtube.com/feeds/videos.xml?playlist_id=${PLAYLIST_ID}`
    );

    expect(youtubeClientMock.playlists.list).toHaveBeenCalledOnce();
    expect(youtubeClientMock.playlistItems.list).toHaveBeenCalledWith(
      expect.objectContaining({ playlistId: PLAYLIST_ID, maxResults: 50 }),
      expect.any(Object)
    );
    expect(feed).toMatchObject({
      title: 'Example playlist',
      description: 'Playlist description',
      entries: [{
        id: 'https://www.youtube.com/watch?v=video-123',
        link: 'https://www.youtube.com/watch?v=video-123',
        title: 'Example video',
        description: 'Video description',
        published: '2025-02-01T12:00:00Z',
      }],
    });
  });

  it('leaves a normal direct RSS feed unchanged', async () => {
    const feedUrl = 'https://github.blog/feed/';
    const resolved = await resolveFeedUrl(feedUrl, 'direct-feed');

    expect(resolved).toEqual({ feedUrl, feedType: 'rss' });
    expect(youtubeClientMock.channels.list).not.toHaveBeenCalled();
    expect(youtubeClientMock.playlists.list).not.toHaveBeenCalled();
    expect(youtubeClientMock.playlistItems.list).not.toHaveBeenCalled();
  });
});
