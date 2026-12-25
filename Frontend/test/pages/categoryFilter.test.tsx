import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as service from '../../src/services/user.service';
import { article, deferred, openPage, type Article } from '../helpers/itemPages';

vi.mock('../../src/auth', () => ({
  DEMO_BLOCKLIST_STORAGE_KEY: 'readarchive-demo-blocklist',
  getAuthUserId: () => 17,
  isDemoMode: () => false,
}));

vi.mock('../../src/services/user.service', () => ({
  userFeedItems: vi.fn(),
  getItemsByCategory: vi.fn(),
  allSavedItems: vi.fn(),
  getSavedItemsByCategory: vi.fn(),
  getSourceItems: vi.fn(),
  folderItems: vi.fn(),
  markItemRead: vi.fn(),
  markUserFeedItemsRead: vi.fn(),
  markSourceItemsRead: vi.fn(),
  markUserFolderItemsRead: vi.fn(),
  saveItem: vi.fn(),
}));

const categorized = (id: number, category: string) =>
  article(id, {
    title: `${category} article`,
    categories: [{ name: category, color: '#123456' }],
    is_categorized: true,
  });

const tech = categorized(1, 'Technology');
const science = categorized(2, 'Science');

async function openLoadedPage(path: string) {
  openPage(path);
  await screen.findByRole('link', { name: 'Technology article' });
}

const shownArticles = () =>
  screen.queryAllByRole('link', { name: / article$/ }).map((link) => link.textContent);

async function pick(option: string) {
  const user = userEvent.setup();
  const button = screen.getByRole('button', { name: /^Category/ });
  // jsdom would open the menu of a disabled button, which a real browser does not.
  expect(button).toBeEnabled();
  await user.click(button);
  await user.click(screen.getByRole('menuitem', { name: option }));
}

async function pickOnPhone(option: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Open filters' }));
  await user.selectOptions(screen.getByLabelText('Category'), option);
  await user.click(screen.getByRole('button', { name: 'Done' }));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  for (const fn of Object.values(service)) vi.mocked(fn).mockReset();
  vi.mocked(service.userFeedItems).mockResolvedValue([tech, science]);
  vi.mocked(service.allSavedItems).mockResolvedValue([tech, science]);
  vi.mocked(service.getSourceItems).mockResolvedValue([tech, science]);
  vi.mocked(service.folderItems).mockResolvedValue([tech, science]);
  vi.mocked(service.getItemsByCategory).mockImplementation(async (_user, name) =>
    [tech, science].filter((a) => a.title === `${name} article`),
  );
});

afterEach(cleanup);

describe.each([
  { page: 'feed', path: '/feed' },
  { page: 'source', path: '/sources/1' },
  { page: 'folder', path: '/folders/1' },
])('category filter on the $page page', ({ path }) => {
  it('shows the matching articles and names the active category', async () => {
    await openLoadedPage(path);
    expect(screen.getByRole('button', { name: 'Category' })).toBeInTheDocument();

    await pick('Technology');
    await vi.waitFor(() => expect(shownArticles()).toEqual(['Technology article']));
    expect(screen.getByRole('button', { name: 'Category: Technology' })).toBeInTheDocument();

    await pick('All Categories');
    await vi.waitFor(() => expect(shownArticles()).toHaveLength(2));
    expect(screen.getByRole('button', { name: 'Category' })).toBeInTheDocument();
  });

  it('names the active category on a phone with the filters closed', async () => {
    await openLoadedPage(path);
    expect(screen.queryByTestId('mobile-active-category')).not.toBeInTheDocument();

    await pickOnPhone('Science');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('mobile-active-category')).toHaveTextContent('Category: Science');
    await vi.waitFor(() => expect(shownArticles()).toEqual(['Science article']));
  });
});

