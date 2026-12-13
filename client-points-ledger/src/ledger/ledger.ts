import type { TransactionRunner } from '../shared/transaction.js';

// Domain types and the ports LedgerService depends on. Implementations live in db/repositories.

export const ENTRY_TYPES = ['earn', 'redeem', 'adjust', 'reversal'] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

/** An immutable ledger row. amount is signed: + adds points, - removes them. */
export type LedgerEntry = Readonly<{
  id: string;
  clientId: string;
  entryType: EntryType;
  amount: number;
  balanceAfter: number;
  reverseEntryId: string | null;
  idempotencyKey: string;
  reason: string | null;
  createdAt: Date;
}>;

export type NewLedgerEntry = Omit<LedgerEntry, 'id' | 'createdAt'>;

export type ClientBalance = Readonly<{ balance: number; updatedAt: Date }>;

export type HistoryPage = Readonly<{ entries: readonly LedgerEntry[]; nextCursor: string | null }>;

export type LedgerTotals = Readonly<{
  entryCount: number;
  entrySum: number;
  latestBalanceAfter: number | null;
  /** Entries whose balance_after differs from the running SUM(amount) up to and including them. */
  runningBalanceMismatches: number;
}>;

export interface PointsLedgerRepository {
  /** Throws IdempotencyConflictError / EntryAlreadyReversedError on the matching unique constraints. */
  insert(entry: NewLedgerEntry): Promise<LedgerEntry>;
  findById(clientId: string, id: string): Promise<LedgerEntry | null>;
  findByIdempotencyKey(clientId: string, key: string): Promise<LedgerEntry | null>;
  findReversalOf(clientId: string, entryId: string): Promise<LedgerEntry | null>;
  /** Newest first. Throws InvalidCursorError for a cursor it did not issue. */
  listPage(clientId: string, limit: number, cursor: string | null): Promise<HistoryPage>;
  totals(clientId: string): Promise<LedgerTotals>;
}

export interface BalanceRepository {
  create(clientId: string): Promise<void>;
  get(clientId: string): Promise<ClientBalance | null>;
  /** Locks the balance row until the transaction ends (SELECT ... FOR UPDATE); null if the client has none. */
  lockForUpdate(clientId: string): Promise<number | null>;
  set(clientId: string, balance: number): Promise<void>;
  allClientIds(): Promise<string[]>;
}

export type LedgerRepositories = Readonly<{
  entries: PointsLedgerRepository;
  balances: BalanceRepository;
}>;

export type LedgerTransactionRunner = TransactionRunner<LedgerRepositories>;
