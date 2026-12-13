import { existsSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    testDatabaseUrl: string;
  }
}

const TEST_DB_NAME = /^[a-z0-9_]+_test$/;

/** Refuses to run unless TEST_DATABASE_URL names a dedicated *_test database distinct from DATABASE_URL. */
function resolveTestDatabaseUrl(): URL {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const raw = process.env.TEST_DATABASE_URL;
  if (!raw) throw new Error('TEST_DATABASE_URL is not set (see .env.example)');

  const url = new URL(raw);
  const name = url.pathname.slice(1);
  if (!TEST_DB_NAME.test(name)) {
    throw new Error(`TEST_DATABASE_URL database name must match ${String(TEST_DB_NAME)}`);
  }
  const appUrl = process.env.DATABASE_URL;
  if (appUrl && new URL(appUrl).pathname === url.pathname && new URL(appUrl).host === url.host) {
    throw new Error('TEST_DATABASE_URL must not point at the same database as DATABASE_URL');
  }
  return url;
}

async function ensureDatabaseExists(url: URL): Promise<void> {
  const name = url.pathname.slice(1);
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.href });
  await client.connect();
  try {
    const { rowCount } = await client.query('select 1 from pg_database where datname = $1', [name]);
    // Name is validated against TEST_DB_NAME above, so quoting it as an identifier is safe.
    if (!rowCount) await client.query(`create database "${name}"`);
  } finally {
    await client.end();
  }
}

export default async function setup(project: TestProject): Promise<void> {
  const url = resolveTestDatabaseUrl();
  await ensureDatabaseExists(url);

  const pool = new pg.Pool({ connectionString: url.href });
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder: './migrations' });
  } finally {
    await pool.end();
  }
  project.provide('testDatabaseUrl', url.href);
}
