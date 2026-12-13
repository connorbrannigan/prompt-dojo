import { eq, sql } from 'drizzle-orm';
import type { Client, ClientRepository } from '../../clients/client.js';
import type { Email } from '../../clients/email.js';
import { EmailAlreadyExistsError } from '../../clients/errors.js';
import type { DbExecutor } from '../executor.js';
import { isUniqueViolation } from '../pg-errors.js';
import { CLIENTS_EMAIL_UNIQUE, clients } from '../schema/index.js';

// Explicit column list: clients has no secrets today, but this keeps the returned shape fixed.
const clientColumns = {
  id: clients.id,
  email: clients.email,
  createdAt: clients.createdAt,
  updatedAt: clients.updatedAt,
};

export function createClientRepository(db: DbExecutor): ClientRepository {
  async function findOne(where: ReturnType<typeof eq>): Promise<Client | null> {
    const [row] = await db.select(clientColumns).from(clients).where(where).limit(1);
    return row ?? null;
  }

  return {
    async create(email: Email): Promise<Client> {
      try {
        const [row] = await db.insert(clients).values({ email }).returning(clientColumns);
        if (!row) throw new Error('insert into clients returned no row');
        return row;
      } catch (err) {
        if (isUniqueViolation(err, CLIENTS_EMAIL_UNIQUE)) throw new EmailAlreadyExistsError();
        throw err;
      }
    },

    findById: (id) => findOne(eq(clients.id, id)),

    // Matches the lower(email) index expression so Postgres can use it.
    findByEmail: (email) => findOne(eq(sql`lower(${clients.email})`, email)),
  };
}
