import type { TransactionRunner as Runner } from '../shared/transaction.js';
import type { Email } from './email.js';

// Domain types and the ports the client service depends on. Implementations live in db/ and security/.

export type Client = Readonly<{
  id: string;
  email: string;
  createdAt: Date;
  updatedAt: Date;
}>;

export interface ClientRepository {
  /** Throws EmailAlreadyExistsError if the email is taken (case-insensitive). */
  create(email: Email): Promise<Client>;
  findById(id: string): Promise<Client | null>;
  findByEmail(email: Email): Promise<Client | null>;
}

export interface CredentialRepository {
  /** Creates or replaces the client's password hash. */
  setPasswordHash(clientId: string, passwordHash: string): Promise<void>;
  getPasswordHash(clientId: string): Promise<string | null>;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(passwordHash: string, password: string): Promise<boolean>;
}

/** Every client gets a points balance (starting at 0) in the same transaction that creates it. */
export interface BalanceInitializer {
  create(clientId: string): Promise<void>;
}

export type ClientRepositories = Readonly<{
  clients: ClientRepository;
  credentials: CredentialRepository;
  balances: BalanceInitializer;
}>;

export type TransactionRunner = Runner<ClientRepositories>;
