# Relay

A professional network for every profession, in English and Arabic: proof of real work, a feed you control, consent-based messaging and scam-free hiring.

Plan: see the project's plan document. This repository holds the product code.

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | Next.js 16 website (public pages and the signed-in app) |
| `apps/api` | Fastify API under `/v1`, used by web and mobile |
| `apps/worker` | BullMQ background jobs |
| `packages/db` | Drizzle schema and migrations for PostgreSQL |
| `packages/contracts` | Request and response schemas shared by every app |
| `packages/domain` | Business rules, such as who can see what |
| `infra` | Local services with Docker Compose |

## Run it locally

```sh
corepack enable
pnpm install
docker compose -f infra/docker-compose.yml up -d
cp .env.example .env
pnpm db:migrate
pnpm seed
pnpm dev
```

Web: http://localhost:3000 · API: http://localhost:4000/v1/health

`pnpm seed` adds three invented members. Their email addresses and shared password are in `apps/api/src/seed.ts`.

If Windows says an Application Control policy blocked Next.js, keep that protection on and use the slower Webpack mode: `pnpm --filter @relay/web dev --webpack`.

## Checks

`pnpm typecheck`, `pnpm lint`, `pnpm test` (API tests run when `DATABASE_URL` is set). CI runs all of them, plus the web build and the browser tests, on every pull request.

`pnpm e2e` runs the browser and accessibility tests against a running, seeded app (`pnpm --filter @relay/web exec playwright install chromium` once first).
