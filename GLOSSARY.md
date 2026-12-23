# Glossary: ReadArchive

Terms used when talking about the app, so the spoken vocabulary stays consistent.

- **Source**: something a user follows: an RSS feed, a website, a YouTube channel or playlist, or a podcast. Stored once and shared by every user who follows it.
- **Feed URL**: the URL the backend actually fetches items from. For websites and podcasts it's found by discovery; for YouTube it's an internal canonical form backed by the YouTube Data API.
- **Item**: one article, video or episode from a source.
- **Ingestion**: the whole process of turning a pasted link into stored items for a user.
- **Classification**: deciding what kind of link was pasted (YouTube, direct feed, podcast page, website).
- **Resolution / discovery**: finding the feed URL behind a link.
- **Canonical feed URL**: the feed URL in a standard form (lowercase domain, no "www", trailing slash or fragment), used to detect duplicate feeds.
- **Standardise / normalise items**: converting every item into one shape (link, title, description, publish date).
- **Initial import**: the first fetch when a source is added, capped at 30 articles or 80 episodes.
- **Refresh**: the cron job that fetches new items for every followed source every 15 minutes.
- **Follow / subscription**: a row in `user_source` linking a user to a shared source.
- **Per-user state**: a user's saved flag and read time for an item, kept in `user_item_metadata`, never on the shared `item` row.
