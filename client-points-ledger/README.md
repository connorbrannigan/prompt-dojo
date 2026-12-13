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

Then set `JWT_SECRET` in `.env`; the app will not start without it. To generate a 32-character secret:

```sh
node -e "console.log(require('node:crypto').randomBytes(24).toString('base64url'))"
```

The app reads all configuration from environment variables (see `.env.example`). They are validated at startup, and the app exits with a message naming any invalid keys; it never prints their values.

| Variable                  | Required | Default     | Notes                                                                                  |
| ------------------------- | -------- | ----------- | -------------------------------------------------------------------------------------- |
| `NODE_ENV`                | yes      |             | `development` \| `test` \| `production`                                                |
| `HOST`                    | no       | `127.0.0.1` |                                                                                        |
| `PORT`                    | no       | `3000`      |                                                                                        |
| `LOG_LEVEL`               | no       | `info`      | Pino level, or `silent`                                                                |
| `DATABASE_URL`            | yes      |             | `postgres://` URL                                                                      |
| `TEST_DATABASE_URL`       | tests    |             | Integration tests only; database name must end in `_test`                              |
| `JWT_SECRET`              | yes      |             | HS256 signing secret, at least 32 characters                                           |
| `JWT_TTL_SECONDS`         | no       | `900`       | Access token lifetime, 60–86400; a blank value is logged                               |
| `ENABLE_DEV_ROUTES`       | no       | `false`     | `true` enables `/dev/token` and `/dev/documentation`; only allowed in development/test |
| `LEDGER_MAX_ENTRY_POINTS` | no       | `1000000`   | Largest amount one ledger entry may move                                               |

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

Migration `0002_points_ledger.sql` ends with hand-written SQL that drizzle-kit cannot generate: the append-only trigger, and a backfill of zero balances for clients that already exist. If you regenerate migrations, keep that part.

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

## Errors

Every error response, on every route, has the same shape. There are no stack traces, SQL or internal messages; 5xx details are only logged.

```json
{ "error": { "code": "NOT_FOUND", "message": "Ledger entry not found" } }
```

| Code                     | Status | When                                                             |
| ------------------------ | ------ | ---------------------------------------------------------------- |
| `BAD_REQUEST`            | 400    | Malformed body, query or JSON                                    |
| `INVALID_CURSOR`         | 400    | A history cursor the server did not issue                        |
| `UNAUTHORIZED`           | 401    | Missing, invalid or expired token                                |
| `INVALID_CREDENTIALS`    | 401    | Login with a wrong email or password                             |
| `NOT_FOUND`              | 404    | Unknown route, or a resource that does not exist or is not yours |
| `PAYLOAD_TOO_LARGE`      | 413    | Body over the route's limit                                      |
| `UNSUPPORTED_MEDIA_TYPE` | 415    | Body in a content type the server does not parse                 |
| `RATE_LIMITED`           | 429    | Too many requests; see the `Retry-After` header                  |
| `INTERNAL_ERROR`         | 500    | Anything unexpected                                              |

Domain errors are mapped to a status and code in one table (`DOMAIN_ERRORS` in `src/http/errors.ts`). `GET /health` keeps its own `{ status, db }` body because it reports status, not an error.

## Authentication

Clients log in with email and password and get a short-lived JWT access token. Protected routes take it as `Authorization: Bearer <token>`, and a client can only ever reach its own data.

| Route                    | Auth   | Responses                                                                                                |
| ------------------------ | ------ | -------------------------------------------------------------------------------------------------------- |
| `POST /auth/login`       | none   | `200 { accessToken, expiresIn }`, `400` malformed body, `401` wrong credentials, `429` too many attempts |
| `GET /me`                | Bearer | `200 { id, email, createdAt }`, `401`, `404` client deleted                                              |
| `GET /clients/:clientId` | Bearer | Same as `/me`, but `:clientId` must be your own id; anything else is `404`                               |
| `POST /dev/token`        | none   | Dev only: `200 { accessToken, expiresIn }`, `400`, `404` unknown client                                  |

- **Login** returns the same generic `401 INVALID_CREDENTIALS` (`Invalid email or password`) whether the email is unknown or the password is wrong.
- **Rate limits on login**, counting every attempt: **10 per minute per IP**, and **5 per 15 minutes per email** (any case, from any IP). Over the limit returns `429` with `Retry-After`.
- **Missing token:** `401` with `WWW-Authenticate: Bearer realm="client-points-ledger"`. **Invalid or expired token:** `401` with `..., error="invalid_token"` (RFC 6750).
- **Ownership:** every route under `/clients/:clientId` is owner-only. Someone else's id, or a malformed one, returns `404`, so responses never reveal whether another client exists. Handlers read the client id from the token, never from the URL.
- **Tokens:** HS256 JWTs signed with `JWT_SECRET`, with `sub` (client id), `iss`, `aud`, `iat` and `exp`. Verification accepts only HS256 and checks issuer and audience, with 5s clock tolerance. There are no refresh tokens yet; log in again after `expiresIn` seconds.

