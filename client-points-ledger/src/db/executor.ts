import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import type * as schema from './schema/index.js';

/** A database or an open transaction: repositories work the same on either. */
export type DbExecutor = PgDatabase<NodePgQueryResultHKT, typeof schema>;
