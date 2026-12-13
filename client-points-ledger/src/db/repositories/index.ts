import type { ClientRepositories } from '../../clients/client.js';
import type { LedgerRepositories } from '../../ledger/ledger.js';
import type { TransactionRunner } from '../../shared/transaction.js';
import type { Database } from '../client.js';
import type { DbExecutor } from '../executor.js';
import { createBalanceRepository } from './balance-repository.js';
import { createClientRepository } from './client-repository.js';
import { createCredentialRepository } from './credential-repository.js';
import { createLedgerEntryRepository } from './ledger-entry-repository.js';

export type Repositories = ClientRepositories & LedgerRepositories;

export function createRepositories(db: DbExecutor): Repositories {
  return {
    clients: createClientRepository(db),
    credentials: createCredentialRepository(db),
    balances: createBalanceRepository(db),
    entries: createLedgerEntryRepository(db),
  };
}

/** One runner serves both services: a service only sees the repositories its type asks for. */
export function createTransactionRunner(db: Database): TransactionRunner<Repositories> {
  return (work) => db.transaction((tx) => work(createRepositories(tx)));
}
