# ReadArchive

[![CI](https://github.com/Coder-Vis13/RSS-App/actions/workflows/ci.yml/badge.svg)](https://github.com/Coder-Vis13/RSS-App/actions/workflows/ci.yml)

**Keep up with the sites, channels and podcasts you follow without checking each one.**

ReadArchive collects articles, YouTube videos and podcast episodes into one feed. You paste an ordinary page link, such as a blog's homepage, a YouTube channel or an Apple Podcasts page, and it finds the feed behind it. New items arrive every 15 minutes, sorted into topics automatically.

**[Try the live app](https://readarchive.onrender.com/)**: choose **Launch Demo** for your own copy of a ready-made feed. No sign-up needed.

![Adding BBC News to ReadArchive, saving an article and filtering by topic](docs/images/demo.gif)

## What you can do

- **Follow anything with a link.** Websites, RSS feeds, YouTube channels and Apple podcasts.
- **Read everything in one place.** Filter by topic, by time, or by articles versus podcasts.
- **Save items for later.** Read and saved items have their own views.
- **Group sources into folders.** Organize them the way you read.
- **Hide topics you don't want.** Items matching a blocked word or phrase are left out.

## A two-minute tour

1. Open the app and choose **Launch Demo**. You land in a feed that already has news, tech and podcast sources.
2. Narrow the feed with the category and time filters, then switch between articles and podcasts.
3. Save an item, then open **Saved**. Open an item, then check **Recently Read**.
4. Choose **Add Feed** and paste a YouTube channel or a blog's homepage. Its latest items appear in the feed.

Changes only affect your copy. It is deleted after 24 hours; open a private window to start fresh.

## Engineering highlights

- **A pasted link becomes a verified feed.** The backend classifies the link (feed, website, podcast page, YouTube), tries the cheapest way to find the feed first, and accepts a candidate only if its content is a real feed, because many sites return a normal page for any path. YouTube goes through the official Data API with caching, not scraping. [Classifier](Backend/src/services/feed-ingestion/url-classifier.service.ts) · [Feed discovery](Backend/src/services/feed-ingestion/resolve-feed-url.service.ts) · [YouTube](Backend/src/services/feed-ingestion/youtube-data.service.ts)
- **A feed is stored once, however many people follow it.** Read and saved state lives in a per-user table, feed URLs are put in a standard form before saving, and unique constraints with idempotent inserts stop duplicate feeds and articles. Concurrent requests for the same feed are merged into one fetch. The first import is capped, but the 15-minute refresh deliberately uses its own normalizer so the cap can never cause it to miss new items. [Schema](Backend/src/db/createSchema.ts) · [URL dedupe](Backend/src/services/feed-ingestion/feed-url-dedupe.service.ts)
- **The internet is treated as unreliable.** The refresh fetches eight feeds at a time and stops waiting on any one after 12 seconds, so a single slow site can't stall the run. A separate test suite runs ingestion against real feeds, because invented fixtures are always better behaved than live ones. [Refresh job](Backend/src/cron.ts) · [Live feed tests](Backend/test/live/ingestion-live.test.ts)
- **The language model is treated as untrusted too.** Topic tagging runs in the background, up to five articles per call and one call at a time, and never delays adding a source. The demo's newest articles go first, failed ones are retried by a later refresh, and calls pause when the daily limit is reached. An answer is used only if it matches a fixed list of categories. [Categorizer](Backend/src/utils/categorizer.ts)
- **The demo is the real app, safely.** Each visitor gets a temporary guest account created in one database transaction. Because sources are shared, it copies links to sources and folders rather than articles, so it stays cheap. The session token is stored only as a SHA-256 hash, guests are rate-limited, capped on items and deleted after 24 hours, and end-to-end tests check that one visitor can't see another's changes or send an unsafe URL. [Demo sessions](Backend/src/services/demo-session.service.ts) · [Isolation test](Frontend/test/e2e/demo-isolation.spec.ts)
- **Identity comes from the token, never from the request.** Passwords are hashed with bcrypt, access tokens are short-lived, and refresh tokens rotate and are kept in an HTTP-only cookie. Every route works out the user from a verified JWT or demo cookie and ignores the user ID in the URL. Integration tests run against a real PostgreSQL database and refuse to start if it is the development one, since they wipe their tables. [Auth middleware](Backend/src/middleware/demo-session.ts) · [Ownership tests](Backend/test/integration/auth-and-ownership.test.ts)

## The thinking behind ReadArchive

I follow a lot of blogs, websites and YouTube channels, and each platform has its own way of keeping track of things. Over time, it got harder to remember what I'd found interesting, what I'd already read or watched, and what I wanted to come back to. I wanted to bring all of that into one place.

I was also drawn to the engineering problem underneath: how do you collect content from sources that all work differently, and make it feel like it belongs together? That became ReadArchive.

### Making messy things feel simple

You add a source to ReadArchive by pasting a link, but the link you have isn't always the one the app needs. I didn't want finding the right one to be the user's job.

My early attempts at handling this were messy, with hundreds of lines of experiments. But experimenting showed me the shape of the problem, and I rebuilt it as small steps: work out what kind of link it is, find possible feeds, remove duplicates, then read and clean up the results. When something fails now, there's a specific step to look at.

### Expecting things to go wrong

ReadArchive depends on websites I don't control, so I couldn't build it as if they'd always behave. Feeds are refreshed a few at a time, and the app stops waiting for any that take too long. One slow website shouldn't hold up everything else.

I was just as careful with the language model that sorts sources into categories, an OpenAI model running on Groq. The app checks every answer against a fixed list of categories before using it, so an unexpected response can't create a category that doesn't exist.

### Changing my mind

- **I moved from Supabase to my own authentication.** I tried Supabase first because it offered ready-made sign-up and sign-in. But ReadArchive already had its own API and database, and I wanted identity and access to be handled there too, in one place I fully understood. So I built it with hashed passwords and signed tokens. The server decides who you are from a verified token, never from an ID sent in the request.
- **I rethought what a demo needs.** Letting people try the app without signing up also meant letting strangers into a real system. Each visitor gets a temporary account with its own limits, and a test checks that one visitor's changes never reach another.

### When I brought in new tools

- **Vitest, Supertest and Playwright:** I added automated tests later than I should have. They now cover everything from small functions to full user journeys, and a separate set runs against real feeds, because made-up data is always better behaved than the internet.
- **GitHub Actions:** I set up CI so tests would run on every push, not just when I remembered.

### Trade-offs behind the decisions

- **Wider coverage over simpler code.** My general approach to finding feeds didn't work for every source. Some had no clear, reliable way to get to their feed URL, so I wrote specific rules for them. That means more code to maintain, and a rule can break if the site changes, but the app can support sources it would otherwise miss.
- **Consistency over precision in categories.** Letting the model invent its own labels could be more precise, but might leave you with "Tech", "Technology" and "Software" as three separate categories. I chose a fixed list and accepted that some sources only roughly fit.
- **Simplicity over scale in the demo.** I keep rate limits in memory, so they reset when the server restarts. A shared store like Redis would fix that, but it's another service to run for a small demo. I'd add it if the app needed more than one server.

## Architecture

```mermaid
flowchart LR
    B[Browser: React app on Render] -->|/api, same origin| A[Express API on Render]
    A --> D[(PostgreSQL on Neon)]
    A --> E[Feeds, YouTube Data API, Groq]
```

The React app calls `/api`, and Render forwards those requests to the Express API, so the browser sees one origin and the auth cookies stay simple. The API checks who the user is on every request, and takes the user from the token or demo cookie, never from the URL. It runs plain SQL against PostgreSQL. The same process runs the scheduled jobs that refresh feeds and remove expired demo accounts.

## Testing

73 automated tests: 28 unit tests, 20 API integration tests against a real PostgreSQL database, 11 React component tests, 5 Playwright end-to-end tests of the demo, and 9 live checks against real feeds. They cover ingestion, account ownership and demo isolation. CI runs them on every push and pull request.

## Built with

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS
- **Backend:** Node.js, Express 5, TypeScript, node-cron, Groq API
- **Database and auth:** PostgreSQL with raw SQL, bcrypt, JWT access and refresh tokens
- **Hosting:** Render (frontend and API), Neon (database)

## Running it locally

You need Node.js, a PostgreSQL database and a filled-in `Backend/.env`.

```bash
npm install --prefix Backend && npm install --prefix Frontend
cd Backend && npm run db:init && npm run dev   # API on :3000
cd Frontend && npm run dev                     # app on :5173
cd Backend && npm test                         # unit tests
```

Full setup, environment variables, migrations and the other test suites: [docs/development.md](docs/development.md).