### Example: login → /me

There is no sign-up route yet, so create a client with the dev script first:

```sh
npm run client:create -- ada@example.com 'Correct-Horse-9'

TOKEN=$(curl -s -X POST localhost:3000/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","password":"Correct-Horse-9"}' \
  | node -pe 'JSON.parse(require("fs").readFileSync(0)).accessToken')

curl -s localhost:3000/me -H "authorization: Bearer $TOKEN"
# {"id":"7884fe1b-...","email":"ada@example.com","createdAt":"2026-12-13T21:01:51.469Z"}
```

### Dev routes

Two dev-only routes:

- `POST /dev/token` issues a token for any existing client **without a password**, for local testing.
- `GET /dev/documentation` serves the generated **OpenAPI 3 spec** (JSON) for every route, built by `@fastify/swagger` from the route schemas.

They are only registered when **both** of these hold; otherwise they return `404`:

- `ENABLE_DEV_ROUTES=true`
- `NODE_ENV=development` or `NODE_ENV=test`

With `ENABLE_DEV_ROUTES=true` and `NODE_ENV=production`, the app refuses to start. When dev routes are enabled, a warning is logged at startup.

```sh
curl -s -X POST localhost:3000/dev/token \
  -H 'content-type: application/json' \
  -d '{"clientId":"<client uuid>"}'
# {"accessToken":"eyJ...","expiresIn":900}

curl -s localhost:3000/dev/documentation > openapi.json   # import into any OpenAPI viewer
```

## Points ledger

Each client has an **append-only ledger** of point movements (`points_ledger_entries`) and a **balance** (`client_point_balances`) that always equals the sum of the ledger. Writes go through `LedgerService` (and the scripts below); over HTTP, clients can only **read** their own ledger.

### Read routes

All require a Bearer token and only ever return the token holder's data. They share one rate limit of **60 requests per minute per client**.

| Route                                 | Response                                                             |
| ------------------------------------- | -------------------------------------------------------------------- |
| `GET /me/points`                      | `{ balance, updatedAt }`                                             |
| `GET /me/points/entries?limit&cursor` | `{ entries: [entry, ...], nextCursor }`, newest first                |
| `GET /me/points/entries/:entryId`     | `entry`; another client's entry or a malformed id is `404 NOT_FOUND` |

An `entry` is exactly `{ id, type, amount, balanceAfter, reason, reversedEntryId, createdAt }`. Idempotency keys are never returned: response schemas are allow-lists (`additionalProperties: false`) and handlers map fields explicitly.

- `limit` is 1–100 (default 20). Pass `nextCursor` back as `cursor` for the next, older page; `null` means there are no more. A cursor the server did not issue returns `400 INVALID_CURSOR`.
- Points are JSON **integers**. Handlers check `Number.isSafeInteger` before responding and return `500` rather than an imprecise number.
- `amount` is signed (`+` adds points, `-` removes them); `reversedEntryId` is set only on `reversal` entries.

```sh
npm run db:seed   # sample clients with ledger history (password Correct-Horse-9)

TOKEN=$(curl -s -X POST localhost:3000/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"grace@example.com","password":"Correct-Horse-9"}' \
  | node -pe 'JSON.parse(require("fs").readFileSync(0)).accessToken')

curl -s localhost:3000/me/points -H "authorization: Bearer $TOKEN"
# {"balance":900,"updatedAt":"2026-12-13T22:08:12.456Z"}

curl -s 'localhost:3000/me/points/entries?limit=2' -H "authorization: Bearer $TOKEN"
# {"entries":[{"id":"e97244a1-...","type":"adjust","amount":-100,"balanceAfter":900,"reason":"Correction",
#   "reversedEntryId":null,"createdAt":"..."}, {...}],"nextCursor":"eyJ1cyI6..."}

curl -s "localhost:3000/me/points/entries?limit=2&cursor=<nextCursor>" -H "authorization: Bearer $TOKEN"
# {"entries":[...older entries...],"nextCursor":null}

curl -s localhost:3000/me/points/entries/<entryId> -H "authorization: Bearer $TOKEN"
# {"id":"<entryId>","type":"adjust","amount":-100,"balanceAfter":900,...}
```

### Entry types and sign rules

