import { eq } from 'drizzle-orm';
import type { CredentialRepository } from '../../clients/client.js';
import type { DbExecutor } from '../executor.js';
import { clientCredentials } from '../schema/index.js';

export function createCredentialRepository(db: DbExecutor): CredentialRepository {
  return {
    async setPasswordHash(clientId, passwordHash) {
      await db
        .insert(clientCredentials)
        .values({ clientId, passwordHash })
        .onConflictDoUpdate({
          target: clientCredentials.clientId,
          set: { passwordHash, updatedAt: new Date() },
        });
    },

    async getPasswordHash(clientId) {
      const [row] = await db
        .select({ passwordHash: clientCredentials.passwordHash })
        .from(clientCredentials)
        .where(eq(clientCredentials.clientId, clientId))
        .limit(1);
      return row?.passwordHash ?? null;
    },
  };
}
