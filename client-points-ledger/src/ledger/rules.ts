import {
  InvalidAmountError,
  InvalidIdempotencyKeyError,
  InvalidPageSizeError,
  InvalidReasonError,
} from './errors.js';

export const REASON_MAX_LENGTH = 200;
export const HISTORY_DEFAULT_LIMIT = 20;
export const HISTORY_MAX_LIMIT = 100;

const IDEMPOTENCY_KEY = /^[\x21-\x7E]{1,128}$/;
// Anything shaped like local@domain.tld, anywhere in the text. Reasons must never carry PII.
const EMAIL_LIKE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Callers pass a positive whole amount; the service applies the sign. */
export function assertAmount(amount: number, maxEntryPoints: number): void {
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > maxEntryPoints) {
    throw new InvalidAmountError(maxEntryPoints);
  }
}

export function assertIdempotencyKey(key: string): void {
  if (!IDEMPOTENCY_KEY.test(key)) throw new InvalidIdempotencyKeyError();
}

/** Returns the reason to store (null when absent). Rejects blank, overlong or email-containing text. */
export function checkReason(reason: string | undefined, required: boolean): string | null {
  if (reason === undefined) {
    if (required) throw new InvalidReasonError('is required');
    return null;
  }
  if (reason.trim() === '') throw new InvalidReasonError('must not be blank');
  if (reason.length > REASON_MAX_LENGTH) {
    throw new InvalidReasonError(`must be at most ${String(REASON_MAX_LENGTH)} characters`);
  }
  if (EMAIL_LIKE.test(reason)) throw new InvalidReasonError('must not contain an email address');
  return reason;
}

export function assertPageSize(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > HISTORY_MAX_LIMIT) {
    throw new InvalidPageSizeError(HISTORY_MAX_LIMIT);
  }
}

/** Lets callers turn malformed ids into "not found" before they reach Postgres (which would reject the cast). */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}