Callers always pass a **positive whole number**; the service applies the sign. `amount` is stored signed.

| Type       | Method                                                    | Stored `amount`    | Notes                                                                |
| ---------- | --------------------------------------------------------- | ------------------ | -------------------------------------------------------------------- |
| `earn`     | `earn(clientId, { amount, idempotencyKey })`              | `> 0`              |                                                                      |
| `redeem`   | `redeem(...)`                                             | `< 0`              | Rejected (`InsufficientPointsError`) if the balance would go below 0 |
| `adjust`   | `adjust(..., { direction: 'credit' \| 'debit', reason })` | `> 0` or `< 0`     | Manual correction; **reason required**; a debit cannot go below 0    |
| `reversal` | `reverse(..., { entryId })`                               | minus the original | Full reversal of an earn/redeem/adjust; see below                    |

- **Whole points only:** amounts must be safe integers from 1 to `LEDGER_MAX_ENTRY_POINTS`, else `InvalidAmountError`.
- **Balance never negative:** enforced by the service and by `CHECK (balance >= 0)` / `CHECK (balance_after >= 0)`.
- **Reversals:**
  - reverse an entry **once** (`EntryAlreadyReversedError`), only the **same client's** entry (`EntryNotFoundError`), and never a reversal (`CannotReverseReversalError`; use an adjustment);
  - if removing the full amount would make the balance negative (the points were already spent), the reversal removes only what is left, the balance ends at 0, and `reverse()` returns a warning: `{ code: 'REVERSAL_CLAMPED', shortfall }`. When the balance is already 0, the reversal is recorded with amount 0. This keeps `SUM(amount) = balance` true.
- **Reason** is optional (required for `adjust`), at most 200 characters, and must not contain anything that looks like an email address (`InvalidReasonError`). Reasons must never contain PII.
- **History:** `getHistory(clientId, { limit, cursor })` returns entries newest first with an opaque `nextCursor` (keyset pagination on `(created_at, id)`); `limit` is 1–100, default 20.

### Guarantees

- **Append-only:** a database trigger rejects every `UPDATE` and `DELETE` on `points_ledger_entries`. Corrections are new entries (`adjust` or `reversal`). A client with ledger history cannot be deleted (`ON DELETE RESTRICT`).
  - **Known gap:** `TRUNCATE` bypasses row triggers and is not blocked (the integration tests rely on it for cleanup).
- **Transactional writes:** every write runs in one transaction that first locks the client's balance row (`SELECT … FOR UPDATE`), then checks, inserts the entry with its `balance_after`, and updates the balance. Concurrent writes for a client queue on that lock, so the balance can never be double-spent.
- **Idempotent writes:** every write needs an `idempotencyKey` (1–128 printable ASCII characters, unique per client). Repeating a request with the same key and the **same** payload returns the original entry (and, for reversals, the same warning) without writing. The same key with a **different** payload throws `IdempotencyConflictError`.
- **Ordering:** `created_at` defaults to `clock_timestamp()` (not `now()`), taken after the lock, so entry order always matches `balance_after` order.
- **Typed errors:** the service throws domain errors (`InsufficientPointsError`, `IdempotencyConflictError`, `ClientNotFoundError`, ...), never raw Postgres errors.
- **Every client has a balance row:** `createClient` inserts it (balance 0) in the same transaction as the client.

### Reconcile

`reconcile(clientId)` checks that `SUM(amount)` equals the balance, that the latest entry's `balance_after` equals the balance, and that every entry's `balance_after` equals the running total up to it.

```sh
npm run ledger:reconcile -- <clientId>   # one client
npm run ledger:reconcile -- --all        # every client
```

Prints one JSON report per client (`ok`, `balance`, `entrySum`, `latestBalanceAfter`, `runningBalanceMismatches`, `issues`) and exits **1** if any client does not reconcile.

### Seed data

```sh
npm run db:seed
```

