import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { BlocklistProvider } from '../../src/context/blocklistContext';
import FeedPage from '../../src/pages/FeedPage';
import FolderPage from '../../src/pages/FolderPage';
import SourcePage from '../../src/pages/SourcePage';
import * as service from '../../src/services/user.service';

vi.mock('../../src/auth', () => ({
  DEMO_BLOCKLIST_STORAGE_KEY: 'readarchive-demo-blocklist',
  getAuthUserId: () => 17,
  isDemoMode: () => false,
}));

vi.mock('../../src/services/user.service', () => ({
  userFeedItems: vi.fn(),
  getItemsByCategory: vi.fn(),
  getSourceItems: vi.fn(),
  folderItems: vi.fn(),
  markItemRead: vi.fn(),
  markUserFeedItemsRead: vi.fn(),
  markSourceItemsRead: vi.fn(),
  markUserFolderItemsRead: vi.fn(),
  saveItem: vi.fn(),
}));

const REFRESH_DELAY = 2000;
const MAX_REFRESHES = 30;

const article = (id: number, overrides = {}) => ({
  item_id: id,
  title: `Article ${id}`,
  link: `https://articles.test/${id}`,
  description: '',
  pub_date: '2025-01-02T00:00:00.000Z',
  source_name: 'Test source',
  source_id: 1,
  is_save: false,
  feed_type: 'rss' as const,
  categories: [],
  is_categorized: false,
  ...overrides,
});
type Article = ReturnType<typeof article>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const settle = () => advance(0);

function openPage(path: string) {
  return render(
    <BlocklistProvider>
      <MemoryRouter initialEntries={[path]}>
        <Link to="/sources/2">Go to source 2</Link>
        <Link to="/folders/2">Go to folder 2</Link>
        <Routes>
          <Route path="/feed" element={<FeedPage />} />
          <Route path="/sources/:sourceId" element={<SourcePage />} />
          <Route path="/folders/:folderId" element={<FolderPage />} />
        </Routes>
      </MemoryRouter>
    </BlocklistProvider>,
  );
}

const articleLink = (id: number) => screen.queryByRole('link', { name: `Article ${id}` });
const bookmark = (id: number) =>
  within(articleLink(id)!.closest('div.py-6') as HTMLElement).getByRole('button');
