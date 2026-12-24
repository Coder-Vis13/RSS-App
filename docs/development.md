# Development setup

ReadArchive is two separate npm projects, `Backend/` and `Frontend/`, with no shared workspace. Run each project's commands from its own directory.

## Prerequisites

- Node.js and npm
- A PostgreSQL database for development, plus a second, separate one for integration and end-to-end tests
- A Groq API key, for article categorization
- A YouTube Data API key, for YouTube sources

## Install

```bash
npm install --prefix Backend
npm install --prefix Frontend
```

## Configure

Create `Backend/.env`:

```ini
DATABASE_URL=postgresql://<user>:<password>@<host>:<port>/<database>
ACCESS_TOKEN_SECRET=<long-random-secret>
REFRESH_TOKEN_SECRET=<different-long-random-secret>
GROQ_API_KEY=<your-groq-api-key>
USE_AI_CATEGORY=true
YOUTUBE_DATA_API_KEY=<your-youtube-data-api-key>
TEST_DATABASE_URL=postgresql://<user>:<password>@<host>:<port>/<test-database>
DEMO_BASELINE_EMAIL=<email-for-the-demo-baseline-user>
PORT=3000
```

- `DATABASE_URL`, `ACCESS_TOKEN_SECRET` and `REFRESH_TOKEN_SECRET` are required at startup.
- Set `USE_AI_CATEGORY=false` to skip categorization calls.
- `TEST_DATABASE_URL` must point to a different database from `DATABASE_URL`. The test runner refuses to start otherwise, because integration tests truncate their tables.
- `PORT` is optional and defaults to `3000`.

Create `Frontend/.env` so the dev server can reach the backend:

```ini
VITE_API_URL=http://localhost:3000
```

Production builds ignore `VITE_API_URL` and call `/api`, which `render.yaml` (Render) and `Frontend/vercel.json` (Vercel) rewrite to the hosted backend.

## Prepare the database

There is no migration framework. Create the tables, then apply the schema updates in order:

```bash
cd Backend
npm run db:init
npm run db:migrate-demo
npm run db:migrate-folder-ownership
npm run db:migrate-user-source-cascade
npm run db:migrate-item-date-index
```

To populate the demo, create the baseline user and load the sources in `src/config/demo-sources.ts`:

```bash
npm run db:seed-demo
```

This fetches the configured feeds over the network. With `USE_AI_CATEGORY=true`, it also sends article text to Groq for categorization.

## Run

```bash
cd Backend && npm run dev     # API on http://localhost:3000, plus the cron jobs
cd Frontend && npm run dev    # Vite, normally http://localhost:5173
```

The cron jobs (feed refresh every 15 minutes, demo cleanup every hour) don't run when `NODE_ENV=test`.

## Test

Backend (`cd Backend`):

| Command | What it runs |
| --- | --- |
| `npm test` | Unit tests |
| `npm run test:integration` | API tests against `TEST_DATABASE_URL`, run serially |
| `npm run test:live-ingestion` | Ingestion against real feeds over the network |

Run a single test with `npx vitest run test/unit/ingestion.test.ts -t "name"`. Add `--config vitest.integration.config.ts` for integration files.

Frontend (`cd Frontend`):

| Command | What it runs |
| --- | --- |
| `npm test` | Component tests (Vitest, jsdom, Testing Library) |
| `npm run test:e2e` | Playwright. Starts the backend in test mode and Vite, and seeds fixtures, so it needs `TEST_DATABASE_URL` |
| `npm run lint` | ESLint |

## Build

```bash
cd Backend && npm run build && npm start   # compiles to dist/
cd Frontend && npm run build               # tsc -b && vite build
```
