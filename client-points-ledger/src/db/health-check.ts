import { sql } from 'drizzle-orm';
import type { Database } from './client.js';

/** Resolves when the database answers a trivial query within timeoutMs; rejects otherwise. */
export function createDatabaseHealthCheck(db: Database, timeoutMs = 2_000) {
  return {
    async ping(): Promise<void> {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Database ping timed out after ${String(timeoutMs)}ms`));
        }, timeoutMs);
      });
      try {
        await Promise.race([db.execute(sql`select 1`), timeout]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
