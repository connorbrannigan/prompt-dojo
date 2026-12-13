import { eq } from 'drizzle-orm';
import type { BalanceRepository } from '../../ledger/ledger.js';
import type { DbExecutor } from '../executor.js';
import { clientPointBalances } from '../schema/index.js';

export function createBalanceRepository(db: DbExecutor): BalanceRepository {
  const byClient = (clientId: string) =>
    db
      .select({ balance: clientPointBalances.balance, updatedAt: clientPointBalances.updatedAt })
      .from(clientPointBalances)
      .where(eq(clientPointBalances.clientId, clientId));

  return {
    async create(clientId) {
      await db.insert(clientPointBalances).values({ clientId }).onConflictDoNothing();
    },
    async get(clientId) {
      const [row] = await byClient(clientId);
      return row ?? null;
    },
    async lockForUpdate(clientId) {
      const [row] = await byClient(clientId).for('update');
      return row?.balance ?? null;
    },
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
