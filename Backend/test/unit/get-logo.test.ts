import { describe, expect, it } from 'vitest';
import { getLogo } from '../../src/utils/get-logo';

describe('getLogo', () => {
  it.each([
    ['https://feeds.bbci.co.uk/news/rss.xml', 'bbci.co.uk'],
    ['https://yourstory.com/feed', 'yourstory.com'],
    ['https://blog.example.com/rss', 'blog.example.com'],
    ['https://rss.com/feed', 'rss.com'],
  ])('uses the site icon for %s', (url, domain) => {
    expect(getLogo(url)).toContain(`domain=${domain}&`);
  });
});
