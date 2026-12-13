import { ClientNotFoundError } from '../clients/errors.js';
import {
  BalanceLimitError,
  CannotReverseReversalError,
  EntryAlreadyReversedError,
  EntryNotFoundError,
  IdempotencyConflictError,
  InsufficientPointsError,
} from './errors.js';
import type {
  ClientBalance,
  EntryType,
  HistoryPage,
  LedgerEntry,
  LedgerRepositories,
  LedgerTransactionRunner,
  NewLedgerEntry,
} from './ledger.js';
import {
  assertAmount,
  assertIdempotencyKey,
  assertPageSize,
  checkReason,
  HISTORY_DEFAULT_LIMIT,
  isUuid,
} from './rules.js';

export type LedgerServiceDependencies = Readonly<{
  repositories: LedgerRepositories;
  transaction: LedgerTransactionRunner;
  /** Largest amount a single entry may move (from LEDGER_MAX_ENTRY_POINTS). */
  maxEntryPoints: number;
}>;

type Idempotent = { idempotencyKey: string };
export type EarnRequest = Idempotent & { amount: number; reason?: string };
export type RedeemRequest = EarnRequest;
export type AdjustRequest = Idempotent & {
  amount: number;
  direction: 'credit' | 'debit';
  reason: string;
};
export type ReverseRequest = Idempotent & { entryId: string; reason?: string };

export type ReversalWarning = Readonly<{
  code: 'REVERSAL_CLAMPED';
  /** Points the reversal could not remove because the balance stops at 0. */
  shortfall: number;
  message: string;
}>;
export type ReversalResult = Readonly<{ entry: LedgerEntry; warning: ReversalWarning | null }>;

export type ReconcileReport = Readonly<{
  clientId: string;
  ok: boolean;
  balance: number;
  entryCount: number;
  entrySum: number;
  latestBalanceAfter: number | null;
  issues: readonly string[];
}>;

/** What a replayed request must match for its idempotency key to return the original entry. */
type Fingerprint = Pick<LedgerEntry, 'entryType' | 'reason'> &
  Partial<Pick<LedgerEntry, 'amount' | 'reverseEntryId'>>;

export class LedgerService {
  readonly #repos: LedgerRepositories;
  readonly #transaction: LedgerTransactionRunner;
  readonly #maxEntryPoints: number;

  constructor({ repositories, transaction, maxEntryPoints }: LedgerServiceDependencies) {
    this.#repos = repositories;
    this.#transaction = transaction;
    this.#maxEntryPoints = maxEntryPoints;
  }

  // Public writes are async so validation errors surface as rejections, never synchronous throws.
  async earn(clientId: string, request: EarnRequest): Promise<LedgerEntry> {
    return await this.#post(clientId, 'earn', 1, request, false);
  }

  /** Throws InsufficientPointsError if the balance would go below 0. */
  async redeem(clientId: string, request: RedeemRequest): Promise<LedgerEntry> {
    return await this.#post(clientId, 'redeem', -1, request, false);
  }