Creates four clients (`ada`, `grace`, `alan`, `katherine` `@example.com`, password `Correct-Horse-9`) with a mix of earns, redeems, adjustments and reversals; alan's history includes a clamped reversal. It reuses existing clients and fixed idempotency keys, so running it again changes nothing. **It refuses to run when `NODE_ENV=production`** (checked before connecting to any database).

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
├── clients/                # client domain: no Drizzle, pg or argon2 imports
│   ├── client.ts           # Client type + ports: ClientRepository, CredentialRepository, PasswordHasher, TransactionRunner
│   ├── client-service.ts   # createClient, verifyCredentials, changePassword
│   ├── email.ts            # parseEmail(): the one place emails are trimmed, lowercased and validated
│   ├── password-policy.ts  # assertPasswordPolicy()
│   └── errors.ts           # domain errors (InvalidEmail, EmailAlreadyExists, ClientNotFound, PasswordPolicy)
├── security/
│   └── argon2-password-hasher.ts  # PasswordHasher using argon2id
├── logging/
│   ├── logger.ts           # Pino options: redaction, request/response allow-lists, pretty in dev
│   └── error-serializer.ts # allow-list error serializer (keeps query params and row values out of logs)
├── db/
│   ├── client.ts           # pg Pool + Drizzle client
│   ├── health-check.ts     # DB ping with timeout
│   ├── executor.ts         # DbExecutor: a database or an open transaction
│   ├── pg-errors.ts        # recognises Postgres unique violations through Drizzle's error wrapping
│   ├── repositories/       # Drizzle implementations of the client and ledger ports + transaction runner
│   └── schema/             # Drizzle tables
├── services.ts             # createServices(): wires ClientService + LedgerService to Postgres (server and scripts)
├── shared/                 # DomainError base, generic TransactionRunner
├── ledger/                 # points ledger domain: no Drizzle or pg imports
│   ├── ledger.ts           # LedgerEntry type + ports: PointsLedgerRepository, BalanceRepository
│   ├── ledger-service.ts   # earn, redeem, adjust, reverse, getBalance, getHistory, reconcile
│   ├── rules.ts            # amount, idempotency key, reason (no emails), page size
│   └── errors.ts           # ledger domain errors
├── auth/
│   └── token-service.ts    # TokenService interface + JwtTokenService (jose, HS256)
└── http/
    ├── app.ts              # buildApp(deps): Fastify app factory, all dependencies injected
    ├── errors.ts           # { error: { code, message } }, domain-error → HTTP table, global/404 handlers
    ├── rate-limit.ts       # enforce(): createRateLimit counter → 429 + Retry-After
    ├── plugins/authenticate.ts  # Bearer token → request.client; 401 + WWW-Authenticate
    └── routes/
        ├── health.ts       # GET /health; defines the HealthCheck interface it depends on
        ├── auth.ts         # POST /auth/login, rate limits
        ├── clients.ts      # GET /me, GET /clients/:clientId (owner-only scope)
        ├── points.ts       # GET /me/points, /me/points/entries, /me/points/entries/:entryId (read-only)
        ├── dev.ts          # POST /dev/token (registered only when dev routes are enabled)
        └── docs.ts         # GET /dev/documentation: OpenAPI spec (dev routes only)
scripts/
├── create-client.ts        # dev helper: npm run client:create -- <email> <password>
├── seed.ts                 # npm run db:seed (refuses in production)
└── reconcile-ledger.ts     # npm run ledger:reconcile -- <clientId> | --all
test/
├── support/app.ts          # buildTestApp(): buildApp with fakes, overridable per test
├── unit/                   # no I/O (except one startup test that spawns the server); in-memory fakes
└── integration/            # real Postgres, dedicated *_test database; files run one at a time
migrations/                 # generated SQL migrations (committed)
```

## Data model

| Table                   | Columns                                                                                                                                                                                      | Notes                                                                                                                                                                                                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clients`               | `id` uuid PK (`gen_random_uuid()`), `email` text, `created_at`, `updated_at`                                                                                                                 | Unique index on `lower(email)`                                                                                                                                                                                                                                             |
| `client_credentials`    | `client_id` uuid PK + FK → `clients.id` (cascade delete), `password_hash` text, `created_at`, `updated_at`                                                                                   | One row per client; argon2id hash only                                                                                                                                                                                                                                     |
| `points_ledger_entries` | `id` uuid PK, `client_id` FK (restrict), `entry_type`, `amount` bigint (signed), `balance_after` bigint, `reverse_entry_id`, `idempotency_key`, `reason`, `created_at` (`clock_timestamp()`) | Append-only (trigger). `UNIQUE (client_id, idempotency_key)`; index `(client_id, created_at DESC, id DESC)`; `reverse_entry_id` → same client's entry (composite FK), unique; CHECKs for type, sign per type, reversal target, `balance_after >= 0`, key and reason length |
| `client_point_balances` | `client_id` uuid PK + FK → `clients.id` (cascade delete), `balance` bigint default 0, `updated_at`                                                                                           | `CHECK (balance >= 0)`; locked for every ledger write                                                                                                                                                                                                                      |

Password hashes live in their own table, so no query on `clients` can return one.

Each layer has one job. `http/` defines the small interface it needs (`HealthCheck`). `db/` meets that interface without importing anything from `http/`. Only `server.ts` knows about the concrete implementations.

