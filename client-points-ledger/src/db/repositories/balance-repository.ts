import { eq } from 'drizzle-orm';
import type { BalanceRepository } from '../../ledger/ledger.js';
import type { DbExecutor } from '../executor.js';
import { clientPointBalances } from '../schema/index.js';

export function createBalanceRepository(db: DbExecutor): BalanceRepository {
  async function read(clientId: string, lock: boolean): Promise<number | null> {
    const query = db
      .select({ balance: clientPointBalances.balance })
      .from(clientPointBalances)
      .where(eq(clientPointBalances.clientId, clientId));
    const [row] = await (lock ? query.for('update') : query);
    return row?.balance ?? null;
  }

  return {
    async create(clientId) {
      await db.insert(clientPointBalances).values({ clientId }).onConflictDoNothing();
    },
    get: (clientId) => read(clientId, false),
    lockForUpdate: (clientId) => read(clientId, true),
    async set(clientId, balance) {
      await db
        .update(clientPointBalances)
        .set({ balance })
        .where(eq(clientPointBalances.clientId, clientId));
    },
    async allClientIds() {
      const rows = await db
        .select({ clientId: clientPointBalances.clientId })
        .from(clientPointBalances)
        .orderBy(clientPointBalances.clientId);
      return rows.map((r) => r.clientId);
    },
  };
}
