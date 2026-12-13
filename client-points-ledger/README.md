# client-points-ledger

A TypeScript REST API backed by Postgres that stores basic client demographic info (PII) and a client points ledger.

## Challenge

> A TS REST API backed by Postgres that will store basic client demographic info (PII) and a client points ledger. Data models will be defined later during feature implementation.
>
> Scaffold:
>
> - package.json and tsconfig.json (strict mode, ESM, current Node LTS)
> - Framework: Fastify; DB layer: Drizzle with migrations
> - Dev tooling: tsx for local dev, Vitest, ESLint + Prettier, nodemon
> - A minimal app entrypoint with a `GET /health` endpoint that verifies DB connectivity (appropriate HTTP response code)
> - Structured logging with Pino, configured to redact PII and secrets (never log them, even hashed); pino-pretty for local dev only (`NODE_ENV=development`)
> - `.env.example` (no real secrets), `.gitignore`, and config loaded and validated from `.env`
> - `docker-compose.yml` with a single Postgres service, ports `5433:5432`, a named volume and a health check
> - README covering setup, running Postgres, running the app, running migrations and tests, kept up to date as the project evolves
>
> Follow SOLID principles; keep config, DB access and HTTP layers separate.

Client PII fields (for when the model is added): `firstname`, `lastname`, `email`, `passhash`.

## Requirements

- Node.js 26 (current LTS). Run `nvm use` to read the version from `.nvmrc`.
- Docker with Compose v2

## Setup

```sh
nvm use
npm install
cp .env.example .env   # local placeholder values; never commit .env
```

The app reads all configuration from environment variables (see `.env.example`). They are validated at startup, and the app exits with a message naming any invalid keys; it never prints their values.

| Variable            | Required | Default     | Notes                                                     |
| ------------------- | -------- | ----------- | --------------------------------------------------------- |
| `NODE_ENV`          | yes      |             | `development` \| `test` \| `production`                   |
| `HOST`              | no       | `127.0.0.1` |                                                           |
| `PORT`              | no       | `3000`      |                                                           |
| `LOG_LEVEL`         | no       | `info`      | Pino level, or `silent`                                   |
| `DATABASE_URL`      | yes      |             | `postgres://` URL                                         |
| `TEST_DATABASE_URL` | tests    |             | Integration tests only; database name must end in `_test` |

## Running Postgres

```sh
npm run db:up     # docker compose up -d --wait (blocks until the health check passes)
npm run db:down   # stop it; data is kept in the `pgdata` volume
docker compose down -v   # stop it and delete all data
```

Postgres listens on host port **5433**, because 5432 is often taken already. The credentials in `docker-compose.yml` are for local use only and match `.env.example`.

## Migrations

Tables are defined with Drizzle in `src/db/schema/` and re-exported from `src/db/schema/index.ts`. Migration SQL lives in `migrations/` and is committed.

```sh
npm run db:generate   # diff the schema against migrations/ and write a new migration
npm run db:migrate    # apply pending migrations to DATABASE_URL
npm run db:studio     # browse the database (Drizzle Studio)
```

`migrations/0000_init.sql` is an empty baseline migration. It exists so the migrate step works before any tables are defined.

## Running the app

```sh
npm run dev     # nodemon + tsx, restarts on changes in src/, pretty logs
npm run build   # compile to dist/
npm start       # run dist/server.js (loads .env if present)
```

```sh
curl -i localhost:3000/health
```

- `200 {"status":"ok","db":"up"}`: the database answered `select 1` within 2s.
- `503 {"status":"error","db":"down"}`: the database could not be reached. The cause is logged but never returned to the client.

## Tests

```sh
npm test                   # all tests (integration tests need Postgres running)
npm run test:unit          # no database needed
npm run test:integration   # needs `npm run db:up`
npm run test:watch
```

Integration tests always run against a **separate database**, set by `TEST_DATABASE_URL`. Before any test runs, the global setup (`test/integration/global-setup.ts`):

1. refuses to run unless the database name ends in `_test` and differs from `DATABASE_URL`;
2. creates the database if it does not exist;
3. applies all migrations to it.

## Code quality

```sh
npm run typecheck
npm run lint          # ESLint, typescript-eslint strict type-checked rules
npm run format        # Prettier (format:check for CI)
```

## Project layout

```
src/
├── server.ts               # composition root: wires config, logger, DB and HTTP; graceful shutdown
├── config/config.ts        # env validation (zod) → frozen, typed Config
├── logging/
│   ├── logger.ts           # Pino options: redaction, request/response allow-lists, pretty in dev
│   └── error-serializer.ts # allow-list error serializer (keeps query params and row values out of logs)
├── db/
│   ├── client.ts           # pg Pool + Drizzle client
│   ├── health-check.ts     # DB ping with timeout
│   └── schema/             # Drizzle tables (none yet)
└── http/
    ├── app.ts              # buildApp(deps): Fastify app factory, all dependencies injected
    └── routes/health.ts    # GET /health; defines the HealthCheck interface it depends on
test/
├── unit/                   # no I/O; fakes injected into buildApp
└── integration/            # real Postgres, dedicated *_test database
migrations/                 # generated SQL migrations (committed)
```

Each layer has one job. `http/` defines the small interface it needs (`HealthCheck`). `db/` meets that interface without importing anything from `http/`. Only `server.ts` knows about the concrete implementations.

## Notes

### Logging and PII

PII and secrets must never reach the logs, in any form, hashed or not. Three controls enforce this:

1. **Allow-list serializers (the main control).**
   - Requests are logged as method and path only: no headers, query string, IP or body.
   - Responses are logged as the status code only.
   - Errors keep only safe fields. For query errors that means the SQL text, but not the bound params, message or stack. For Postgres errors it means the code, table, column and constraint, but not `detail`, which contains row values.
2. **Redaction (the backstop).** Pino `redact` replaces known sensitive keys with `[REDACTED]`, at the top level and up to two levels deep. The covered keys are `firstname`/`lastname`/`email`/`passhash` (camelCase and snake_case too), passwords, tokens, secrets, auth and cookie headers, and DB URLs. When you add a new sensitive field, add it to `SENSITIVE_KEYS` in `src/logging/logger.ts`.
3. **Never log request or response bodies.**

`pino-pretty` is a dev dependency and only loads when `NODE_ENV=development`. Every other environment writes JSON lines to stdout.

### Decisions

- TypeScript is pinned to 6.0.x because typescript-eslint does not support TypeScript 7 yet.
- `pg` (node-postgres) is the driver. The pool has a 5s connection timeout and an idle-connection error handler; without the handler, a DB restart would crash the process.
- `.env` is loaded with Node's built-in `--env-file-if-exists`, so there is no dotenv dependency.
