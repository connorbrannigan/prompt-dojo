import { ClientService } from './clients/client-service.js';
import type { PasswordHasher } from './clients/client.js';
import type { Database } from './db/client.js';
import { createRepositories, createTransactionRunner } from './db/repositories/index.js';
import { LedgerService } from './ledger/ledger-service.js';
import { Argon2PasswordHasher } from './security/argon2-password-hasher.js';

export type Services = Readonly<{ clients: ClientService; ledger: LedgerService }>;

/** Wires the domain services to Postgres. Shared by the server and the scripts. */
export function createServices(
  db: Database,
  {
    ledgerMaxEntryPoints,
    hasher = new Argon2PasswordHasher(),
  }: {
    ledgerMaxEntryPoints: number;
    hasher?: PasswordHasher;
  },
): Services {
  const repositories = createRepositories(db);
  const transaction = createTransactionRunner(db);
  return {
    clients: new ClientService({ repositories, transaction, hasher }),
    ledger: new LedgerService({ repositories, transaction, maxEntryPoints: ledgerMaxEntryPoints }),
  };
}
