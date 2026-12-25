import { render } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { BlocklistProvider } from '../../src/context/blocklistContext';
import FeedPage from '../../src/pages/FeedPage';
import FolderPage from '../../src/pages/FolderPage';
import SavedPage from '../../src/pages/SavedPage';
import SourcePage from '../../src/pages/SourcePage';

export const article = (id: number, overrides = {}) => ({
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
export type Article = ReturnType<typeof article>;

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Renders the feed, saved, source or folder page at `path`. Mock auth and the user service first. */
export function openPage(path: string) {
  return render(
    <BlocklistProvider>
      <MemoryRouter initialEntries={[path]}>
        <Link to="/sources/2">Go to source 2</Link>
        <Link to="/folders/2">Go to folder 2</Link>
        <Routes>
          <Route path="/feed" element={<FeedPage />} />
          <Route path="/saved" element={<SavedPage />} />
          <Route path="/sources/:sourceId" element={<SourcePage />} />
          <Route path="/folders/:folderId" element={<FolderPage />} />
        </Routes>
      </MemoryRouter>
    </BlocklistProvider>,
  );
}