## Notes

### Logging and PII

PII and secrets must never reach the logs, in any form, hashed or not. Three controls enforce this:

1. **Allow-list serializers (the main control).**
   - Requests are logged as method and path only: no headers, query string, IP or body.
   - Responses are logged as the status code only.
   - Errors keep only safe fields. For query errors that means the SQL text, but not the bound params, message or stack. For Postgres errors it means the code, table, column and constraint, but not `detail`, which contains row values.
2. **Redaction (the backstop).** Pino `redact` replaces known sensitive keys with `[REDACTED]`, at the top level and up to two levels deep. The covered keys are `firstname`/`lastname`/`email`/`passhash`/`passwordHash` (camelCase and snake_case too), passwords (including `currentPassword`/`newPassword`), tokens, secrets, auth and cookie headers, DB URLs, and ledger `idempotencyKey`/`idempotency_key` and `reason` text. When you add a new sensitive field, add it to `SENSITIVE_KEYS` in `src/logging/logger.ts`.
3. **Never log request or response bodies.** Ledger entries (with their reasons and idempotency keys) are only ever in response bodies, so they never reach the logs.

`pino-pretty` is a dev dependency and only loads when `NODE_ENV=development`. Every other environment writes JSON lines to stdout.

### Decisions

- TypeScript is pinned to 6.0.x because typescript-eslint does not support TypeScript 7 yet.
- `pg` (node-postgres) is the driver. The pool has a 5s connection timeout and an idle-connection error handler; without the handler, a DB restart would crash the process.
- `.env` is loaded with Node's built-in `--env-file-if-exists`, so there is no dotenv dependency.
- **Case-insensitive email uniqueness uses a unique index on `lower(email)`, not `citext`.** `citext` is an extension (managed Postgres may need extra privileges) and Drizzle has no built-in column type for it. The expression index is plain Postgres and the intent is visible in the migration. The app also stores emails already lowercased via `parseEmail()`; the index is the safety net for writes that bypass it. `findByEmail` queries `lower(email) = $1` so the index is used.
- **Repositories only accept an `Email`**, a branded type that only `parseEmail()` can produce, so the compiler enforces normalization.
- **Duplicate emails** are detected by catching Postgres error `23505` on `clients_email_lower_unique` in the repository and throwing `EmailAlreadyExistsError`. There is no "check, then insert", which two requests could pass at once.
- **`createClient`** hashes the password before opening the transaction (so the slow hash does not hold a connection), then inserts both rows in one transaction.
- **`verifyCredentials`** returns the client or `null`. For an unknown email it still verifies against a dummy hash, so response time does not reveal which emails are registered.
- **`changePassword`** does not check the current password; that belongs to the auth layer.
- **Password policy:** 12–128 characters counted as Unicode code points, with at least one uppercase letter, one lowercase letter and one digit (Unicode-aware). Passwords are never trimmed. `PasswordPolicyError.violations` lists every failed rule.
- **Argon2:** argon2id with the `argon2` package defaults (64 MiB, 3 passes, 4 lanes). Tests use a cheaper cost. npm here blocks install scripts, but `argon2` ships prebuilt binaries, so it works without them.
- **Tokens use `jose`** behind a `TokenService` interface rather than `@fastify/jwt`, so token code does not depend on Fastify.
- **Startup without a valid `JWT_SECRET`** exits with code 1 and logs a `fatal` JSON line naming the key, never its value. If config is invalid the normal logger cannot be built, so a fixed JSON logger is used.
- **Rate limiting** uses `@fastify/rate-limit`'s `createRateLimit()` counters. Its `app.rateLimit()` hook only runs once per request, so the IP and email limits could not stack with it. Counters are in memory, per process, so they need the plugin's Redis store before running more than one instance. Client IP is the direct connection; set Fastify `trustProxy` when running behind a proxy.
- **Protected routes** are registered inside a scope with the authenticate hook, so new routes there are protected by default. The `/clients/:clientId` scope adds the ownership check for future per-client routes (e.g. points).
- **OpenAPI** comes from the same JSON schemas Fastify uses to validate and serialize, so the spec cannot drift from what the routes do. The history query's schema is generated from its zod schema (`z.toJSONSchema`), so one definition drives both the spec and the handler check. `@fastify/swagger` is only registered with the dev routes.
- **Routes registered as `''` under a prefix** (`/me/points`, `/clients/:clientId`) so there is no trailing-slash duplicate.
- **5xx responses** never include the error message; the error is logged through the allow-list serializer.
- **`updated_at`** is set by Drizzle on update (`$onUpdate`), so raw SQL updates will not change it.
