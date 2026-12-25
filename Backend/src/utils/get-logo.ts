export function getLogo(url: string): string | null {
  try {
    // Feed subdomains such as feeds.bbci.co.uk have no icon of their own.
    const domain = new URL(url).hostname.replace(/^(feeds?|rss)\.(?=[^.]+\.)/, '');
    return `https://www.google.com/s2/favicons?domain=${domain}&sz=128`;
  } catch {
    return null;
  }
}
