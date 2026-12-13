import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { createDatabase } from '../../src/db/client.js';
import { createDatabaseHealthCheck } from '../../src/db/health-check.js';
import { buildApp } from '../../src/http/app.js';
import { createLogger } from '../../src/logging/logger.js';

const logger = createLogger({ nodeEnv: 'test', logLevel: 'silent' });
const testDatabaseUrl = inject('testDatabaseUrl');
const ignorePoolError = () => undefined;
const database = createDatabase(testDatabaseUrl, ignorePoolError);

afterAll(() => database.close());

describe('database (integration)', () => {
  it('is connected to the dedicated test database', async () => {
    const { rows } = await database.db.execute<{ name: string }>(
      sql`select current_database() as name`,
    );
    expect(rows[0]?.name).toMatch(/_test$/);
    expect(rows[0]?.name).toBe(new URL(testDatabaseUrl).pathname.slice(1));
  });
});

describe('GET /health (integration)', () => {
  it('returns 200 against the real test database', async () => {
    const app = await buildApp({ logger, healthCheck: createDatabaseHealthCheck(database.db) });
    const res = await app.inject({ method: 'GET', url: '/health' });
    await app.close();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', db: 'up' });
  });

  it('returns 503 when the database is unreachable', async () => {
    const unreachable = createDatabase(
      'postgres://nobody:nothing@127.0.0.1:1/unreachable_test',
      ignorePoolError,
    );
    const app = await buildApp({ logger, healthCheck: createDatabaseHealthCheck(unreachable.db) });
    const res = await app.inject({ method: 'GET', url: '/health' });
    await app.close();
    await unreachable.close();
    expect(res.statusCode).toBe(503);
  });
});
