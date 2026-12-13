import { and, desc, eq, sql } from 'drizzle-orm';
import {
  IdempotencyConflictError,
  EntryAlreadyReversedError,
  InvalidCursorError,
} from '../../ledger/errors.js';
import type { LedgerEntry, PointsLedgerRepository } from '../../ledger/ledger.js';
import type { DbExecutor } from '../executor.js';
import { isUniqueViolation } from '../pg-errors.js';
import {
  LEDGER_IDEMPOTENCY_UNIQUE,
  LEDGER_REVERSAL_UNIQUE,
  pointsLedgerEntries as e,
} from '../schema/index.js';

// Cursor = position of the last entry on a page: created_at as integer microseconds (a JS Date only
// has milliseconds, which would skip or repeat entries) plus id as the tie-breaker.
type CursorKey = { us: string; id: string };
const createdAtMicros = sql<string>`(extract(epoch from ${e.createdAt}) * 1000000)::bigint::text`;

function encodeCursor(key: CursorKey): string {
  return Buffer.from(JSON.stringify(key)).toString('base64url');
}

function decodeCursor(cursor: string): CursorKey {
  try {
    const key = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as Partial<CursorKey>;
    if (
      typeof key.us === 'string' &&
      /^\d{1,20}$/.test(key.us) &&
      typeof key.id === 'string' &&
      /^[0-9a-f-]{36}$/.test(key.id)
    ) {
      return { us: key.us, id: key.id };
    }
  } catch {
    // fall through
  }
  throw new InvalidCursorError();
}

export function createLedgerEntryRepository(db: DbExecutor): PointsLedgerRepository {
  async function findOne(where: ReturnType<typeof and>): Promise<LedgerEntry | null> {
    const [row] = await db.select().from(e).where(where).limit(1);
    return row ?? null;
  }

  return {
    async insert(entry) {
      try {
        const [row] = await db.insert(e).values(entry).returning();
        if (!row) throw new Error('insert into points_ledger_entries returned no row');
        return row;
      } catch (err) {
        // Backstops: the service checks both first, under the balance lock.
        if (isUniqueViolation(err, LEDGER_IDEMPOTENCY_UNIQUE)) throw new IdempotencyConflictError();
        if (isUniqueViolation(err, LEDGER_REVERSAL_UNIQUE)) throw new EntryAlreadyReversedError();
        throw err;
      }
    },

    findById: (clientId, id) => findOne(and(eq(e.clientId, clientId), eq(e.id, id))),

    findByIdempotencyKey: (clientId, key) =>
      findOne(and(eq(e.clientId, clientId), eq(e.idempotencyKey, key))),

    findReversalOf: (clientId, entryId) =>
      findOne(and(eq(e.clientId, clientId), eq(e.reverseEntryId, entryId))),

    async listPage(clientId, limit, cursor) {
      const after = cursor === null ? undefined : decodeCursor(cursor);
      const rows = await db
        .select({ entry: e, us: createdAtMicros })
        .from(e)
        .where(
          and(
            eq(e.clientId, clientId),
            after &&
              sql`(${e.createdAt}, ${e.id}) < ('epoch'::timestamptz + ${after.us}::bigint * interval '1 microsecond', ${after.id}::uuid)`,
          ),
        )
        .orderBy(desc(e.createdAt), desc(e.id))
        .limit(limit + 1); // one extra row tells us whether another page exists

      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        entries: page.map((r) => r.entry),
        nextCursor:
          rows.length > limit && last ? encodeCursor({ us: last.us, id: last.entry.id }) : null,
      };
    },

    async totals(clientId) {
      const result = await db.execute<{
        entry_count: string;
        entry_sum: string;
        latest_balance_after: string | null;
        running_mismatches: string;
      }>(sql`
        with ordered as (
          select amount, balance_after,
                 sum(amount) over (order by created_at, id) as running_total,
                 row_number() over (order by created_at desc, id desc) as recency
          from ${e} where ${e.clientId} = ${clientId}
        )
        select count(*)::text as entry_count,
               coalesce(sum(amount), 0)::text as entry_sum,
               (max(balance_after) filter (where recency = 1))::text as latest_balance_after,
               count(*) filter (where balance_after <> running_total)::text as running_mismatches
        from ordered`);
      const row = result.rows[0];
      if (!row) throw new Error('ledger totals query returned no row');
      return {
        entryCount: Number(row.entry_count),
        entrySum: Number(row.entry_sum),
        latestBalanceAfter:
          row.latest_balance_after === null ? null : Number(row.latest_balance_after),
        runningBalanceMismatches: Number(row.running_mismatches),
      };
    },
  };
}