describe('category filter while a feed reply is on its way', () => {
  /** Holds back the reply for Technology, and picks it. */
  async function pickSlowTechnology(choose = pick) {
    await openLoadedPage('/feed');
    const slow = deferred<Article[]>();
    vi.mocked(service.getItemsByCategory).mockReturnValueOnce(slow.promise);
    await choose('Technology');
    return slow;
  }

  it('replaces the old list with a loading message at once', async () => {
    const slow = await pickSlowTechnology();
    expect(screen.getByText('Loading feed...')).toBeInTheDocument();
    expect(shownArticles()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Category: Technology' })).toBeInTheDocument();

    await act(async () => slow.resolve([tech]));
    expect(shownArticles()).toEqual(['Technology article']);
  });

  it('does the same when going back to all categories', async () => {
    await openLoadedPage('/feed');
    await pick('Technology');
    await vi.waitFor(() => expect(shownArticles()).toEqual(['Technology article']));

    const slow = deferred<Article[]>();
    vi.mocked(service.userFeedItems).mockReturnValueOnce(slow.promise);
    await pick('All Categories');
    expect(screen.getByText('Loading feed...')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Category' })).toBeInTheDocument();

    await act(async () => slow.resolve([tech, science]));
    expect(shownArticles()).toHaveLength(2);
  });

  it.each([
    { device: 'desktop', choose: pick },
    { device: 'phone', choose: pickOnPhone },
  ])('lets the visitor switch category and ignores the earlier reply ($device)', async ({ choose }) => {
    const slowTech = await pickSlowTechnology(choose);
    const slowScience = deferred<Article[]>();
    vi.mocked(service.getItemsByCategory).mockReturnValueOnce(slowScience.promise);
    await choose('Science');

    await act(async () => slowTech.resolve([tech]));
    expect(shownArticles()).toEqual([]);
    expect(screen.getByText('Loading feed...')).toBeInTheDocument();

    await act(async () => slowScience.resolve([science]));
    expect(shownArticles()).toEqual(['Science article']);
  });

  it('keeps the latest results when the earlier reply arrives last', async () => {
    const slow = await pickSlowTechnology();
    await pick('Science');
    await vi.waitFor(() => expect(shownArticles()).toEqual(['Science article']));

    await act(async () => slow.resolve([tech]));
    expect(shownArticles()).toEqual(['Science article']);
  });

  it('keeps all articles when the reply for a category arrives after going back', async () => {
    const slow = await pickSlowTechnology();
    await pick('All Categories');
    await vi.waitFor(() => expect(shownArticles()).toHaveLength(2));

    await act(async () => slow.resolve([tech]));
    expect(shownArticles()).toHaveLength(2);
  });
  it.each([
    { change: 'feed type', menu: 'Blogs & Articles', option: /Podcasts/ },
    { change: 'time range', menu: 'All Time', option: 'Today' },
  ])('does not offer the old categories while another $change loads', async ({ menu, option }) => {
    const user = userEvent.setup();
    await openLoadedPage('/feed');
    const slow = deferred<Article[]>();
    vi.mocked(service.userFeedItems).mockReturnValueOnce(slow.promise);
    await user.click(screen.getByRole('button', { name: menu }));
    await user.click(screen.getByRole('menuitem', { name: option }));
    expect(screen.getByText('Loading feed...')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Category' })).toBeDisabled();

    await act(async () => slow.resolve([tech, { ...science, feed_type: 'podcast' as never }]));
    expect(screen.getByRole('button', { name: 'Category' })).toBeEnabled();
  });
});

describe('category filter on the saved page', () => {
  it('ignores an earlier reply that arrives while the latest choice loads', async () => {
    await openLoadedPage('/saved');
    const slowTech = deferred<Article[]>();
    const slowScience = deferred<Article[]>();
    vi.mocked(service.getSavedItemsByCategory)
      .mockReturnValueOnce(slowTech.promise)
      .mockReturnValueOnce(slowScience.promise);
    await pick('Technology');
    await pick('Science');

    await act(async () => slowTech.resolve([tech]));
    expect(shownArticles()).toEqual([]);
    expect(screen.getByText('Loading saved items...')).toBeInTheDocument();

    await act(async () => slowScience.resolve([science]));
    expect(shownArticles()).toEqual(['Science article']);
  });

  it('keeps the latest results when the earlier reply arrives last', async () => {
    await openLoadedPage('/saved');
    const slowTech = deferred<Article[]>();
    vi.mocked(service.getSavedItemsByCategory)
      .mockReturnValueOnce(slowTech.promise)
      .mockResolvedValueOnce([science]);
    await pick('Technology');
    await pick('Science');
    await vi.waitFor(() => expect(shownArticles()).toEqual(['Science article']));

    await act(async () => slowTech.resolve([tech]));
    expect(shownArticles()).toEqual(['Science article']);
  });

  it('does not show the previous articles when a category fails to load', async () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {});
    await openLoadedPage('/saved');
    vi.mocked(service.getSavedItemsByCategory).mockRejectedValueOnce(new Error('offline'));
    await pick('Science');

    await vi.waitFor(() => expect(logError).toHaveBeenCalled());
    expect(shownArticles()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Category: Science' })).toBeEnabled();
    logError.mockRestore();
  });

  it('does not offer the old categories while podcasts load', async () => {
    const user = userEvent.setup();
    await openLoadedPage('/saved');
    const slow = deferred<Article[]>();
    vi.mocked(service.allSavedItems).mockReturnValueOnce(slow.promise);
    await user.click(screen.getByRole('button', { name: 'Blogs & Articles' }));
    await user.click(screen.getByRole('menuitem', { name: /Podcasts/ }));
    expect(screen.getByRole('button', { name: 'Category' })).toBeDisabled();

    await act(async () => slow.resolve([{ ...science, feed_type: 'podcast' as never }]));
    expect(screen.getByRole('button', { name: 'Category' })).toBeEnabled();
  });

  it('keeps a saved article in the list after it is opened', async () => {
    await openLoadedPage('/saved');
    await userEvent.setup().click(screen.getByRole('link', { name: 'Technology article' }));
    expect(service.markItemRead).toHaveBeenCalledWith(17, 1);
    expect(shownArticles()).toHaveLength(2);
  });
});

describe.each([
  { page: 'source', path: '/sources/1', other: 'Go to source 2', request: () => vi.mocked(service.getSourceItems) },
  { page: 'folder', path: '/folders/1', other: 'Go to folder 2', request: () => vi.mocked(service.folderItems) },
])('moving to another $page with a category picked', ({ path, other, request }) => {
  it('goes back to all categories at once and keeps the time range', async () => {
    const user = userEvent.setup();
    await openLoadedPage(path);
    await user.click(screen.getByRole('button', { name: 'All Time' }));
    await user.click(screen.getByRole('menuitem', { name: 'Today' }));
    await screen.findByRole('link', { name: 'Technology article' });
    await pick('Technology');
    expect(shownArticles()).toEqual(['Technology article']);

    const next = deferred<Article[]>();
    request().mockReturnValueOnce(next.promise);
    await user.click(screen.getByRole('link', { name: other }));
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Category' })).toBeInTheDocument();
    expect(request()).toHaveBeenLastCalledWith(17, 2, 'today');

    await act(async () => next.resolve([science]));
    expect(shownArticles()).toEqual(['Science article']);
  });
});