const isBookmarked = (id: number) =>
  bookmark(id).querySelector('svg')!.getAttribute('class')!.includes('fill-');

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear();
  sessionStorage.clear();
  for (const fn of Object.values(service)) vi.mocked(fn).mockReset();
  vi.mocked(service.saveItem).mockResolvedValue(undefined);
  vi.mocked(service.markItemRead).mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each([
  { page: 'feed', path: '/feed', request: () => vi.mocked(service.userFeedItems) },
  { page: 'source', path: '/sources/1', request: () => vi.mocked(service.getSourceItems) },
  { page: 'folder', path: '/folders/1', request: () => vi.mocked(service.folderItems) },
])('$page page refreshes', ({ path, request }) => {
  /** Opens the page with its first reply shown and a slow background refresh on its way. */
  async function openWithSlowRefresh(items: Article[] = [article(1), article(2)]) {
    request().mockResolvedValueOnce(items);
    openPage(path);
    await settle();
    const slow = deferred<Article[]>();
    request().mockReturnValueOnce(slow.promise);
    await advance(REFRESH_DELAY);
    expect(request()).toHaveBeenCalledTimes(2);
    return slow;
  }

  it('waits for the previous background refresh before starting another', async () => {
    const slow = await openWithSlowRefresh();
    request().mockResolvedValue([article(1)]);

    await advance(REFRESH_DELAY * 10);
    expect(request()).toHaveBeenCalledTimes(2);

    await act(async () => slow.resolve([article(1)]));
    expect(request()).toHaveBeenCalledTimes(2);
    await advance(REFRESH_DELAY);
    expect(request()).toHaveBeenCalledTimes(3);
  });

  it('keeps one refresh at a time when the five-minute refresh comes due', async () => {
    await openWithSlowRefresh();

    await advance(300_000);
    expect(request()).toHaveBeenCalledTimes(2);
  });

  it('keeps the articles on screen and tries again after a refresh fails', async () => {
    const slow = await openWithSlowRefresh();
    await act(async () => slow.reject(new Error('offline')));
    expect(articleLink(1)).toBeInTheDocument();

    request().mockResolvedValue([article(3, { is_categorized: true })]);
    await advance(REFRESH_DELAY);
    expect(articleLink(3)).toBeInTheDocument();
  });

  it('stops refreshing once every article is categorized', async () => {
    const slow = await openWithSlowRefresh();
    await act(async () => slow.resolve([article(1, { is_categorized: true })]));

    await advance(REFRESH_DELAY * 5);
    expect(request()).toHaveBeenCalledTimes(2);
  });

  it('stops refreshing after a fixed number of tries, failed ones included', async () => {
    request().mockResolvedValueOnce([article(1)]);
    openPage(path);
    await settle();
    request().mockRejectedValueOnce(new Error('offline')).mockResolvedValue([article(1)]);

    await advance(REFRESH_DELAY * (MAX_REFRESHES + 10));
    expect(request()).toHaveBeenCalledTimes(1 + MAX_REFRESHES);
  });

  it('stops refreshing when the visitor leaves, even with a reply on its way', async () => {
    const slow = await openWithSlowRefresh();
    cleanup();
    await act(async () => slow.resolve([article(1)]));

    await advance(300_000);
    expect(request()).toHaveBeenCalledTimes(2);
  });

  it('keeps a bookmark on when a slow reply from before the click arrives', async () => {
    const slow = await openWithSlowRefresh();

    fireEvent.click(bookmark(1));
    expect(isBookmarked(1)).toBe(true);
    await settle();
    expect(service.saveItem).toHaveBeenCalledWith(17, 1, true);

    await act(async () => slow.resolve([article(1), article(2)]));
    expect(isBookmarked(1)).toBe(true);
    expect(isBookmarked(2)).toBe(false);
  });

  it('keeps a removed bookmark off when a slow reply from before the click arrives', async () => {
    const slow = await openWithSlowRefresh([article(1, { is_save: true })]);

    fireEvent.click(bookmark(1));
    await settle();
    await act(async () => slow.resolve([article(1, { is_save: true })]));
    expect(isBookmarked(1)).toBe(false);
  });

  it('keeps a bookmark on when a reply arrives before the save has finished', async () => {
    const slow = await openWithSlowRefresh();
    const save = deferred<void>();
    vi.mocked(service.saveItem).mockReturnValue(save.promise);

    fireEvent.click(bookmark(1));
    await act(async () => slow.resolve([article(1)]));
    expect(isBookmarked(1)).toBe(true);
    await act(async () => save.resolve());
    expect(isBookmarked(1)).toBe(true);
  });

  it('takes the bookmark from the server again once a later refresh arrives', async () => {
    const slow = await openWithSlowRefresh();
    fireEvent.click(bookmark(1));
    await act(async () => slow.resolve([article(1)]));

    request().mockResolvedValue([article(1, { is_save: false })]);
    await advance(REFRESH_DELAY);
    expect(isBookmarked(1)).toBe(false);
  });

  it('does not reload the page to show a bookmark', async () => {
    request().mockResolvedValue([article(1, { is_categorized: true })]);
    openPage(path);
    await settle();

    fireEvent.click(bookmark(1));
    await settle();
    expect(request()).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('puts the icon back when saving fails (was bookmarked: %s)', async (was) => {
    const slow = await openWithSlowRefresh([article(1, { is_save: was })]);
    const save = deferred<void>();
    vi.mocked(service.saveItem).mockReturnValue(save.promise);

    fireEvent.click(bookmark(1));
    expect(isBookmarked(1)).toBe(!was);
    await act(async () => save.reject(new Error('offline')));
    expect(isBookmarked(1)).toBe(was);

    await act(async () => slow.resolve([article(1, { is_save: was })]));
    expect(isBookmarked(1)).toBe(was);
  });

  it('puts the icon back when saving fails after a reply has arrived', async () => {
    const slow = await openWithSlowRefresh();
    const save = deferred<void>();
    vi.mocked(service.saveItem).mockReturnValue(save.promise);

    fireEvent.click(bookmark(1));
    await act(async () => slow.resolve([article(1)]));
    await act(async () => save.reject(new Error('offline')));
    expect(isBookmarked(1)).toBe(false);
  });

  it('saves rapid clicks one at a time and ends on the last choice', async () => {
    await openWithSlowRefresh();
    const first = deferred<void>();
    vi.mocked(service.saveItem).mockReturnValueOnce(first.promise);

    fireEvent.click(bookmark(1));
    fireEvent.click(bookmark(1));
    fireEvent.click(bookmark(1));
    fireEvent.click(bookmark(1));
    expect(isBookmarked(1)).toBe(false);
    expect(service.saveItem).toHaveBeenCalledTimes(1);

    await act(async () => first.resolve());
    expect(vi.mocked(service.saveItem).mock.calls).toEqual([
      [17, 1, true],
      [17, 1, false],
    ]);
    expect(isBookmarked(1)).toBe(false);
  });

  it('shows the last saved state when the second of two rapid clicks fails to save', async () => {
    await openWithSlowRefresh();
    vi.mocked(service.saveItem)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('offline'));

    fireEvent.click(bookmark(1));
    fireEvent.click(bookmark(1));
    await settle();
    expect(service.saveItem).toHaveBeenCalledTimes(2);
    expect(isBookmarked(1)).toBe(true);
  });

  it('does not bring back an opened article from an older reply', async () => {
    const slow = await openWithSlowRefresh();

    fireEvent.click(articleLink(1)!);
    await settle();
    expect(service.markItemRead).toHaveBeenCalledWith(17, 1);
    expect(articleLink(1)).not.toBeInTheDocument();

    await act(async () => slow.resolve([article(1), article(2)]));
    expect(articleLink(1)).not.toBeInTheDocument();
    expect(articleLink(2)).toBeInTheDocument();
  });

  it('keeps an opened article listed when marking it as read fails', async () => {
    const slow = await openWithSlowRefresh();
    vi.mocked(service.markItemRead).mockRejectedValue(new Error('offline'));

    fireEvent.click(articleLink(1)!);
    await settle();
    await act(async () => slow.resolve([article(1)]));
    expect(articleLink(1)).toBeInTheDocument();
  });
});

describe.each([
  {
    page: 'source',
    path: '/sources/1',
    other: 'Go to source 2',
    request: () => vi.mocked(service.getSourceItems),
    markAll: () => vi.mocked(service.markSourceItemsRead),
  },
  {
    page: 'folder',
    path: '/folders/1',
    other: 'Go to folder 2',
    request: () => vi.mocked(service.folderItems),
    markAll: () => vi.mocked(service.markUserFolderItemsRead),
  },
])('moving from one $page to another', ({ path, other, request, markAll }) => {
  async function openFirst() {
    request().mockResolvedValueOnce([article(1)]);
    openPage(path);
    await settle();
  }
  const goToOther = async () => {
    fireEvent.click(screen.getByRole('link', { name: other }));
    await settle();
  };

  it('ignores a background reply for the one the visitor left', async () => {
    await openFirst();
    const old = deferred<Article[]>();
    request().mockReturnValueOnce(old.promise);
    await advance(REFRESH_DELAY);

    request().mockResolvedValueOnce([article(2)]);
    await goToOther();
    expect(articleLink(2)).toBeInTheDocument();

    // The old refresh is still running, so no second one starts beside it.
    await advance(REFRESH_DELAY * 5);
    expect(request()).toHaveBeenCalledTimes(3);

    await act(async () => old.resolve([article(1)]));
    expect(articleLink(1)).not.toBeInTheDocument();
    expect(articleLink(2)).toBeInTheDocument();

    request().mockResolvedValue([article(3)]);
    await advance(REFRESH_DELAY);
    expect(request()).toHaveBeenLastCalledWith(17, 2, 'all');
    expect(articleLink(3)).toBeInTheDocument();
  });

  it('keeps showing the loading state when the old reply arrives first', async () => {
    const old = deferred<Article[]>();
    const next = deferred<Article[]>();
    request().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    openPage(path);
    await goToOther();

    await act(async () => old.resolve([article(1)]));
    expect(articleLink(1)).not.toBeInTheDocument();
    expect(screen.getByText('Loading...')).toBeInTheDocument();

    await act(async () => next.resolve([article(2)]));
    expect(articleLink(2)).toBeInTheDocument();
  });

  it('does not show the old articles when the new ones fail to load', async () => {
    await openFirst();
    request().mockRejectedValueOnce(new Error('offline'));
    await goToOther();
    expect(articleLink(1)).not.toBeInTheDocument();
  });

  it('keeps a bookmark on when its save finishes after the move', async () => {
    await openFirst();
    const save = deferred<void>();
    vi.mocked(service.saveItem).mockReturnValue(save.promise);
    fireEvent.click(bookmark(1));

    const next = deferred<Article[]>();
    request().mockReturnValueOnce(next.promise);
    await goToOther();
    await act(async () => save.resolve());
    await act(async () => next.resolve([article(1), article(2)]));
    expect(isBookmarked(1)).toBe(true);
    expect(isBookmarked(2)).toBe(false);
  });

  /** Clicks "mark all as read" on the first one, leaving the server's answer on its way. */
  async function openFirstAndMarkAllRead() {
    request().mockResolvedValueOnce([article(1, { is_categorized: true })]);
    openPage(path);
    await settle();
    const marked = deferred<void>();
    markAll().mockReturnValueOnce(marked.promise);
    fireEvent.click(document.querySelector('.lucide-check-check')!.closest('button')!);
    expect(markAll()).toHaveBeenCalledWith(17, 1);
    return marked;
  }

  it('shows the new articles when marking the old ones as read finishes first', async () => {
    const marked = await openFirstAndMarkAllRead();
    const next = deferred<Article[]>();
    request().mockReturnValueOnce(next.promise);
    await goToOther();

    request().mockImplementation(async (_user, id) => [
      article(id, { is_categorized: true }),
    ]);
    await act(async () => marked.resolve());
    expect(request()).toHaveBeenCalledTimes(2);
    expect(articleLink(1)).not.toBeInTheDocument();
    expect(screen.getByText('Loading...')).toBeInTheDocument();

    await act(async () => next.resolve([article(2, { is_categorized: true })]));
    await settle();
    expect(articleLink(2)).toBeInTheDocument();
    expect(articleLink(1)).not.toBeInTheDocument();
    expect(request().mock.calls.slice(1).every(([, id]) => id === 2)).toBe(true);
  });

  it('keeps the new articles when marking the old ones as read finishes last', async () => {
    const marked = await openFirstAndMarkAllRead();
    request().mockImplementation(async (_user, id) => [
      article(id, { is_categorized: true }),
    ]);
    await goToOther();
    expect(articleLink(2)).toBeInTheDocument();

    await act(async () => marked.resolve());
    await settle();
    expect(articleLink(2)).toBeInTheDocument();
    expect(articleLink(1)).not.toBeInTheDocument();
  });

  it('drops read articles when the time filter changed before marking them finished', async () => {
    const marked = await openFirstAndMarkAllRead();
    const early = deferred<Article[]>();
    request().mockReturnValueOnce(early.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Open filters' }));
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: 'week' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await settle();

    request().mockResolvedValue([]);
    await act(async () => marked.resolve());
    await act(async () => early.resolve([article(1, { is_categorized: true })]));
    await settle();
    expect(articleLink(1)).not.toBeInTheDocument();
    expect(request()).toHaveBeenLastCalledWith(17, 1, 'week');
  });

  it('requests nothing when marking as read finishes after the visitor left', async () => {
    const marked = await openFirstAndMarkAllRead();
    cleanup();
    await act(async () => marked.resolve());
    await settle();
    expect(request()).toHaveBeenCalledTimes(1);
  });
});
