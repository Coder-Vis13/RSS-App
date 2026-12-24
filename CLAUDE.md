# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

ReadArchive: an RSS/podcast/YouTube reader. Two separate npm projects with no shared workspace: `Backend/` (Express 5 + TypeScript + raw `pg` against PostgreSQL) and `Frontend/` (React 19 + Vite + Tailwind 4 + Radix/shadcn-style UI in `src/components/ui`). Run each project's commands from its own directory.

## Interview prep

`interview_prep/` holds an ongoing interview-preparation effort about this app. Before any work on it, read `interview_prep/SESSION.md`, which has the goal, the settled decisions, and the rule to update `answers.md` and the `plan.md` tracker automatically.

## Commands

Backend (`cd Backend`):
- `npm run dev`: nodemon + ts-node on `src/server.ts` (port 3000)
- `npm run build` / `npm start`: `tsc` to `dist/`, then run it
- `npm test` / `npm run test:unit`: unit tests (vitest; excludes `test/integration` and `test/live`)
- `npm run test:integration`: needs `TEST_DATABASE_URL`, which must differ from `DATABASE_URL` (enforced). Runs serially against a real DB and truncates its tables.
- `npm run test:live-ingestion`: hits real feeds over the network
- Single test: `npx vitest run test/unit/ingestion.test.ts -t "name"` (add `--config vitest.integration.config.ts` for integration files)
- DB setup: `npm run db:init`, then the `db:migrate-*` scripts, then `npm run db:seed-demo` (creates the demo baseline user and ingests `src/config/demo-sources.ts`)

Frontend (`cd Frontend`):
- `npm run dev`, `npm run build` (`tsc -b && vite build`), `npm run lint`
- `npm test`: vitest + jsdom + Testing Library (`test/**/*.test.tsx`)
- `npm run test:e2e`: Playwright. It starts the backend (`NODE_ENV=test`, so `TEST_DATABASE_URL` is required) and Vite itself, and seeds fixtures through `Backend/test/e2e/demo-fixtures.ts`.

## Environment

Backend `.env`: `DATABASE_URL`, `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET` (required at startup via `src/config/env.ts`), `GROQ_API_KEY` + `USE_AI_CATEGORY=true|false` (categorization), `YOUTUBE_DATA_API_KEY` (needed for YouTube sources), `TEST_DATABASE_URL`, `DEMO_BASELINE_EMAIL`, `PORT`.
The README still mentions OpenAI and `OPENAI_API_KEY`, but categorization now uses Groq (`src/utils/categorizer.ts`).

Frontend: `VITE_API_URL` is used only in dev. Production builds call `/api`, which `render.yaml` (Render static site) and `Frontend/vercel.json` (old Vercel site) rewrite to the Render-hosted backend (same-origin, so the cookies work).

## Backend architecture

- `server.ts` boots `createApp()` from `app.ts` and starts the node-cron jobs in `cron.ts` (feed refresh every 15 minutes, demo-session cleanup hourly). Cron is skipped when `NODE_ENV=test`. In test mode `config/db.ts` connects to `TEST_DATABASE_URL`.
- Layers: `routes/index.ts` (all routes in one file) → `controllers/` → `models/` (raw SQL via `query()` from `config/db.ts`). The schema is in `db/createSchema.ts`. Migrations are standalone scripts in `scripts/` and `db/migrations/`, with no migration framework.
- Auth: every `/users/:userId/*` route goes through `verifyDemoSessionOrJWT`. A Bearer JWT is used if present, otherwise the `demo_session` cookie. Controllers must take the user from `req.user.userId`, not the `:userId` URL param. `req.demoMode` marks guest requests, which get extra limits (source-add rate limit, per-source item caps).
- Demo mode: `POST /demo/session` clones the baseline user's sources and folders into a throwaway guest user (`services/demo-session.service.ts`). Guests expire after 24h and are deleted by the cleanup cron.
- Ingestion pipeline (`services/source.service.ts` `processSource`, building on `services/feed-ingestion/`):
  `classifySourceUrl` (reddit/youtube/direct-feed/podcast-page/website) → `resolveFeedUrl` → dedupe (`feed-url-dedupe`) → `parseFeed` → `inferFeedType` (rss vs podcast) → `normalizeItems` → `addItem` + `addUserItemMetadata` → fire-and-forget `enqueueCategorization`.
  Sources are shared across users (`source` + `user_source` join), and per-user read/save state lives in `user_item_metadata`.
  The first import is capped by `config/ingestion-limits.ts` (30 RSS items, 80 podcast episodes). The cron refresh uses its own normalizer without that cap, so don't reuse `normalizeItems` there.
  YouTube goes through the YouTube Data API (`youtube-data.service.ts`, with in-memory caches) and not through RSS.
- Integration tests mock `utils/categorizer` in `test/setup.ts`, except `categorization-queue.test.ts`, which runs the real one with only `fetch` stubbed. Helpers are in `test/helpers/` (`test-db.ts`, `fixtures.ts`).

## Frontend architecture

- `src/auth.ts` manages the access token (localStorage) and demo-mode state (sessionStorage). `src/lib/api-client.ts` is the axios instance: it adds the Bearer token, retries once on 401/403 via `/refresh`, and skips both in demo mode.
- `app.tsx` defines routes behind `RequireAuth`, which also validates demo sessions. Pages are in `src/pages`, and the sidebar (sources, folders, add-source dialogs) is in `src/components/sidebar`.
- The `@/` alias points to `src/`.
