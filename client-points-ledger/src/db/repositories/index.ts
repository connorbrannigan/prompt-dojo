import type { ClientRepositories, TransactionRunner } from '../../clients/client.js';
import type { Database } from '../client.js';
import type { DbExecutor } from '../executor.js';
import { createClientRepository } from './client-repository.js';
import { createCredentialRepository } from './credential-repository.js';

export function createRepositories(db: DbExecutor): ClientRepositories {
  return { clients: createClientRepository(db), credentials: createCredentialRepository(db) };
}

export function createTransactionRunner(db: Database): TransactionRunner {
  return (work) => db.transaction((tx) => work(createRepositories(tx)));
}