  /** Manual correction in either direction; a reason is required. A debit cannot take the balance below 0. */
  async adjust(clientId: string, request: AdjustRequest): Promise<LedgerEntry> {
    return await this.#post(
      clientId,
      'adjust',
      request.direction === 'credit' ? 1 : -1,
      request,
      true,
    );
  }

  /**
   * Fully reverses an earn, redeem or adjust entry with a new 'reversal' entry.
   * If removing the full amount would make the balance negative, it removes only what is there
   * (balance ends at 0) and returns a REVERSAL_CLAMPED warning with the shortfall.
   */
  async reverse(clientId: string, request: ReverseRequest): Promise<ReversalResult> {
    assertIdempotencyKey(request.idempotencyKey);
    const reason = checkReason(request.reason, false);
    const targetId = request.entryId.toLowerCase();

    return await this.#inClientTransaction(clientId, async (repos, balance) => {
      const replay = await this.#findReplay(repos, clientId, request.idempotencyKey, {
        entryType: 'reversal',
        reverseEntryId: targetId,
        reason,
      });
      if (replay) {
        const target = await repos.entries.findById(clientId, targetId);
        return { entry: replay, warning: reversalWarning(target?.amount ?? 0, replay.amount) };
      }

      const target = isUuid(targetId) ? await repos.entries.findById(clientId, targetId) : null;
      if (!target) throw new EntryNotFoundError();
      if (target.entryType === 'reversal') throw new CannotReverseReversalError();
      if (await repos.entries.findReversalOf(clientId, target.id)) {
        throw new EntryAlreadyReversedError();
      }

      // Removing points stops at 0 (0 - balance, not -balance, so a zero balance gives +0, not -0).
      const amount = Math.max(-target.amount, 0 - balance);
      const entry = await this.#append(repos, balance, {
        clientId,
        entryType: 'reversal',
        amount,
        reverseEntryId: target.id,
        idempotencyKey: request.idempotencyKey,
        reason,
      });
      return { entry, warning: reversalWarning(target.amount, amount) };
    });
  }

  async getBalance(clientId: string): Promise<number> {
    return (await this.getBalanceDetails(clientId)).balance;
  }

  /** The balance and when it last changed (the client's creation time if it never has). */
  async getBalanceDetails(clientId: string): Promise<ClientBalance> {
    const details = isUuid(clientId) ? await this.#repos.balances.get(clientId) : null;
    if (!details) throw new ClientNotFoundError();
    return details;
  }

  /** One of the client's own entries. Another client's entry, or a malformed id, is "not found". */
  async getEntry(clientId: string, entryId: string): Promise<LedgerEntry> {
    const entry =
      isUuid(clientId) && isUuid(entryId)
        ? await this.#repos.entries.findById(clientId, entryId.toLowerCase())
        : null;
    if (!entry) throw new EntryNotFoundError();
    return entry;
  }

  /** Newest first. Pass the returned nextCursor to get the next (older) page; null means no more. */
  async getHistory(
    clientId: string,
    {
      limit = HISTORY_DEFAULT_LIMIT,
      cursor = null,
    }: { limit?: number; cursor?: string | null } = {},
  ): Promise<HistoryPage> {
    assertPageSize(limit);
    await this.getBalance(clientId); // ClientNotFoundError for unknown clients
    return this.#repos.entries.listPage(clientId, limit, cursor);
  }

  /** Checks SUM(amount) = balance, latest balance_after = balance, and every entry's running total. */
  async reconcile(clientId: string): Promise<ReconcileReport> {
    const balance = await this.getBalance(clientId);
    const totals = await this.#repos.entries.totals(clientId);
    const latest = totals.latestBalanceAfter ?? 0;

    const issues: string[] = [];
    if (totals.entrySum !== balance) {
      issues.push(`SUM(amount) is ${String(totals.entrySum)} but balance is ${String(balance)}`);
    }
    if (latest !== balance) {
      issues.push(`latest balance_after is ${String(latest)} but balance is ${String(balance)}`);
    }
    if (totals.runningBalanceMismatches > 0) {
      issues.push(
        `${String(totals.runningBalanceMismatches)} entries have a balance_after that does not match the running total`,
      );
    }
    return { clientId, ok: issues.length === 0, balance, ...totals, issues };
  }

  #post(
    clientId: string,
    entryType: EntryType,
    sign: 1 | -1,
    request: Idempotent & { amount: number; reason?: string },
    reasonRequired: boolean,
  ): Promise<LedgerEntry> {
    assertAmount(request.amount, this.#maxEntryPoints);
    assertIdempotencyKey(request.idempotencyKey);
    const reason = checkReason(request.reason, reasonRequired);
    const amount = sign * request.amount;

    return this.#inClientTransaction(clientId, async (repos, balance) => {
      const replay = await this.#findReplay(repos, clientId, request.idempotencyKey, {
        entryType,
        amount,
        reverseEntryId: null,
        reason,
      });
      return (
        replay ??
        this.#append(repos, balance, {
          clientId,
          entryType,
          amount,
          reverseEntryId: null,
          idempotencyKey: request.idempotencyKey,
          reason,
        })
      );
    });
  }

  /** Every write: one transaction, with the client's balance row locked for its whole duration. */
  #inClientTransaction<T>(
    clientId: string,
    work: (repos: LedgerRepositories, balance: number) => Promise<T>,
  ): Promise<T> {
    if (!isUuid(clientId)) return Promise.reject(new ClientNotFoundError());
    return this.#transaction(async (repos) => {
      const balance = await repos.balances.lockForUpdate(clientId);
      if (balance === null) throw new ClientNotFoundError();
      return work(repos, balance);
    });
  }

  /** The original entry if this key was used for the same request; throws if used for a different one. */
  async #findReplay(
    repos: LedgerRepositories,
    clientId: string,
    idempotencyKey: string,
    expected: Fingerprint,
  ): Promise<LedgerEntry | null> {
    // Runs after the balance lock, so a concurrent retry with the same key sees the committed entry.
    const existing = await repos.entries.findByIdempotencyKey(clientId, idempotencyKey);
    if (!existing) return null;
    const same = (Object.keys(expected) as (keyof Fingerprint)[]).every(
      (k) => existing[k] === expected[k],
    );
    if (!same) throw new IdempotencyConflictError();
    return existing;
  }

  async #append(
    repos: LedgerRepositories,
    balance: number,
    entry: Omit<NewLedgerEntry, 'balanceAfter'>,
  ): Promise<LedgerEntry> {
    const balanceAfter = balance + entry.amount;
    if (balanceAfter < 0) throw new InsufficientPointsError();
    if (balanceAfter > Number.MAX_SAFE_INTEGER) throw new BalanceLimitError();
    const created = await repos.entries.insert({ ...entry, balanceAfter });
    await repos.balances.set(entry.clientId, balanceAfter);
    return created;
  }
}

function reversalWarning(originalAmount: number, appliedAmount: number): ReversalWarning | null {
  const shortfall = originalAmount + appliedAmount; // > 0 only when a positive entry was partly undone
  if (shortfall <= 0) return null;
  return {
    code: 'REVERSAL_CLAMPED',
    shortfall,
    message: `Balance was too low to reverse the full amount: ${String(shortfall)} points could not be removed and the balance was set to 0`,
  };
}
