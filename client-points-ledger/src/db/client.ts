import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema/index.js';

export type Database = NodePgDatabase<typeof schema>;

export type DatabaseConnection = {
  db: Database;
  close: () => Promise<void>;
};

/** Called when an idle pooled connection fails (e.g. the DB restarts). Unhandled, pg crashes the process. */
export type PoolErrorHandler = (err: Error) => void;

export function createDatabase(
  connectionString: string,
  onPoolError: PoolErrorHandler,
): DatabaseConnection {
  // Without connectionTimeoutMillis, pg waits forever for a connection when the DB is unreachable.
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 5_000 });
  pool.on('error', onPoolError);
  return { db: drizzle({ client: pool, schema }), close: () => pool.end() };
}
