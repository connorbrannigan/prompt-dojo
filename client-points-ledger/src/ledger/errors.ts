import { DomainError } from '../shared/domain-error.js';

export class InvalidAmountError extends DomainError {
  constructor(maxEntryPoints: number) {
    super(`Amount must be a positive whole number no greater than ${String(maxEntryPoints)}`);
  }
}

export class InvalidIdempotencyKeyError extends DomainError {
  constructor() {
    super('Idempotency key must be 1-128 printable ASCII characters without spaces');
  }
}

export class InvalidReasonError extends DomainError {
  constructor(problem: string) {
    super(`Reason ${problem}`);
  }
}

export class InsufficientPointsError extends DomainError {
  constructor() {
    super('Balance is too low for this entry');
  }
}

export class BalanceLimitError extends DomainError {
  constructor() {
    super('Balance would exceed the largest supported value');
  }
}

export class IdempotencyConflictError extends DomainError {
  constructor() {
    super('Idempotency key was already used with a different request');
  }
}

export class EntryNotFoundError extends DomainError {
  constructor() {
    super('Ledger entry not found');
  }
}

export class EntryAlreadyReversedError extends DomainError {
  constructor() {
    super('Ledger entry has already been reversed');
  }
}

export class CannotReverseReversalError extends DomainError {
  constructor() {
    super('A reversal cannot be reversed; use an adjustment instead');
  }
}

export class InvalidCursorError extends DomainError {
  constructor() {
    super('History cursor is not valid');
  }
}

export class InvalidPageSizeError extends DomainError {
  constructor(max: number) {
    super(`Page size must be a whole number from 1 to ${String(max)}`);
  }
}
